// Motor de voz por IA: Qwen3-TTS em tempo real (Alibaba Cloud Model Studio), por WebSocket. Só para o servidor.
//
// Uma conexão por chamada de `synthesize` (uma tarefa de Ler/Gravar ou um teste), sessão no modo "commit":
// para cada pedaço de texto (até 600 caracteres), `input_text_buffer.append` + `commit`, e os
// `response.audio.delta` (PCM 24 kHz em Base64) são juntados até `response.done`. Cada célula vira um WAV.
// A chave chega pelo construtor: ela nunca entra em `VoiceSettings`, que circula pelas tarefas e pelo cache.
import { randomUUID } from "node:crypto";
import { BlockedDestinationError, GATEWAY_BLOCKED_MESSAGE } from "@/features/ai/url-policy";
import { supportsInstructions, type VoiceSettings } from "@/features/voz/settings-schema";
import { pcmToWav, QWEN_SAMPLE_RATE, splitForSpeech } from "./qwen-audio";
import { QwenConnectError, undiciSocketFactory, type QwenSocket, type QwenSocketFactory } from "./qwen-socket";
import { speakableItems, VoiceCancelledError, VoiceError, type SpeechEngine, type SpeechItem } from "./types";

const REGION_HINT = "Confira se a chave é da mesma região da Gateway base URL.";
export const MSG_QWEN_AUTH = `Chave de API recusada pela Alibaba. ${REGION_HINT}`;

/** Recusa da chave com o código que a Alibaba mandou (ex.: InvalidApiKey), já limpo pelo socket. */
export function qwenAuthMessage(code?: string): string {
  return code ? `Chave de API recusada pela Alibaba (${code}). ${REGION_HINT}` : MSG_QWEN_AUTH;
}
export const MSG_QWEN_TIMEOUT = "A voz por IA não respondeu a tempo.";
export const MSG_QWEN_DROPPED = "A conexão com a voz por IA caiu.";

/** Queda com o código do fechamento e o motivo que o servidor mandou (limpo, até 80 caracteres). */
export function qwenDroppedMessage(code: number, reason: string): string {
  const clean = reason.replace(/[^\p{L}\p{N} .,:_()-]/gu, "").trim().slice(0, 80);
  return `${MSG_QWEN_DROPPED} Código ${code}${clean ? `: ${clean}` : ""}.`;
}
export const MSG_QWEN_CONNECT = "Não foi possível conectar à voz por IA.";
export const MSG_QWEN_NO_AUDIO = "A voz por IA não devolveu áudio.";
export const MSG_QWEN_BLOCKED = GATEWAY_BLOCKED_MESSAGE;

/** Mensagem de recusa com o código do servidor, limpo (sem texto livre que possa ecoar dados). */
export function qwenRefused(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 40) || "erro";
  return `A Alibaba recusou o pedido (${clean}).`;
}

export const DEFAULT_CHUNK_TIMEOUT_MS = 60_000;
export const DEFAULT_RETRY_DELAY_MS = 2_000;
export const THROTTLE_CODE = /throttl|ratelimit/i;

/** Limite de pedidos: o motor tenta a célula de novo uma vez. */
export class ThrottledError extends VoiceError {
  constructor(code: string) {
    super(qwenRefused(code));
    this.name = "ThrottledError";
  }
}

type Waiter = { type: string; resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Uma sessão aberta: espera eventos com prazo, junta o áudio e transforma falhas em `VoiceError`. */
class Session {
  private waiter: Waiter | null = null;
  private failure: Error | null = null;
  private audio: Buffer[] = [];
  private closedByUs = false;
  /** Tipos dos últimos eventos recebidos, para o registro do servidor quando a conexão cai. */
  private readonly seen: string[] = [];

  constructor(
    private readonly socket: QwenSocket,
    private readonly timeoutMs: number,
  ) {
    socket.onEvent = (event) => this.handle(event);
    socket.onBinary = () => this.record("(quadro binário)");
    socket.onClose = ({ code, reason }) => {
      if (this.closedByUs) return;
      console.error("Voz por IA: conexão fechada pelo servidor.", { code, reason, eventos: [...this.seen] });
      this.fail(new VoiceError(qwenDroppedMessage(code, reason)));
    };
  }

  private handle(event: Record<string, unknown>): void {
    const type = event.type;
    if (type !== "response.audio.delta") this.record(String(type));
    if (type === "response.audio.delta" && typeof event.delta === "string") {
      this.audio.push(Buffer.from(event.delta, "base64"));
    } else if (type === "error") {
      const info = (event.error ?? {}) as { code?: unknown };
      const code = typeof info.code === "string" ? info.code : "erro";
      console.error("Voz por IA: a Alibaba devolveu um erro.", event.error);
      this.fail(THROTTLE_CODE.test(code) ? new ThrottledError(code) : new VoiceError(qwenRefused(code)));
    } else if (type === "response.done" && this.responseFailed(event)) {
      const status = (event.response as { status: string }).status;
      this.fail(new VoiceError(qwenRefused(status)));
    } else if (this.waiter && type === this.waiter.type) {
      const waiter = this.waiter;
      this.waiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }

  /** `response.done` com `response.status` diferente de "completed" (failed, cancelled, incomplete…). */
  private responseFailed(event: Record<string, unknown>): boolean {
    const status = (event.response as { status?: unknown } | undefined)?.status;
    return typeof status === "string" && status !== "completed";
  }

  private record(type: string): void {
    this.seen.push(type);
    if (this.seen.length > 20) this.seen.shift();
  }

  /** Eventos do protocolo /realtime levam um `event_id` próprio. */
  private emit(event: Record<string, unknown>): void {
    this.socket.send({ event_id: randomUUID(), ...event });
  }

  fail(error: Error): void {
    this.failure ??= error;
    const waiter = this.waiter;
    if (!waiter) return;
    this.waiter = null;
    clearTimeout(waiter.timer);
    waiter.reject(this.failure);
  }

  private waitFor(type: string): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new VoiceError(MSG_QWEN_TIMEOUT)), this.timeoutMs);
      this.waiter = { type, resolve, reject, timer };
    });
  }

  async start(settings: VoiceSettings): Promise<void> {
    const session: Record<string, unknown> = {
      mode: "commit",
      voice: settings.aiVoice,
      language_type: settings.aiLanguage,
      response_format: "pcm",
      sample_rate: QWEN_SAMPLE_RATE,
      speech_rate: settings.speed,
    };
    if (supportsInstructions(settings.aiModel) && settings.aiInstructions) session.instructions = settings.aiInstructions;
    const done = this.waitFor("session.updated");
    this.emit({ type: "session.update", session });
    await done;
  }

  /** Fala um pedaço e devolve o PCM dele. */
  async speak(text: string): Promise<Buffer[]> {
    this.audio = [];
    const done = this.waitFor("response.done");
    this.emit({ type: "input_text_buffer.append", text });
    this.emit({ type: "input_text_buffer.commit" });
    await done;
    const audio = this.audio;
    this.audio = [];
    return audio;
  }

  finish(): void {
    try {
      this.emit({ type: "session.finish" });
    } catch {
      // o fechamento abaixo resolve
    }
  }

  close(): void {
    this.closedByUs = true;
    if (this.waiter) clearTimeout(this.waiter.timer);
    this.waiter = null;
    this.socket.close();
  }
}

/** Corre `promise` contra o cancelamento: abortar rejeita na hora com `VoiceCancelledError`. */
export function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new VoiceCancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new VoiceCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Abre o socket e traduz as falhas do handshake em `VoiceError` com mensagem pt-BR (sem a chave). */
export async function connectQwen(
  factory: QwenSocketFactory,
  url: string,
  apiKey: string,
  signal: AbortSignal,
): Promise<QwenSocket> {
  try {
    return await raceAbort(factory(url, apiKey), signal);
  } catch (error) {
    if (error instanceof VoiceError) throw error;
    if (error instanceof BlockedDestinationError) throw new VoiceError(MSG_QWEN_BLOCKED);
    if (error instanceof QwenConnectError) {
      if (error.kind === "auth") throw new VoiceError(qwenAuthMessage(error.code));
      if (error.kind === "throttle") throw new ThrottledError("429");
    }
    throw new VoiceError(MSG_QWEN_CONNECT);
  }
}

export type QwenEngineOptions = {
  apiKey: string;
  socketFactory?: QwenSocketFactory;
  chunkTimeoutMs?: number;
  retryDelayMs?: number;
};

export class QwenEngine implements SpeechEngine {
  private readonly apiKey: string;
  private readonly socketFactory: QwenSocketFactory;
  private readonly chunkTimeoutMs: number;
  private readonly retryDelayMs: number;

  constructor(options: QwenEngineOptions) {
    this.apiKey = options.apiKey;
    this.socketFactory = options.socketFactory ?? undiciSocketFactory;
    this.chunkTimeoutMs = options.chunkTimeoutMs ?? DEFAULT_CHUNK_TIMEOUT_MS;
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  }

  private async open(settings: VoiceSettings, signal: AbortSignal): Promise<Session> {
    const separator = settings.aiBaseUrl.includes("?") ? "&" : "?";
    const url = `${settings.aiBaseUrl}${separator}model=${encodeURIComponent(settings.aiModel)}`;
    const socket = await connectQwen(this.socketFactory, url, this.apiKey, signal);
    const session = new Session(socket, this.chunkTimeoutMs);
    if (signal.aborted) {
      session.close();
      throw new VoiceCancelledError();
    }
    try {
      await raceAbort(session.start(settings), signal);
    } catch (error) {
      session.close();
      throw error;
    }
    return session;
  }

  async synthesize(
    items: SpeechItem[],
    settings: VoiceSettings,
    signal: AbortSignal,
    onCell: (n: number, wav: Buffer) => void,
  ): Promise<void> {
    if (signal.aborted) throw new VoiceCancelledError();
    const work = speakableItems(items);
    if (work.length === 0) return;

    let session: Session | null = null;
    const closeOnAbort = () => session?.close();
    signal.addEventListener("abort", closeOnAbort, { once: true });
    try {
      for (const item of work) {
        for (let attempt = 0; ; attempt++) {
          try {
            session ??= await this.open(settings, signal);
            const active: Session = session;
            const pcm: Buffer[] = [];
            for (const chunk of splitForSpeech(item.text)) pcm.push(...(await raceAbort(active.speak(chunk), signal)));
            if (signal.aborted) throw new VoiceCancelledError();
            // Sem áudio, o MP3 sairia mudo e ficaria 24 h no cache: melhor avisar.
            if (pcm.reduce((sum, b) => sum + b.length, 0) < 2) throw new VoiceError(MSG_QWEN_NO_AUDIO);
            onCell(item.n, pcmToWav(pcm, QWEN_SAMPLE_RATE, settings.volume));
            break;
          } catch (error) {
            if (!(error instanceof ThrottledError) || attempt > 0 || signal.aborted) throw error;
            session?.close();
            session = null;
            await raceAbort(delay(this.retryDelayMs), signal);
          }
        }
      }
      session?.finish();
    } finally {
      signal.removeEventListener("abort", closeOnAbort);
      session?.close();
    }
  }
}
