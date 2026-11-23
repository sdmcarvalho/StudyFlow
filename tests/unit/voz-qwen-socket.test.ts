// @vitest-environment node
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkVoiceGatewayUrl, undiciSocketFactory } from "@/features/voz/engine/qwen-socket";

let server: http.Server;
let port = 0;
let seenAuth: string | undefined;
let status = 401;
let body = "";

beforeAll(async () => {
  server = http.createServer((_req, res) => res.end());
  server.on("upgrade", (req, socket) => {
    seenAuth = req.headers.authorization;
    if (req.url?.startsWith("/ok")) {
      // Handshake de verdade (RFC 6455) e dois quadros do servidor: um de texto (JSON) e um binário.
      const accept = createHash("sha1")
        .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      const text = Buffer.from(JSON.stringify({ header: { event: "task-started" } }));
      socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
      socket.write(Buffer.from([0x82, 4, 1, 0, 2, 0]));
      // O próximo quadro do cliente é o de fechamento: encerra a conexão para o servidor poder fechar.
      socket.on("data", () => socket.destroy());
      return;
    }
    if (body) {
      const gz = gzipSync(Buffer.from(body));
      socket.write(
        `HTTP/1.1 ${status} Recusado\r\nConnection: close\r\nContent-Type: application/json\r\n` +
          `Content-Encoding: gzip\r\nContent-Length: ${gz.length}\r\n\r\n`,
      );
      socket.end(gz);
      return;
    }
    socket.end(`HTTP/1.1 ${status} Recusado\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  delete process.env.STUDYFLOW_AI_ALLOW_PRIVATE;
  seenAuth = undefined;
  body = "";
});

describe("undiciSocketFactory", () => {
  it("envia a chave no cabeçalho Authorization e trata 401 como chave recusada", async () => {
    process.env.STUDYFLOW_AI_ALLOW_PRIVATE = "1";
    status = 401;
    await expect(
      undiciSocketFactory(`ws://127.0.0.1:${port}/api-ws/v1/realtime?model=m`, "sk-teste-invalida"),
    ).rejects.toMatchObject({ kind: "auth" });
    expect(seenAuth).toBe("Bearer sk-teste-invalida");
  });

  it("traz o código da recusa que a Alibaba manda no corpo (gzip)", async () => {
    process.env.STUDYFLOW_AI_ALLOW_PRIVATE = "1";
    status = 401;
    body = JSON.stringify({ code: "InvalidApiKey", message: "Invalid API-key provided.", request_id: "x" });
    await expect(undiciSocketFactory(`ws://127.0.0.1:${port}/r?model=m`, "sk-teste-invalida")).rejects.toMatchObject({
      kind: "auth",
      code: "InvalidApiKey",
    });
  });

  it("trata 429 como limite de pedidos", async () => {
    process.env.STUDYFLOW_AI_ALLOW_PRIVATE = "1";
    status = 429;
    await expect(undiciSocketFactory(`ws://127.0.0.1:${port}/r?model=m`, "sk-teste-invalida")).rejects.toMatchObject({
      kind: "throttle",
    });
  });

  it("recusa endereço local sem a liberação de desenvolvimento, sem conectar", async () => {
    await expect(undiciSocketFactory(`ws://127.0.0.1:${port}/r`, "sk-teste-invalida")).rejects.toThrow(
      "Endereço do gateway não permitido.",
    );
    expect(seenAuth).toBeUndefined();
  });
});

describe("undiciSocketFactory: quadros do servidor", () => {
  it("entrega o JSON em onEvent e o quadro binário em onBinary", async () => {
    process.env.STUDYFLOW_AI_ALLOW_PRIVATE = "1";
    const events: Record<string, unknown>[] = [];
    const binaries: Buffer[] = [];
    const socket = await undiciSocketFactory(`ws://127.0.0.1:${port}/ok`, "sk-teste-invalida");
    await new Promise<void>((resolve) => {
      socket.onEvent = (event) => events.push(event);
      socket.onBinary = (data) => {
        binaries.push(data);
        resolve();
      };
    });
    socket.close();
    expect(events).toEqual([{ header: { event: "task-started" } }]);
    expect(binaries.map((b) => Array.from(b))).toEqual([[1, 0, 2, 0]]);
  });
});

describe("checkVoiceGatewayUrl", () => {
  it("aceita o wss da Alibaba", () => {
    expect(checkVoiceGatewayUrl("wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime")).toBeNull();
  });
  it("recusa ws local sem a liberação", () => {
    expect(checkVoiceGatewayUrl("ws://127.0.0.1:1/x")).not.toBeNull();
  });
  it("recusa https com a mensagem de wss", () => {
    expect(checkVoiceGatewayUrl("https://x.com")).toBe("Use uma URL wss válida para a voz.");
  });
});
