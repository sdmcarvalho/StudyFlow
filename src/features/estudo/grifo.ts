// Grifo (caneta marca-texto) no texto das células: função pura, sem dependências, client-safe.
//
// Marcação: `==texto==` (Importante), `==!texto==` (Muito importante), `==!!texto==` (Essencial).
// Regra, aplicada linha a linha (o grifo nunca atravessa uma quebra de linha):
// - token = exatamente dois `=` seguidos, sem `\` antes (`\==` é texto) e sem outro `=` colado;
// - abertura = token seguido de 0, 1 ou 2 `!` e então de um caractere que não é espaço;
// - fechamento = token com um caractere que não é espaço logo antes;
// - da esquerda para a direita, cada abertura casa com o primeiro fechamento seguinte da linha
//   (o miolo não pode ser vazio); o que não casar é texto comum.
// - `==` dentro de código (crases), de fórmula (`$`) ou de bloco de código (cercas) não conta.
// Tudo em O(n), sem expressões regulares com retrocesso (células chegam a 200 000 caracteres).
// O plugin de exibição (`editor/remark-grifo.ts`) segue a mesma regra sobre a árvore do Markdown.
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

// --- Linhas e blocos de código --------------------------------------------------------------

type Line = { start: number; end: number; code: boolean };

/** Linha de cerca (``` ou ~~~, até 3 espaços antes) ou de `$$` sozinho: abre/fecha um bloco. */
function isFence(text: string, start: number, end: number): boolean {
  let i = start;
  while (i < end && i - start < 3 && text[i] === " ") i++;
  const ch = text[i];
  if (ch === "`" || ch === "~") return text[i + 1] === ch && text[i + 2] === ch;
  if (ch === "$" && text[i + 1] === "$") {
    let j = i + 2;
    while (j < end && /\s/.test(text[j])) j++;
    return j === end;
  }
  return false;
}

/** Linhas de `text[from..to]`; `code` marca as cercas e o que está entre elas. */
function linesOf(text: string, from = 0, to = text.length, startsInCode = false): Line[] {
  const lines: Line[] = [];
  let inCode = startsInCode;
  let start = from;
  for (;;) {
    let end = text.indexOf("\n", start);
    if (end === -1 || end > to) end = Math.max(to, start);
    const fence = isFence(text, start, end);
    lines.push({ start, end, code: inCode || fence });
    if (fence) inCode = !inCode;
    if (end >= to || end >= text.length) break;
    start = end + 1;
  }
  return lines;
}

/** Se a linha que começa em `lineStart` está dentro de um bloco de código. */
function codeStateAt(text: string, lineStart: number): boolean {
  if (lineStart === 0) return false;
  let inCode = false;
  for (const line of linesOf(text, 0, lineStart - 1)) if (isFence(text, line.start, line.end)) inCode = !inCode;
  return inCode;
}

// --- Tokens numa linha ----------------------------------------------------------------------

/**
 * Trechos protegidos da linha: código inline (sequências de crases de mesmo tamanho) e fórmula
 * (`$`/`$$` sem escape). Cada sequência casa com a próxima de mesmo tamanho; O(n).
 */
function protectedRanges(text: string, start: number, end: number): [number, number][] {
  const runs: { at: number; len: number; ch: string }[] = [];
  let i = start;
  while (i < end) {
    const ch = text[i];
    if ((ch === "`" || ch === "$") && text[i - 1] !== "\\") {
      let j = i;
      while (j < end && text[j] === ch) j++;
      runs.push({ at: i, len: j - i, ch });
      i = j;
    } else i++;
  }
  // Próxima sequência de mesmo tipo e tamanho, de trás para a frente.
  const next = new Array<number>(runs.length).fill(-1);
  const seen = new Map<string, number>();
  for (let r = runs.length - 1; r >= 0; r--) {
    const key = runs[r].ch + runs[r].len;
    next[r] = seen.get(key) ?? -1;
    seen.set(key, r);
  }
  const ranges: [number, number][] = [];
  let r = 0;
  while (r < runs.length) {
    const n = next[r];
    if (n === -1) {
      r++;
      continue;
    }
    ranges.push([runs[r].at, runs[n].at + runs[n].len]);
    r = n + 1;
  }
  return ranges;
}

/** Tipo de um token de `==` na posição `i`: abertura (com nível e início do miolo) e/ou fechamento. */
function classifyToken(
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

/** Posições dos tokens `==` em `text[lineStart..lineEnd)`, fora de código e fórmula. */
function tokensOfLine(text: string, lineStart: number, lineEnd: number): number[] {
  const guard = protectedRanges(text, lineStart, lineEnd);
  let g = 0;
  const tokens: number[] = [];
  let i = lineStart;
  while (i < lineEnd) {
    if (g < guard.length && i >= guard[g][0]) {
      i = Math.max(i, guard[g][1]);
      g++;
      continue;
    }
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
  for (const line of linesOf(text)) if (!line.code) spansOfLine(text, line.start, line.end, out);
  return out;
}

function stripSpans(text: string, spans: HighlightSpan[]): string {
  if (spans.length === 0) return text;
  let out = "";
  let pos = 0;
  for (const s of spans) {
    out += text.slice(pos, s.start) + text.slice(s.innerStart, s.innerEnd);
    pos = s.end;
  }
  return out + text.slice(pos);
}

/** Remove só os marcadores pareados; o resto (código, `\==`, marcadores sem par) fica igual. */
export function stripHighlights(text: string): string {
  return stripSpans(text, findHighlights(text));
}

// --- Edição ---------------------------------------------------------------------------------

/**
 * Tamanho do prefixo de bloco da linha (recuo, `#… `, `> `, `- `, `* `, `+ `, `1. `, `1) `,
 * `[ ] `/`[x] `), que fica fora do grifo. Varredura simples, O(tamanho do prefixo).
 */
function blockPrefix(line: string): number {
  let i = 0;
  for (;;) {
    const at = i;
    while (line[i] === " " || line[i] === "\t") i++;
    if (line[i] === "#") {
      let j = i;
      while (line[j] === "#" && j - i < 6) j++;
      if (line[j] === " ") i = j + 1;
    } else if (line[i] === ">") {
      i++;
      if (line[i] === " ") i++;
    } else if ((line[i] === "-" || line[i] === "*" || line[i] === "+") && line[i + 1] === " ") {
      i += 2;
    } else if (/[0-9]/.test(line[i] ?? "")) {
      let j = i;
      while (/[0-9]/.test(line[j] ?? "") && j - i < 9) j++;
      if ((line[j] === "." || line[j] === ")") && line[j + 1] === " ") i = j + 2;
    } else if (line[i] === "[" && /[ xX]/.test(line[i + 1] ?? "") && line[i + 2] === "]" && line[i + 3] === " ") {
      i += 4;
    }
    if (i === at) return i;
  }
}

/**
 * Aplica (1–3) ou remove (0) o grifo na seleção. Cada linha é tratada à parte (o grifo não
 * atravessa linha); linhas de bloco de código ficam como estão. O(n) no tamanho do trecho.
 */
export function highlightEdit(text: string, selStart: number, selEnd: number, level: HighlightLevel | 0): Edit {
  const s = Math.min(selStart, selEnd);
  const e = Math.max(selStart, selEnd);
  const first = text.lastIndexOf("\n", s - 1) + 1;
  const nl = text.indexOf("\n", e);
  const last = nl === -1 ? text.length : nl;
  const lines = linesOf(text, first, last, codeStateAt(text, first));
  const multi = lines.length > 1;

  const parts: string[] = [];
  let outPos = first; // posição no texto novo do início da linha atual
  let newStart: number | null = null;
  let newEnd: number | null = null;
  for (let n = 0; n < lines.length; n++) {
    const { start, end, code } = lines[n];
    const line = text.slice(start, end);
    const a = Math.max(s, start) - start;
    const b = Math.min(e, end) - start;
    const skip = code || (multi && level !== 0 && line.slice(a, b).trim() === "");
    if (skip) {
      parts.push(line);
    } else {
      const edit = editLine(line, a, b, level);
      if (edit.text !== line || !multi) {
        if (newStart === null) newStart = outPos + edit.selStart;
        newEnd = outPos + edit.selEnd;
      }
      parts.push(edit.text);
    }
    outPos += parts[parts.length - 1].length + 1;
  }
  if (newStart === null || newEnd === null) return { text, selStart: s, selEnd: e };
  return { text: text.slice(0, first) + parts.join("\n") + text.slice(last), selStart: newStart, selEnd: newEnd };
}

/** Uma linha só (sem `\n`), com a seleção em offsets da linha. */
function editLine(line: string, s: number, e: number, level: HighlightLevel | 0): Edit {
  const spans: HighlightSpan[] = [];
  spansOfLine(line, 0, line.length, spans);

  if (level === 0) return removeSpans(line, s, e, spans);

  const marker = markerOf(level);
  const changeLevel = (sp: HighlightSpan): Edit => {
    const shift = marker.length - (sp.innerStart - sp.start);
    return {
      text: line.slice(0, sp.start) + marker + line.slice(sp.innerStart),
      selStart: Math.max(s, sp.innerStart) + shift,
      selEnd: Math.min(e, sp.innerEnd) + shift,
    };
  };
  const inside = spans.find((sp) => sp.start <= s && e <= sp.end);
  if (inside) return changeLevel(inside);

  const prefix = blockPrefix(line);
  let ts = Math.max(s, prefix);
  let te = Math.max(e, prefix);
  while (ts < te && isSpace(line[ts])) ts++;
  while (te > ts && isSpace(line[te - 1])) te--;

  if (ts === te) {
    // Seleção vazia (ou só espaços): encostada num grifo, age sobre ele; senão, marcadores vazios.
    const p = Math.max(e, prefix);
    const touching = spans.find((sp) => sp.start <= p && p <= sp.end);
    if (touching) return changeLevel(touching);
    return { text: line.slice(0, p) + marker + CLOSE + line.slice(p), selStart: p + marker.length, selEnd: p + marker.length };
  }

  // Grifos que a seleção toca (mesmo em parte) são absorvidos pelo novo: nada de marca solta.
  for (const sp of spans) {
    if (sp.start < te && ts < sp.end) {
      ts = Math.min(ts, sp.start);
      te = Math.max(te, sp.end);
    }
  }
  const inner = stripHighlights(line.slice(ts, te));
  return {
    text: line.slice(0, ts) + marker + inner + CLOSE + line.slice(te),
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
  return { text: stripSpans(text, hit), selStart: map(s), selEnd: map(e) };
}
