// @vitest-environment node
import { describe, expect, it } from "vitest";
import { pcmToWav, QWEN_CHUNK_CHARS, QWEN_SAMPLE_RATE, splitForSpeech } from "@/features/voz/engine/qwen-audio";
import { parseWavHeader, wavSamples } from "@/features/voz/wav";

describe("splitForSpeech", () => {
  it("texto curto fica num pedaço só", () => {
    expect(splitForSpeech("Oi.")).toEqual(["Oi."]);
  });

  it("corta em fim de frase, sem passar de 600", () => {
    const sentence = "Esta é uma frase de exemplo com umas noventa e poucas letras para encher o pedaço todo.";
    const text = Array.from({ length: 14 }, () => sentence).join(" ");
    const parts = splitForSpeech(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(QWEN_CHUNK_CHARS);
      expect(part.endsWith(".")).toBe(true);
    }
    expect(parts.join(" ")).toBe(text);
  });

  it("sem espaço nem pontuação, corte seco a cada 600", () => {
    expect(splitForSpeech("a".repeat(2000)).map((p) => p.length)).toEqual([600, 600, 600, 200]);
  });

  it("sem pontuação, corta no espaço", () => {
    const text = Array.from({ length: 150 }, () => "palavrinha").join(" ");
    const parts = splitForSpeech(text);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(600);
      expect(part.startsWith("palavrinha")).toBe(true);
      expect(part.endsWith("palavrinha")).toBe(true);
    }
    expect(parts.join(" ")).toBe(text);
  });

  it("texto vazio ou só espaços não gera pedaço", () => {
    expect(splitForSpeech("   ")).toEqual([]);
  });
});

describe("pcmToWav", () => {
  it("junta os pedaços num WAV de 24 000 Hz que o leitor do projeto aceita", () => {
    const wav = pcmToWav([Buffer.from([0x10, 0x00]), Buffer.from([0x20, 0x00])], QWEN_SAMPLE_RATE, 1);
    const header = parseWavHeader(wav);
    expect(header).toMatchObject({ sampleRate: 24000, sampleCount: 2 });
    expect(Array.from(wavSamples(wav, header))).toEqual([16, 32]);
  });

  it("aplica o volume nas amostras", () => {
    const pcm = Buffer.alloc(4);
    pcm.writeInt16LE(1000, 0);
    pcm.writeInt16LE(-32768, 2);
    const half = pcmToWav([pcm], QWEN_SAMPLE_RATE, 0.5);
    expect(Array.from(wavSamples(half, parseWavHeader(half)))).toEqual([500, -16384]);
    const full = pcmToWav([pcm], QWEN_SAMPLE_RATE, 1);
    expect(Array.from(wavSamples(full, parseWavHeader(full)))).toEqual([1000, -32768]);
  });

  it("um byte solto no fim (PCM ímpar) é descartado", () => {
    const wav = pcmToWav([Buffer.from([0x01, 0x00, 0x02])], QWEN_SAMPLE_RATE, 1);
    expect(parseWavHeader(wav).sampleCount).toBe(1);
  });
});
