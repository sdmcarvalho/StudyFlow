// Conexão WebSocket com o gateway da voz por IA (Qwen3-TTS em tempo real). Só para o servidor.
//
// Usa o `WebSocket` do pacote `undici` (não o global), porque ele aceita `headers` (a chave vai em
// `Authorization: Bearer`) e `dispatcher`: o `Agent` é o da política anti-SSRF do gateway de IA
// (`url-policy.ts`), então o nome do servidor só pode resolver para endereço público.
//
// O undici não conta o status HTTP quando o handshake é recusado (só fecha com 1006). Por isso cada conexão
// passa por um interceptor que anota o status da resposta: 401/403 → chave recusada, 429 → limite de pedidos.
import { gunzipSync } from "node:zlib";
import { Agent, WebSocket, type Dispatcher } from "undici";
import { agentOptions, BlockedDestinationError, checkGatewayUrlSyntax } from "@/features/ai/url-policy";

export const MSG_VOICE_URL_INVALID = "Use uma URL wss válida para a voz.";

export type QwenConnectErrorKind = "auth" | "throttle" | "network";

/** O handshake falhou. `kind` diz por quê; `code` é o código que a Alibaba manda no corpo da recusa
 *  (ex.: "InvalidApiKey"), já limpo. A mensagem nunca leva a chave. */
export class QwenConnectError extends Error {
  constructor(
    public readonly kind: QwenConnectErrorKind,
    public readonly code?: string,
  ) {
    super(`Falha ao conectar à voz por IA (${kind}).`);
    this.name = "QwenConnectError";
  }
}

/** Socket já aberto. Quem usa troca `onEvent`, `onBinary` e `onClose`; `send` manda o JSON como veio. */
export type QwenSocket = {
  send(event: Record<string, unknown>): void;
  close(): void;
  /** Quadro de texto (JSON) do servidor. */
  onEvent: (event: Record<string, unknown>) => void;
  /** Quadro binário: no protocolo /inference, é o áudio. */
  onBinary: (data: Buffer) => void;
  onClose: (info: { code: number; reason: string }) => void;
};

export type QwenSocketFactory = (url: string, apiKey: string) => Promise<QwenSocket>;

/** Problema da URL do gateway de voz (mensagem para o usuário), ou `null`. `wss`/`ws` seguem as regras de
 *  `https`/`http` do gateway de IA (o `ws` e os endereços privados só com `STUDYFLOW_AI_ALLOW_PRIVATE=1`). */
export function checkVoiceGatewayUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return MSG_VOICE_URL_INVALID;
  }
  if (parsed.protocol !== "wss:" && parsed.protocol !== "ws:") return MSG_VOICE_URL_INVALID;
  const asHttp = (parsed.protocol === "wss:" ? "https:" : "http:") + url.trim().slice(parsed.protocol.length);
  return checkGatewayUrlSyntax(asHttp);
}

let sharedAgent: Agent | null = null;

type StatusBox = { status?: number; gzip?: boolean; body: Buffer[]; bodyBytes: number };

const BODY_MAX = 4096;

/** Valor de um cabeçalho da resposta (o undici entrega um objeto com nomes em minúsculas). */
function headerValue(headers: unknown, name: string): string {
  if (!headers || typeof headers !== "object") return "";
  const value = (headers as Record<string, unknown>)[name];
  return Array.isArray(value) ? String(value[0] ?? "") : typeof value === "string" ? value : "";
}

/** Código da recusa no corpo JSON da Alibaba ({"code":"InvalidApiKey",...}), só com caracteres seguros. */
function refusalCode(box: StatusBox): string | undefined {
  if (box.body.length === 0) return undefined;
  let raw = Buffer.concat(box.body);
  if (box.gzip) {
    try {
      raw = gunzipSync(raw);
    } catch {
      return undefined;
    }
  }
  const match = /"code"\s*:\s*"([A-Za-z0-9._-]{1,40})"/.exec(raw.toString("utf8"));
  return match?.[1];
}

/** Dispatcher desta conexão: o Agent compartilhado + o interceptor que anota o status do handshake. */
function dispatcherFor(box: StatusBox): Dispatcher {
  sharedAgent ??= new Agent(agentOptions());
  return sharedAgent.compose((dispatch) => (options, handler) => {
    const wrapped = Object.create(handler) as Dispatcher.DispatchHandler & Record<string, unknown>;
    const original = handler as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>;
    for (const [name, statusIndex] of [
      ["onResponseStart", 1],
      ["onRequestUpgrade", 1],
      ["onHeaders", 0],
      ["onUpgrade", 0],
    ] as const) {
      const fn = original[name];
      if (typeof fn !== "function") continue;
      wrapped[name] = (...args: unknown[]) => {
        if (typeof args[statusIndex] === "number") box.status = args[statusIndex] as number;
        if (name === "onResponseStart") box.gzip = /gzip/i.test(headerValue(args[2], "content-encoding"));
        return fn.apply(handler, args);
      };
    }
    // Guarda o começo do corpo da recusa (onde a Alibaba põe o código), sem mudar o que o handler recebe.
    const onData = original.onResponseData;
    if (typeof onData === "function") {
      wrapped.onResponseData = (...args: unknown[]) => {
        const chunk = args[1];
        if (box.bodyBytes < BODY_MAX && chunk instanceof Uint8Array) {
          box.body.push(Buffer.from(chunk));
          box.bodyBytes += chunk.length;
        }
        return onData.apply(handler, args);
      };
    }
    return dispatch(options, wrapped);
  });
}

function kindFor(status: number | undefined): QwenConnectErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "throttle";
  return "network";
}

export const undiciSocketFactory: QwenSocketFactory = (url, apiKey) => {
  if (checkVoiceGatewayUrl(url) !== null) return Promise.reject(new BlockedDestinationError());
  const box: StatusBox = { body: [], bodyBytes: 0 };
  return new Promise<QwenSocket>((resolve, reject) => {
    let opened = false;
    const ws = new WebSocket(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      dispatcher: dispatcherFor(box),
    });
    // Quadros binários (o áudio do protocolo /inference) chegam como ArrayBuffer, sem passar por Blob.
    ws.binaryType = "arraybuffer";
    const socket: QwenSocket = {
      send(event) {
        ws.send(JSON.stringify(event));
      },
      close() {
        try {
          ws.close();
        } catch {
          // já fechado
        }
      },
      onEvent: () => {},
      onBinary: () => {},
      onClose: () => {},
    };
    ws.addEventListener("open", () => {
      opened = true;
      resolve(socket);
    });
    ws.addEventListener("message", (message) => {
      if (typeof message.data !== "string") {
        if (message.data instanceof ArrayBuffer) socket.onBinary(Buffer.from(message.data));
        return;
      }
      let event: unknown;
      try {
        event = JSON.parse(message.data);
      } catch {
        return;
      }
      if (typeof event === "object" && event !== null && !Array.isArray(event)) {
        socket.onEvent(event as Record<string, unknown>);
      }
    });
    ws.addEventListener("close", (event) => {
      if (opened) socket.onClose({ code: event.code, reason: event.reason });
      else reject(new QwenConnectError(kindFor(box.status), refusalCode(box)));
    });
  });
};
