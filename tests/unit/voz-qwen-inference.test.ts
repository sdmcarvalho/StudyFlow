// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MSG_QWEN_NO_AUDIO, qwenAuthMessage, qwenRefused } from "@/features/voz/engine/qwen";
import { QwenInferenceEngine } from "@/features/voz/engine/qwen-inference";
import { QwenConnectError, type QwenSocket, type QwenSocketFactory } from "@/features/voz/engine/qwen-socket";
import { VoiceCancelledError } from "@/features/voz/engine/types";
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from "@/features/voz/settings-schema";
import { parseWavHeader, wavSamples } from "@/features/voz/wav";

const KEY = "sk-teste-invalida";
const URL_INFERENCE = "wss://ws-abc.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference";
const IA: VoiceSettings = {
  ...DEFAULT_VOICE_SETTINGS,
  engine: "ia",
  aiBaseUrl: URL_INFERENCE,
  aiModel: "qwen-audio-3.1-tts-flash",
  aiVoice: "qwen-audio-3.1-tts-flash-aurora_pt_br",
};

type Msg = { header: Record<string, unknown>; payload: Record<string, unknown> };

/** Conexão falsa que responde como o protocolo /inference: task-started depois do run-task; no finish-task,
 *  dois quadros binários de PCM e task-finished. `onFinish` pode assumir. */
class FakeConn implements QwenSocket {
  sent: Msg[] = [];
  closed = false;
  onEvent: (e: Record<string, unknown>) => void = () => {};
  onBinary: (data: Buffer) => void = () => {};
  onClose: (info: { code: number; reason: string }) => void = () => {};
  constructor(private onFinish?: (conn: FakeConn, taskId: string, finishes: number) => boolean | void) {}
  finishes = 0;
  event(name: string, taskId: string, extra: Record<string, unknown> = {}) {
    queueMicrotask(() => this.onEvent({ header: { event: name, task_id: taskId, ...extra }, payload: {} }));
  }
  binary(bytes: number[]) {
    queueMicrotask(() => this.onBinary(Buffer.from(bytes)));
  }
  send(event: Record<string, unknown>) {
    const msg = event as Msg;
    this.sent.push(msg);
    const taskId = msg.header.task_id as string;
    if (msg.header.action === "run-task") this.event("task-started", taskId);
    if (msg.header.action === "finish-task" && !(msg.payload.input as Record<string, unknown>)?.directive) {
      this.finishes++;
      if (this.onFinish?.(this, taskId, this.finishes)) return;
      this.binary([1, 0]);
      this.binary([2, 0]);
      this.event("task-finished", taskId);
    }
  }
  close() {
    this.closed = true;
  }
  actions(): string[] {
    return this.sent.map((m) => m.header.action as string);
  }
  runTask(i = 0): Msg {
    return this.sent.filter((m) => m.header.action === "run-task")[i];
  }
  texts(): string[] {
    return this.sent
      .filter((m) => m.header.action === "continue-task")
      .map((m) => (m.payload.input as { text: string }).text);
  }
}

function factory(onFinish?: (conn: FakeConn, taskId: string, finishes: number) => boolean | void) {
  const conns: FakeConn[] = [];
  const calls: { url: string; key: string }[] = [];
  const make: QwenSocketFactory = async (url, key) => {
    calls.push({ url, key });
    const conn = new FakeConn(onFinish);
    conns.push(conn);
    return conn;
  };
  return { make, conns, calls };
}

async function run(engine: QwenInferenceEngine, items: { n: number; text: string }[], settings = IA) {
  const cells: { n: number; wav: Buffer }[] = [];
  await engine.synthesize(items, settings, new AbortController().signal, (n, wav) => cells.push({ n, wav }));
  return cells;
}

describe("QwenInferenceEngine (protocolo /inference)", () => {
  it("uma tarefa por célula, com os parâmetros pedidos, e o áudio binário vira WAV", async () => {
    const f = factory();
    const cells = await run(
      new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }),
      [
        { n: 1, text: "Olá." },
        { n: 3, text: "Tudo bem?" },
      ],
      { ...IA, speed: 1.5, aiInstructions: "fale devagar" },
    );
    expect(f.calls).toEqual([{ url: URL_INFERENCE, key: KEY }]);
    expect(cells.map((c) => c.n)).toEqual([1, 3]);
    const header = parseWavHeader(cells[0].wav);
    expect(header.sampleRate).toBe(24000);
    expect(Array.from(wavSamples(cells[0].wav, header))).toEqual([1, 2]);

    const conn = f.conns[0];
    expect(conn.actions()).toEqual(["run-task", "continue-task", "finish-task", "run-task", "continue-task", "finish-task"]);
    const first = conn.runTask(0);
    expect(first.header).toMatchObject({ action: "run-task", streaming: "duplex" });
    expect(first.header).not.toHaveProperty("event_id");
    expect(first).not.toHaveProperty("event_id");
    expect(first.payload).toMatchObject({
      task_group: "audio",
      task: "tts",
      function: "SpeechSynthesizer",
      model: "qwen-audio-3.1-tts-flash",
      input: {},
      parameters: {
        text_type: "PlainText",
        voice: "qwen-audio-3.1-tts-flash-aurora_pt_br",
        format: "pcm",
        sample_rate: 24000,
        rate: 1.5,
        volume: 50,
        language_hints: ["pt"],
        instruction: "fale devagar",
      },
    });
    // Cada célula tem a sua tarefa; as mensagens da mesma tarefa repetem o task_id.
    const ids = conn.sent.map((m) => m.header.task_id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toBe(ids[2]);
    expect(ids[3]).not.toBe(ids[0]);
    expect(conn.texts()).toEqual(["Olá.", "Tudo bem?"]);
    expect(conn.texts().join(" ")).not.toContain("fale devagar");
    expect(conn.closed).toBe(true);
  });

  it("sem Comando não manda instruction; idioma Automático não manda language_hints", async () => {
    const f = factory();
    await run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }], {
      ...IA,
      aiLanguage: "Auto",
    });
    const params = f.conns[0].runTask().payload.parameters as Record<string, unknown>;
    expect(params).not.toHaveProperty("instruction");
    expect(params).not.toHaveProperty("language_hints");
  });

  it("célula sem letra nem dígito é pulada", async () => {
    const f = factory();
    expect(await run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "..." }])).toEqual([]);
    expect(f.conns.flatMap((c) => c.actions())).toEqual([]);
  });

  it("task-failed vira a mensagem com o código da Alibaba", async () => {
    const f = factory((conn, taskId) => {
      conn.event("task-failed", taskId, { error_code: "InvalidParameter", error_message: "Request format is invalid!" });
      return true;
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
        qwenRefused("InvalidParameter"),
      );
    } finally {
      errorSpy.mockRestore();
    }
    expect(f.conns[0].closed).toBe(true);
  });

  it("limite de pedidos: tenta a célula de novo numa conexão nova", async () => {
    const f = factory((conn, taskId) => {
      if (conn === f.conns[0]) {
        conn.event("task-failed", taskId, { error_code: "Throttling.RateQuota", error_message: "x" });
        return true;
      }
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const cells = await run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make, retryDelayMs: 0 }), [
        { n: 1, text: "Oi." },
      ]);
      expect(cells.map((c) => c.n)).toEqual([1]);
    } finally {
      errorSpy.mockRestore();
    }
    expect(f.conns).toHaveLength(2);
  });

  it("tarefa terminada sem áudio vira erro, em vez de célula muda", async () => {
    const f = factory((conn, taskId) => {
      conn.event("task-finished", taskId);
      return true;
    });
    await expect(run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
      MSG_QWEN_NO_AUDIO,
    );
  });

  it("chave recusada mostra o código", async () => {
    const engine = new QwenInferenceEngine({
      apiKey: KEY,
      socketFactory: async () => {
        throw new QwenConnectError("auth", "InvalidApiKey");
      },
    });
    await expect(run(engine, [{ n: 1, text: "Oi." }])).rejects.toThrow(qwenAuthMessage("InvalidApiKey"));
  });

  it("cancelar manda finish-task com directive cancel, fecha e não entrega a célula", async () => {
    const controller = new AbortController();
    const f = factory((conn) => {
      conn.binary([1, 0]);
      queueMicrotask(() => queueMicrotask(() => controller.abort()));
      return true;
    });
    const cells: number[] = [];
    const promise = new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }).synthesize(
      [{ n: 1, text: "Oi." }],
      IA,
      controller.signal,
      (n) => cells.push(n),
    );
    await expect(promise).rejects.toBeInstanceOf(VoiceCancelledError);
    const last = f.conns[0].sent.at(-1)!;
    expect(last.header.action).toBe("finish-task");
    expect(last.payload.input).toEqual({ directive: "cancel" });
    expect(f.conns[0].closed).toBe(true);
    expect(cells).toEqual([]);
  });

  it("queda antes de task-finished vira erro com o código do fechamento", async () => {
    const f = factory((conn) => {
      queueMicrotask(() => conn.onClose({ code: 1006, reason: "" }));
      return true;
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: f.make }), [{ n: 1, text: "Oi." }])).rejects.toThrow(
        "A conexão com a voz por IA caiu. Código 1006.",
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("sem resposta no prazo vira erro de tempo; chegar áudio renova o prazo", async () => {
    const slow = factory((conn, taskId) => {
      // Áudio aos poucos (a cada 30 ms) com prazo de 50 ms: não pode dar tempo esgotado.
      let i = 0;
      const tick = () => {
        if (i++ < 4) {
          conn.onBinary(Buffer.from([1, 0]));
          setTimeout(tick, 30);
        } else conn.onEvent({ header: { event: "task-finished", task_id: taskId }, payload: {} });
      };
      setTimeout(tick, 30);
      return true;
    });
    const cells = await run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: slow.make, chunkTimeoutMs: 50 }), [
      { n: 1, text: "Oi." },
    ]);
    expect(cells).toHaveLength(1);

    const stuck = factory(() => true);
    await expect(
      run(new QwenInferenceEngine({ apiKey: KEY, socketFactory: stuck.make, chunkTimeoutMs: 50 }), [{ n: 1, text: "Oi." }]),
    ).rejects.toThrow("A voz por IA não respondeu a tempo.");
  });
});
