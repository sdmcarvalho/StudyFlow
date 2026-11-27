// Plugin remark próprio do grifo: `==…==`, `==!…==`, `==!!…==` viram <mark data-grifo="1|2|3">.
//
// Segue a mesma regra de `features/estudo/grifo.ts`, mas sobre a árvore já interpretada: o grifo
// pode conter (e estar dentro de) negrito, itálico, links e código inline; não vale dentro de
// código, fórmula ou HTML, e não atravessa quebra de linha nem parágrafo. `\==` é texto: como o
// valor do nó já vem sem a barra, o escape é lido na fonte (`file.value` + `position`).
// Nada de HTML cru: o nó novo só pede ao rehype um elemento `mark` com um atributo `data-grifo`.
import type { HighlightLevel } from "../grifo";

type Point = { offset?: number };
type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: Point; end: Point };
  data?: Record<string, unknown>;
};
type File = { value?: unknown };

const SKIP = new Set(["code", "inlineCode", "math", "inlineMath", "html"]);
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/.test(ch);

/** Para cada caractere do valor de um nó `text`, se ele veio de um escape `\x` na fonte. */
function escapedChars(node: MdNode, source: string): boolean[] | null {
  const value = node.value ?? "";
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return null;
  const src = source.slice(start, end);
  if (src === value || !src.includes("\\")) return null;
  const out = new Array<boolean>(value.length).fill(false);
  let i = 0;
  let j = 0;
  while (i < value.length && j < src.length) {
    if (src[j] === "\\" && j + 1 < src.length && ASCII_PUNCT.test(src[j + 1]) && value[i] === src[j + 1]) {
      out[i] = true;
      i++;
      j += 2;
    } else if (src[j] === "&" && value[i] !== "&") {
      // Entidade (`&amp;`, `&#61;`…): vira um caractere; nunca é marcador.
      const semi = src.indexOf(";", j);
      j = semi === -1 ? j + 1 : semi + 1;
      out[i] = true;
      i++;
    } else if (src[j] === value[i]) {
      i++;
      j++;
    } else {
      j++;
    }
  }
  return out;
}

type Piece = { node: MdNode; esc: boolean[] | null };

const isBreak = (p: Piece | undefined): boolean => p !== undefined && p.node.type === "break";

/** Primeiro par (abertura mais à esquerda + primeiro fechamento seguinte) numa lista de filhos. */
function findPair(
  pieces: Piece[],
  from: number,
): { i: number; a: number; innerA: number; level: HighlightLevel; j: number; b: number } | null {
  let open: { i: number; a: number; innerA: number; level: HighlightLevel } | null = null;
  for (let i = from; i < pieces.length; i++) {
    const { node, esc } = pieces[i];
    if (node.type === "break") {
      open = null;
      continue;
    }
    if (node.type !== "text") continue;
    const v = node.value ?? "";
    let k = 0;
    while (k < v.length) {
      const ch = v[k];
      if (ch === "\n") {
        open = null;
        k++;
        continue;
      }
      if (ch !== "=") {
        k++;
        continue;
      }
      let r = k;
      while (r < v.length && v[r] === "=") r++;
      const isToken = r - k === 2 && !(esc && (esc[k] || esc[k + 1]));
      if (isToken) {
        const before = k > 0 ? v[k - 1] : i > from && !isBreak(pieces[i - 1]) ? "x" : undefined;
        const closer = before !== undefined && !isSpace(before);
        if (open && closer && (open.i !== i || k > open.innerA)) {
          return { ...open, j: i, b: k };
        }
        if (!open) {
          let m = r;
          let bangs = 0;
          while (bangs < 2 && m < v.length && v[m] === "!") {
            m++;
            bangs++;
          }
          const after = m < v.length ? v[m] : i + 1 < pieces.length && !isBreak(pieces[i + 1]) ? "x" : undefined;
          if (after !== undefined && !isSpace(after)) {
            open = { i, a: k, innerA: m, level: (bangs + 1) as HighlightLevel };
          }
        }
      }
      k = r;
    }
  }
  return null;
}

function textPiece(value: string, esc: boolean[] | null, from: number, to: number): Piece | null {
  if (to <= from) return null;
  return { node: { type: "text", value: value.slice(from, to) }, esc: esc ? esc.slice(from, to) : null };
}

function transformChildren(children: MdNode[], source: string): MdNode[] {
  const pieces: Piece[] = children.map((node) => ({
    node,
    esc: node.type === "text" ? escapedChars(node, source) : null,
  }));
  const out: MdNode[] = [];
  // `from` avança sobre `pieces` (sem recriar o array a cada par: linear no número de grifos).
  let from = 0;
  for (;;) {
    const pair = findPair(pieces, from);
    if (!pair) break;
    const { i, a, innerA, level, j, b } = pair;
    const first = pieces[i];
    const last = pieces[j];
    const fv = first.node.value ?? "";
    const lv = last.node.value ?? "";
    for (let n = from; n < i; n++) out.push(pieces[n].node);
    const before = textPiece(fv, first.esc, 0, a);
    if (before) out.push(before.node);
    const inner: MdNode[] = [];
    if (i === j) {
      const mid = textPiece(fv, first.esc, innerA, b);
      if (mid) inner.push(mid.node);
    } else {
      const head = textPiece(fv, first.esc, innerA, fv.length);
      if (head) inner.push(head.node);
      for (let n = i + 1; n < j; n++) inner.push(pieces[n].node);
      const tail = textPiece(lv, last.esc, 0, b);
      if (tail) inner.push(tail.node);
    }
    out.push({
      type: "grifo",
      children: inner,
      data: { hName: "mark", hProperties: { "data-grifo": String(level) } },
    });
    const rest = textPiece(lv, last.esc, b + 2, lv.length);
    if (rest) {
      pieces[j] = rest;
      from = j;
    } else {
      from = j + 1;
    }
  }
  for (let n = from; n < pieces.length; n++) out.push(pieces[n].node);
  return out;
}

function walk(node: MdNode, source: string): void {
  if (SKIP.has(node.type) || !node.children) return;
  for (const child of node.children) walk(child, source);
  if (node.children.some((c) => c.type === "text" && (c.value ?? "").includes("=="))) {
    node.children = transformChildren(node.children, source);
  }
}

export default function remarkGrifo() {
  return (tree: MdNode, file: File): void => {
    walk(tree, typeof file.value === "string" ? file.value : String(file.value ?? ""));
  };
}
