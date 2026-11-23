// Hash do texto falado de uma célula (client-safe, sem Node): o servidor grava junto do áudio da narração e o
// editor recalcula sobre o texto atual. Diferente → a narração está desatualizada. Só a fala conta: mudar só a
// formatação (negrito, título…) não desatualiza o áudio.
import { toSpeakable } from "./speakable";

const OFFSET = 0xcbf29ce484222325n;
const PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;

/** FNV-1a de 64 bits sobre o texto falado (UTF-8), em 16 dígitos hexadecimais. */
export function speechHash(markdown: string): string {
  let hash = OFFSET;
  for (const byte of new TextEncoder().encode(toSpeakable(markdown))) {
    hash = ((hash ^ BigInt(byte)) * PRIME) & MASK;
  }
  return hash.toString(16).padStart(16, "0");
}
