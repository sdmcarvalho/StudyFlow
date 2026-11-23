// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  MSG_QWEN_AUTH,
  MSG_QWEN_DROPPED,
  MSG_QWEN_NO_AUDIO,
  MSG_QWEN_TIMEOUT,
  QwenEngine,
  qwenRefused,
} from "@/features/voz/engine/qwen";
import { QwenConnectError, type QwenSocket, type QwenSocketFactory } from "@/features/voz/engine/qwen-socket";
import { VoiceCancelledError } from "@/features/voz/engine/types";
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from "@/features/voz/settings-schema";
import { parseWavHeader } from "@/features/voz/wav";

const KEY = "sk-teste-invalida";
const IA: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, engine: "ia", aiBaseUrl: "wss://h/r" };

type Sent = Record<string, unknown>;

/** Conexão falsa: responde como a API (session.updated; delta + response.done a cada commit), a menos que
 *  `onCommit` assuma. */
class FakeConn implements QwenSocket {
  sent: Sent[] = [];
  closed = false;
  commits = 0;
  onEvent: (e: Record<string, unknown>) => void = () => {};
  onBinary: (data: Buffer) => void = () => {};
  onClose: (info: { code: number; reason: string }) => void = () => {};
  constructor(private onCommit?: (conn: FakeConn, commit: number) => boolean | void) {}
  emit(event: Record<string, unknown>) {
    queueMicrotask(() => this.onEvent(event));
  }
  send(event: Sent) {
    this.sent.push(event);
    if (event.type === "session.update") this.emit({ type: "session.updated" });
    if (event.type === "input_text_buffer.commit") {
      this.commits++;
      if (this.onCommit?.(this, this.commits)) return;
      this.emit({ type: "response.audio.delta", delta: Buffer.from([1, 0, 2, 0]).toString("base64") });
      this.emit({ type: "response.done" });
    }
  }
  close() {
    this.closed = true;
  }
  appended(): string[] {
    return this.sent.filter((e) => e.type === "input_text_buffer.append").map((e) => e.text as string);
  }
  session(): Record<string, unknown> {
    return this.sent.find((e) => e.type === "session.update")!.session as Record<string, unknown>;
  }
}

function factory(onCommit?: (conn: FakeConn, commit: number) => boolean | void) {
  const conns: FakeConn[] = [];
  const calls: { url: string; key: string }[] = [];
  const make: QwenSocketFactory = async (url, key) => {
    calls.push({ url, key });
    const conn = new FakeConn(onCommit);
    conns.push(conn);
    return conn;
  };
  return { make, conns, calls };
}

async function run(engine: QwenEngine, items: { n: number; text: string }[], settings = IA, signal = new AbortController().signal) {
  const cells: { n: number; wav: Buffer }[] = [];
  await engine.synthesize(items, settings, signal, (n, wav) => cells.push({ n, wav }));
  return cells;
}

describe("QwenEngine", () => {
  it("fala as células em ordem com a sessão pedida", async () => {
    const f = factory();
    const engine = new QwenEngine({ apiKey: KEY, socketFactory: f.make });
    const cells = await run(engine, [
      { n: 1, text: "Olá." },
      { n: 2, text: "Tudo bem?" },
    ], { ...IA, speed: 1.5 });
    expect(cells.map((c) => c.n)).toEqual([1, 2]);
    expect(parseWavHeader(cells[0].wav)).toMatchObject({ sampleRate: 24000, sampleCount: 2 });
    expect(f.calls).toEqual([{ url: "wss://h/r?model=qwen3-tts-flash-realtime", key: KEY }]);
    const session = f.conns[0].session();
    expect(session).toMatchObject({
      mode: "commit",
      response_format: "pcm",
      sample_rate: 24000,
      speech_rate: 1.5,
      language_type: "Portuguese",
      voice: "Cherry",
    });
    expect(session).not.toHaveProperty("instructions");
    expect(session).not.toHaveProperty("volume");
    expect(f.conns[0].appended()).toEqual(["Olá.", "Tudo bem?"]);
    expect(f.conns[0].sent.at(-1)?.type).toBe("session.finish");
    expect(f.conns[0].closed).toBe(true);
  });

  it("modelo instruct leva o comando na sessão, nunca no texto", async () => {
    const f = factory();
    const engine = new QwenEngine({ apiKey: KEY, socketFactory: f.make });
    await run(engine, [{ n: 1, text: "Olá." }], {
      ...IA,
      aiModel: "qwen3-tts-instruct-flash-realtime",
      aiInstructions: "fale devagar",
    });
    expect(f.conns[0].session().instructions).toBe("fale devagar");
    expect(f.conns[0].appended().join(" ")).not.toContain("fale devagar");
    expect(f.calls[0].url).toBe("wss://h/r?model=qwen3-tts-instruct-flash-realtime");
  });

  it("URL que já tem ? recebe o modelo com &", async () => {
    const f = factory();
    await run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }], {
      ...IA,
      aiBaseUrl: "wss://h/r?x=1",
    });
    expect(f.calls[0].url).toBe("wss://h/r?x=1&model=qwen3-tts-flash-realtime");
  });

  it("célula longa vira vários pedidos e um WAV só", async () => {
    const f = factory();
    const sentence = "Uma frase de exemplo que tem por volta de cem caracteres para dividir o texto em partes iguais.";
    const text = Array.from({ length: 13 }, () => sentence).join(" ");
    const cells = await run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 7, text }]);
    expect(f.conns[0].commits).toBe(3);
    expect(cells).toHaveLength(1);
    expect(parseWavHeader(cells[0].wav).sampleCount).toBe(6);
  });

  it("célula sem letra nem dígito é pulada", async () => {
    const f = factory();
    const cells = await run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "..." }]);
    expect(cells).toEqual([]);
    expect(f.conns.flatMap((c) => c.appended())).toEqual([]);
  });

  it("chave recusada vira mensagem sem a chave", async () => {
    const engine = new QwenEngine({
      apiKey: KEY,
      socketFactory: async () => {
        throw new QwenConnectError("auth");
      },
    });
    const error = await run(engine, [{ n: 1, text: "Oi." }]).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(MSG_QWEN_AUTH);
    expect((error as Error).message).not.toContain(KEY);
  });

  it("chave recusada com código: a mensagem mostra o código e a dica da região", async () => {
    const engine = new QwenEngine({
      apiKey: KEY,
      socketFactory: async () => {
        throw new QwenConnectError("auth", "InvalidApiKey");
      },
    });
    await expect(run(engine, [{ n: 1, text: "Oi." }])).rejects.toThrow(
      "Chave de API recusada pela Alibaba (InvalidApiKey). Confira se a chave é da mesma região da Gateway base URL.",
    );
  });

  it("limite de pedidos: tenta a célula de novo numa conexão nova", async () => {
    const f = factory((conn, commit) => {
      if (conn === f.conns[0] && commit === 1) {
        conn.emit({ type: "error", error: { code: "Throttling.RateQuota", message: "x" } });
        return true;
      }
    });
    const cells = await run(new QwenEngine({ apiKey: KEY, socketFactory: f.make, retryDelayMs: 0 }), [{ n: 1, text: "Oi." }]);
    expect(cells.map((c) => c.n)).toEqual([1]);
    expect(f.conns).toHaveLength(2);
    expect(f.conns[0].closed).toBe(true);
  });

  it("limite de pedidos duas vezes seguidas vira erro", async () => {
    const f = factory((conn) => {
      conn.emit({ type: "error", error: { code: "Throttling.RateQuota", message: "x" } });
      return true;
    });
    await expect(
      run(new QwenEngine({ apiKey: KEY, socketFactory: f.make, retryDelayMs: 0 }), [{ n: 1, text: "Oi." }]),
    ).rejects.toThrow(qwenRefused("Throttling.RateQuota"));
  });

  it("erro do servidor vira a mensagem com o código limpo", async () => {
    const f = factory((conn) => {
      conn.emit({ type: "error", error: { code: "InvalidParameter <script>", message: "voice inválida sk-x" } });
      return true;
    });
    await expect(run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
      "A Alibaba recusou o pedido (InvalidParameterscript).",
    );
  });

  it("cancelar no meio fecha o socket e não entrega mais células", async () => {
    const controller = new AbortController();
    const f = factory((conn) => {
      conn.emit({ type: "response.audio.delta", delta: Buffer.from([1, 0]).toString("base64") });
      queueMicrotask(() => controller.abort());
      return true;
    });
    const cells: number[] = [];
    const promise = new QwenEngine({ apiKey: KEY, socketFactory: f.make }).synthesize(
      [
        { n: 1, text: "Oi." },
        { n: 2, text: "Tchau." },
      ],
      IA,
      controller.signal,
      (n) => cells.push(n),
    );
    await expect(promise).rejects.toBeInstanceOf(VoiceCancelledError);
    expect(f.conns[0].closed).toBe(true);
    expect(cells).toEqual([]);
  });

  it("conexão que cai antes de response.done vira erro", async () => {
    const f = factory((conn) => {
      queueMicrotask(() => conn.onClose({ code: 1006, reason: "" }));
      return true;
    });
    await expect(run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
      MSG_QWEN_DROPPED,
    );
  });

  it("response.done com status de falha vira erro, sem entregar a célula", async () => {
    const f = factory((conn) => {
      conn.emit({ type: "response.audio.delta", delta: Buffer.from([1, 0]).toString("base64") });
      conn.emit({ type: "response.done", response: { status: "failed" } });
      return true;
    });
    const cells: number[] = [];
    await expect(
      new QwenEngine({ apiKey: KEY, socketFactory: f.make }).synthesize([{ n: 1, text: "Oi." }], IA, new AbortController().signal, (n) =>
        cells.push(n),
      ),
    ).rejects.toThrow(qwenRefused("failed"));
    expect(cells).toEqual([]);
  });

  it("resposta sem nenhum áudio vira erro, em vez de uma célula muda", async () => {
    const f = factory((conn) => {
      conn.emit({ type: "response.done", response: { status: "completed" } });
      return true;
    });
    await expect(run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
      MSG_QWEN_NO_AUDIO,
    );
  });

  it("queda mostra o código e o motivo do fechamento, e registra os eventos no servidor", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const f = factory((conn) => {
        conn.emit({ type: "response.created" });
        queueMicrotask(() => queueMicrotask(() => conn.onClose({ code: 1007, reason: "Invalid payload <x>" })));
        return true;
      });
      await expect(run(new QwenEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
        "A conexão com a voz por IA caiu. Código 1007: Invalid payload x.",
      );
      expect(errorSpy).toHaveBeenCalledWith(
        "Voz por IA: conexão fechada pelo servidor.",
        expect.objectContaining({ code: 1007, reason: "Invalid payload <x>", eventos: ["session.updated", "response.created"] }),
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(KEY);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("sem response.done no prazo vira erro de tempo", async () => {
    const f = factory(() => true);
    await expect(
      run(new QwenEngine({ apiKey: KEY, socketFactory: f.make, chunkTimeoutMs: 50 }), [{ n: 1, text: "Oi." }]),
    ).rejects.toThrow(MSG_QWEN_TIMEOUT);
    expect(f.conns[0].closed).toBe(true);
  });
});
