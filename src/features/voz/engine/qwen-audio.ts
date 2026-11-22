// Áudio da voz por IA: divisão do texto em pedaços e montagem do WAV a partir do PCM que a API manda.
// Funções puras, sem rede. Só para o servidor (usa Buffer).
import { buildWav } from "@/features/voz/wav";

/** O motor pede `sample_rate: 24000` e `response_format: "pcm"` (s16le mono). */
export const QWEN_SAMPLE_RATE = 24000;
/** Limite de texto por pedido documentado para o Qwen3-TTS (a API HTTP; usado também no tempo real). */
export const QWEN_CHUNK_CHARS = 600;

const SENTENCE_END = /[.!?…;]\s/g;

/**
 * Divide o texto em pedaços de até `max` caracteres. Corta no último fim de frase dentro do limite; sem frase,
 * no último espaço; sem espaço, corte seco. Os pedaços vêm sem espaços nas pontas e nunca vazios.
 */
export function splitForSpeech(text: string, max: number = QWEN_CHUNK_CHARS): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let cut = -1;
    for (const match of window.matchAll(SENTENCE_END)) {
      const end = match.index + 1; // depois da pontuação
      if (end <= max) cut = end;
    }
    if (cut <= 0) {
      const space = window.lastIndexOf(" ");
      cut = space > 0 ? space : max;
    }
    const part = rest.slice(0, cut).trim();
    if (part) parts.push(part);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Junta os pedaços de PCM (s16le mono) num WAV, aplicando o volume (≤ 1). Byte ímpar no fim é descartado. */
export function pcmToWav(chunks: Buffer[], sampleRate: number, volume: number): Buffer {
  const pcm = Buffer.concat(chunks);
  const count = Math.floor(pcm.length / 2);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const value = pcm.readInt16LE(i * 2);
    samples[i] = volume === 1 ? value : Math.max(-32768, Math.min(32767, Math.round(value * volume)));
  }
  return buildWav(samples, sampleRate);
}
