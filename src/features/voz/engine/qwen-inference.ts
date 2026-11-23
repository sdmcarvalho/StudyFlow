// Motor de voz por IA no protocolo "/inference" da Alibaba (Qwen-Audio-TTS e CosyVoice; o `SpeechSynthesizer` do
// SDK `tts_v2`), por WebSocket. Só para o servidor.
//
// Uma conexão por chamada de `synthesize`; uma tarefa por célula, na mesma conexão:
//   run-task (modelo, voz, pcm 24 kHz, rate, language_hints, instruction) → espera task-started →
//   continue-task (texto, até 20 000 caracteres por mensagem) → finish-task → áudio em quadros BINÁRIOS
//   até task-finished. task-failed traz header.error_code. Cancelar: finish-task com `directive: "cancel"`.
// A chave chega pelo construtor; ela nunca entra em `VoiceSettings`.
import { randomUUID } from "node:crypto";
import { aiLanguageHint, type VoiceSettings } from "@/features/voz/settings-schema";
import {
  connectQwen,
  DEFAULT_CHUNK_TIMEOUT_MS,
  DEFAULT_RETRY_DELAY_MS,
  delay,
  MSG_QWEN_NO_AUDIO,
  MSG_QWEN_TIMEOUT,
  qwenDroppedMessage,
  qwenRefused,
  raceAbort,
  THROTTLE_CODE,
  ThrottledError,
  type QwenEngineOptions,
} from "./qwen";
import { pcmToWav, QWEN_SAMPLE_RATE, splitForSpeech } from "./qwen-audio";
import { undiciSocketFactory, type QwenSocket, type QwenSocketFactory } from "./qwen-socket";
import { speakableItems, VoiceCancelledError, VoiceError, type SpeechEngine, type SpeechItem } from "./types";

/** Limite de texto por `continue-task` documentado para o protocolo /inference. */
export const INFERENCE_TEXT_MAX = 20_000;
/** O volume é aplicado no PCM pelo app (como no Piper); a API recebe o seu padrão. */
const API_VOLUME = 50;

type Waiter = { event: string; resolve: () => void; reject: (error: Error) => void };

/** Conexão aberta no protocolo /inference: uma tarefa por vez, com prazo renovado a cada mensagem recebida. */
class InferenceConnection {
  private waiter: Waiter | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failure: Error | null = null;
  private audio: Buffer[] = [];
  private taskId: string | null = null;
  private closedByUs = false;
  private readonly seen: string[] = [];

  constructor(
    private readonly socket: QwenSocket,
    private readonly timeoutMs: number,
  ) {
    socket.onEvent = (event) => this.handle(event);
    socket.onBinary = (data) => {
      this.audio.push(data);
      this.touch();
    };
    socket.onClose = ({ code, reason }) => {
      if (this.closedByUs) return;
      console.error("Voz por IA: conexão fechada pelo servidor.", { code, reason, eventos: [...this.seen] });
      this.fail(new VoiceError(qwenDroppedMessage(code, reason)));
    };
  }

  private handle(message: Record<string, unknown>): void {
    const header = (message.header ?? {}) as Record<string, unknown>;
    const event = String(header.event ?? message.type ?? "");
    this.seen.push(event);
    if (this.seen.length > 20) this.seen.shift();
    this.touch();
    if (event === "task-failed") {
      const code = typeof header.error_code === "string" ? header.error_code : "erro";
      console.error("Voz por IA: a Alibaba devolveu um erro.", { code, message: header.error_message });
      this.fail(THROTTLE_CODE.test(code) ? new ThrottledError(code) : new VoiceError(qwenRefused(code)));
      return;
    }
    if (this.waiter && event === this.waiter.event) {
      const waiter = this.waiter;
      this.waiter = null;
      this.clearTimer();
      waiter.resolve();
    }
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Renova o prazo de quem espera (o áudio de uma célula longa chega aos poucos). */
  private touch(): void {
    if (!this.waiter) return;
    this.clearTimer();
    this.timer = setTimeout(() => this.fail(new VoiceError(MSG_QWEN_TIMEOUT)), this.timeoutMs);
  }

  private fail(error: Error): void {
    this.failure ??= error;
    const waiter = this.waiter;
    if (!waiter) return;
    this.waiter = null;
    this.clearTimer();
    waiter.reject(this.failure);
  }

  private waitFor(event: string): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<void>((resolve, reject) => {
      this.waiter = { event, resolve, reject };
      this.touch();
    });
  }

  private send(action: string, payload: Record<string, unknown>): void {
    this.socket.send({ header: { action, task_id: this.taskId, streaming: "duplex" }, payload });
  }

  /** Fala o texto de uma célula numa tarefa nova e devolve o PCM. */
  async speak(settings: VoiceSettings, text: string): Promise<Buffer[]> {
    this.taskId = randomUUID();
    this.audio = [];
    const parameters: Record<string, unknown> = {
      text_type: "PlainText",
      voice: settings.aiVoice,
      format: "pcm",
      sample_rate: QWEN_SAMPLE_RATE,
      volume: API_VOLUME,
      rate: settings.speed,
      pitch: 1,
    };
    const hint = aiLanguageHint(settings.aiLanguage);
    if (hint) parameters.language_hints = [hint];
    const instruction = settings.aiInstructions.trim();
    if (instruction) parameters.instruction = instruction;

    const started = this.waitFor("task-started");
    this.send("run-task", {
      task_group: "audio",
      task: "tts",
      function: "SpeechSynthesizer",
      model: settings.aiModel,
      parameters,
      input: {},
    });
    await started;
    const finished = this.waitFor("task-finished");
    for (const piece of splitForSpeech(text, INFERENCE_TEXT_MAX)) this.send("continue-task", { input: { text: piece } });
    this.send("finish-task", { input: {} });
    await finished;
    this.taskId = null;
    const audio = this.audio;
    this.audio = [];
    return audio;
  }

  /** Cancela a tarefa em andamento (se houver) e fecha. */
  cancel(): void {
    if (this.taskId && !this.closedByUs) {
      try {
        this.send("finish-task", { input: { directive: "cancel" } });
      } catch {
        // o fechamento abaixo resolve
      }
    }
    this.close();
  }

  close(): void {
    if (this.closedByUs) return;
    this.closedByUs = true;
    this.clearTimer();
    this.waiter = null;
    this.socket.close();
  }
}

export class QwenInferenceEngine implements SpeechEngine {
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

  async synthesize(
    items: SpeechItem[],
    settings: VoiceSettings,
    signal: AbortSignal,
    onCell: (n: number, wav: Buffer) => void,
  ): Promise<void> {
    if (signal.aborted) throw new VoiceCancelledError();
    const work = speakableItems(items);
    if (work.length === 0) return;

    let conn: InferenceConnection | null = null;
    const cancelOnAbort = () => conn?.cancel();
    signal.addEventListener("abort", cancelOnAbort, { once: true });
    try {
      for (const item of work) {
        for (let attempt = 0; ; attempt++) {
          try {
            if (!conn) {
              const socket = await connectQwen(this.socketFactory, settings.aiBaseUrl, this.apiKey, signal);
              conn = new InferenceConnection(socket, this.chunkTimeoutMs);
              if (signal.aborted) throw new VoiceCancelledError();
            }
            const pcm = await raceAbort(conn.speak(settings, item.text), signal);
            if (signal.aborted) throw new VoiceCancelledError();
            // Sem áudio, o MP3 sairia mudo e ficaria 24 h no cache: melhor avisar.
            if (pcm.reduce((sum, b) => sum + b.length, 0) < 2) throw new VoiceError(MSG_QWEN_NO_AUDIO);
            onCell(item.n, pcmToWav(pcm, QWEN_SAMPLE_RATE, settings.volume));
            break;
          } catch (error) {
            if (!(error instanceof ThrottledError) || attempt > 0 || signal.aborted) throw error;
            conn?.close();
            conn = null;
            await raceAbort(delay(this.retryDelayMs), signal);
          }
        }
      }
    } finally {
      signal.removeEventListener("abort", cancelOnAbort);
      conn?.close();
    }
  }
}
