// Grifo (caneta marca-texto) no texto das células: função pura, sem dependências, client-safe.
//
// Marcação: `==texto==` (Importante), `==!texto==` (Muito importante), `==!!texto==` (Essencial).
// Regra, aplicada linha a linha (o grifo nunca atravessa uma quebra de linha):
// - token = exatamente dois `=` seguidos, sem `\` antes (`\==` é texto) e sem outro `=` colado;
// - abertura = token seguido de 0, 1 ou 2 `!` e então de um caractere que não é espaço;
// - fechamento = token com um caractere que não é espaço logo antes;
// - da esquerda para a direita, cada abertura casa com o primeiro fechamento seguinte da linha
//   (o miolo não pode ser vazio); o que não casar é texto comum.
// Varredura em O(n), sem expressões regulares com retrocesso (células chegam a 200 000 caracteres).
// O plugin de exibição (`editor/remark-grifo.ts`) segue a mesma regra.
import type { Edit } from "./editor/markdown-format";

export type HighlightLevel = 1 | 2 | 3;

export const HIGHLIGHT_LEVELS: readonly { level: HighlightLevel; nome: string; marcador: string }[] = [
  { level: 1, nome: "Importante", marcador: "==" },
  { level: 2, nome: "Muito importante", marcador: "==!" },
  { level: 3, nome: "Essencial", marcador: "==!!" },
];

const CLOSE = "==";

/** Offsets no texto: `start..end` inclui os marcadores; `innerStart..innerEnd` é só o miolo. */
export type HighlightSpan = {
  start: number;
  end: number;
  innerStart: number;
  innerEnd: number;
  level: HighlightLevel;
};

const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

export function markerOf(level: HighlightLevel): string {
  return HIGHLIGHT_LEVELS[level - 1].marcador;
}

/** Tipo de um token de `==` na posição `i` (já sabido que é um token): abertura e/ou fechamento. */
export function classifyToken(
  text: string,
  i: number,
  lineStart: number,
  lineEnd: number,
): { opener: { level: HighlightLevel; innerStart: number } | null; closer: boolean } {
  let k = i + 2;
  let bangs = 0;
  while (bangs < 2 && k < lineEnd && text[k] === "!") {
    k++;
    bangs++;
  }
  const opener =
    k < lineEnd && !isSpace(text[k]) ? { level: (bangs + 1) as HighlightLevel, innerStart: k } : null;
  const closer = i > lineStart && !isSpace(text[i - 1]);
  return { opener, closer };
}

/** Posições dos tokens `==` em `text[lineStart..lineEnd)`. */
function tokensOfLine(text: string, lineStart: number, lineEnd: number): number[] {
  const tokens: number[] = [];
  let i = lineStart;
  while (i < lineEnd) {
    if (text[i] !== "=") {
      i++;
      continue;
    }
    let j = i;
    while (j < lineEnd && text[j] === "=") j++;
    if (j - i === 2 && text[i - 1] !== "\\") tokens.push(i);
    i = j;
  }
  return tokens;
}

function spansOfLine(text: string, lineStart: number, lineEnd: number, out: HighlightSpan[]): void {
  let open: { start: number; level: HighlightLevel; innerStart: number } | null = null;
  for (const t of tokensOfLine(text, lineStart, lineEnd)) {
    const kind = classifyToken(text, t, lineStart, lineEnd);
    if (open && kind.closer && t > open.innerStart) {
      out.push({ start: open.start, end: t + 2, innerStart: open.innerStart, innerEnd: t, level: open.level });
      open = null;
    } else if (!open && kind.opener) {
      open = { start: t, ...kind.opener };
    }
  }
}

export function findHighlights(text: string): HighlightSpan[] {
  const out: HighlightSpan[] = [];
  let lineStart = 0;
  while (lineStart <= text.length) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) lineEnd = text.length;
    spansOfLine(text, lineStart, lineEnd, out);
    lineStart = lineEnd + 1;
  }
  return out;
}

/** Remove só os marcadores pareados; o resto (inclusive `\==` e marcadores sem par) fica igual. */
export function stripHighlights(text: string): string {
  const spans = findHighlights(text);
  if (spans.length === 0) return text;
  let out = "";
  let pos = 0;
  for (const s of spans) {
    out += text.slice(pos, s.start) + text.slice(s.innerStart, s.innerEnd);
    pos = s.end;
  }
  return out + text.slice(pos);
}

/**
 * Aplica (1–3) ou remove (0) o grifo na seleção. Seleção em várias linhas: cada linha é tratada
 * à parte (o grifo não atravessa linha).
 */
export function highlightEdit(text: string, selStart: number, selEnd: number, level: HighlightLevel | 0): Edit {
  const s = Math.min(selStart, selEnd);
  const e = Math.max(selStart, selEnd);
  if (!text.slice(s, e).includes("\n")) return editLine(text, s, e, level);

  // Várias linhas: de baixo para cima, para os offsets de cima continuarem válidos.
  const lineStarts: number[] = [];
  let ls = text.lastIndexOf("\n", s - 1) + 1;
  while (ls <= e) {
    lineStarts.push(ls);
    const nl = text.indexOf("\n", ls);
    if (nl === -1 || nl >= e) break;
    ls = nl + 1;
  }
  let result = text;
  // A seleção final vai do miolo da primeira linha editada ao da última; a ponta final é corrigida
  // pelo que as linhas de cima (editadas depois) cresceram ou encolheram.
  let first: number | null = null;
  let lastEnd: number | null = null;
  let delta = 0;
  for (let n = lineStarts.length - 1; n >= 0; n--) {
    const start = lineStarts[n];
    const nl = result.indexOf("\n", start);
    const end = nl === -1 ? result.length : nl;
    const a = Math.max(s, start);
    const b = n === lineStarts.length - 1 ? Math.min(e, end) : end;
    if (level !== 0 && result.slice(a, b).trim() === "") continue;
    const before = result.length;
    const edit = editLine(result, a, b, level);
    result = edit.text;
    if (lastEnd === null) lastEnd = edit.selEnd;
    else delta += result.length - before;
    first = edit.selStart;
  }
  if (first === null || lastEnd === null) return { text, selStart: s, selEnd: e };
  return { text: result, selStart: first, selEnd: lastEnd + delta };
}

function editLine(text: string, s: number, e: number, level: HighlightLevel | 0): Edit {
  // Só a linha da seleção: várias linhas chamam esta função uma vez por linha.
  const lineStart = text.lastIndexOf("\n", s - 1) + 1;
  const nl = text.indexOf("\n", s);
  const spans: HighlightSpan[] = [];
  spansOfLine(text, lineStart, nl === -1 ? text.length : nl, spans);
  const inside = spans.find((sp) => (sp.innerStart <= s && e <= sp.innerEnd) || (sp.start <= s && e <= sp.end));

  if (level === 0) return removeSpans(text, s, e, spans);

  if (inside) {
    // Troca de nível: só o marcador de abertura muda.
    const oldLen = inside.innerStart - inside.start;
    const marker = markerOf(level);
    const shift = marker.length - oldLen;
    return {
      text: text.slice(0, inside.start) + marker + text.slice(inside.innerStart),
      selStart: Math.max(s, inside.innerStart) + shift,
      selEnd: Math.min(e, inside.innerEnd) + shift,
    };
  }

  let ts = s;
  let te = e;
  while (ts < te && isSpace(text[ts])) ts++;
  while (te > ts && isSpace(text[te - 1])) te--;
  const marker = markerOf(level);
  if (ts === te) {
    return { text: text.slice(0, e) + marker + CLOSE + text.slice(e), selStart: e + marker.length, selEnd: e + marker.length };
  }
  // Grifos que já estavam dentro da seleção são absorvidos pelo novo.
  const inner = stripHighlights(text.slice(ts, te));
  return {
    text: text.slice(0, ts) + marker + inner + CLOSE + text.slice(te),
    selStart: ts + marker.length,
    selEnd: ts + marker.length + inner.length,
  };
}

/** Remove os marcadores dos grifos que tocam a seleção (ou que contêm o cursor). */
function removeSpans(text: string, s: number, e: number, spans: HighlightSpan[]): Edit {
  const hit = spans.filter((sp) => (s === e ? sp.start <= s && s <= sp.end : sp.start < e && s < sp.end));
  if (hit.length === 0) return { text, selStart: s, selEnd: e };
  const removed: [number, number][] = [];
  for (const sp of hit) removed.push([sp.start, sp.innerStart], [sp.innerEnd, sp.end]);
  const map = (p: number): number => {
    let out = p;
    for (const [a, b] of removed) {
      if (p >= b) out -= b - a;
      else if (p > a) out -= p - a;
    }
    return out;
  };
  let out = "";
  let pos = 0;
  for (const [a, b] of removed) {
    out += text.slice(pos, a);
    pos = b;
  }
  out += text.slice(pos);
  return { text: out, selStart: map(s), selEnd: map(e) };
}
