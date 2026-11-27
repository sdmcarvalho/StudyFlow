# Card com Markdown e botão Formatar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Modal de card largo (Pergunta | Resposta), botão Formatar que reorganiza os dois campos em Markdown pela IA, e Markdown renderizado no modal de Testes.

**Architecture:** Uma server action nova `formatCardText` em `src/features/ai/actions.ts`, sobre o `runAiText` existente com opções (prompt de sistema, teto de tokens, recusar em vez de cortar). O `CardFormModal` ganha o layout em duas colunas (novo tamanho `xl` do `Modal`) e o botão. O `TestModal` usa o `MarkdownView` do editor.

**Tech Stack:** Next 16 (server actions), React, CSS Modules, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-27-card-markdown-design.md`

## Global Constraints

- Sem dependências novas. Interface, mensagens, comentários e testes em pt-BR.
- Limite de cada campo: 5 000 caracteres. Teto de tokens do Formatar: 4 000.
- Textos dos prompts: exatamente os da spec (seção "Prompts").
- Mensagem de excesso: "O texto formatado passou de 5 000 caracteres; encurte o texto e tente de novo."
- Testes simulam a IA (mock de `createGatewayClient`/actions); nenhuma chamada real.
- Vitest pelo PowerShell (no bash com `/c/…` carregam 2 cópias).

## Review Focus

1. Formatar com um dos campos vazio → só o outro é enviado e trocado; o vazio continua vazio.
2. Usuário edita um campo enquanto o Formatar roda → o resultado da IA não deve apagar sem aviso o que foi digitado depois (regra: aplicar só se o campo ainda tem o texto enviado).
3. Fechar o modal durante o Formatar → nada é aplicado, nenhum erro de estado em componente desmontado.
4. Resposta da IA com cerca ```` ```markdown ```` ou ```` ``` ```` em volta → cerca retirada; cerca no meio do texto fica.
5. Card antigo com texto puro (quebras de linha simples) no Testes → continua legível (parágrafos/linhas visíveis).

---

### Task 1: Server action `formatCardText`

**Files:**
- Modify: `src/features/ai/actions.ts`
- Test: `tests/unit/ai-text-actions.test.ts`

**Interfaces:**
- Produces: `export async function formatCardText(text: string, campo: "pergunta" | "resposta"): Promise<AiTextResult>`
- Internamente: `runAiText(input, buildPrompt, options?: { system?: string; maxTokens?: number; overflow?: "truncate" | "reject" })` — padrão = comportamento atual (`SYSTEM_PROMPT`, 1 500, truncate). Constantes `FORMAT_SYSTEM_PROMPT`, `FORMAT_PROMPTS: Record<"pergunta"|"resposta", string>` com os textos da spec; o texto do usuário entra depois de `"\n\nTexto:\n"`. `stripOuterFence(text)`: se o texto inteiro (após trim) começa com uma linha ```` ``` ```` ou ```` ```markdown ````/```` ```md ```` e termina com ```` ``` ````, devolve o miolo.

- [ ] **Step 1: Testes que falham** (mesmo padrão de mocks do arquivo):
  - `formatCardText("texto", "pergunta")` chama `chat(FORMAT_SYSTEM_PROMPT_que_contém "sem mudar o conteúdo", prompt_que_contém "PERGUNTA de um card" e termina com "Texto:\ntexto", 4000)`; idem `"resposta"` com "RESPOSTA de um card".
  - resposta `"```markdown\n**a**\n```"` → `{ ok: true, text: "**a**" }`; `"a\n```\nx\n```\nb"` fica igual.
  - resposta com 5 001 caracteres → `{ ok: false, message: "O texto formatado passou de 5 000 caracteres; encurte o texto e tente de novo." }`.
  - `campo` inválido (`"tema"` via `as never`) → `{ ok: false }` sem chamar `chat`.
  - `generateCardQuestion` continua com `SYSTEM_PROMPT` e 1 500 (teste existente ou novo).
- [ ] **Step 2: Ver falhar** — `npx vitest run tests/unit/ai-text-actions.test.ts`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver passar.**
- [ ] **Step 5: Commit** — `feat(ia): ação formatCardText para formatar pergunta e resposta em Markdown`.

### Task 2: Modal largo e botão Formatar

**Files:**
- Modify: `src/components/ui/Modal.tsx` + `Modal.module.css` (tamanho `"xl"`, `max-width: 1000px`), `src/features/cards/components/CardFormModal.tsx` + `.module.css`
- Test: `tests/unit/card-form-modal-format.test.tsx` (novo; mocks como em `card-form-modal-ai.test.tsx`, incluindo `formatCardText`)

**Interfaces:**
- Consumes: `formatCardText` (Task 1).

Layout: `<Modal size="xl">`; Tema numa linha; `.columns` em grid `1fr 1fr` com gap, empilha abaixo de 768px; textareas `rows={14}`. Rodapé: `IA`, `Formatar` à esquerda (`.left` com gap); Cancelar/Salvar à direita.

Formatar (`handleFormat`): estado `formatting`; desabilitado se `generating || pending || formatting || (pergunta.trim()==="" && resposta.trim()==="")`; rótulo "Formatando…". Envia só os campos não vazios, em paralelo (`Promise.all`). Para cada resultado ok: aplica só se o componente está montado **e** o campo ainda tem exatamente o texto enviado (senão descarta em silêncio). Para cada falha: `onError(message)` (uma vez por campo que falhou). Exceção → `onError("Não foi possível usar a IA. Tente novamente.")`. IA e Salvar também ficam desabilitados durante `formatting`.

- [ ] **Step 1: Testes que falham:**
  - "formata os dois campos com o prompt de cada um": preenche Pergunta "p bagunçada" e Resposta "r bagunçada"; clica **Formatar**; `formatCardText` chamado com `("p bagunçada","pergunta")` e `("r bagunçada","resposta")`; campos viram os textos devolvidos.
  - "pula campo vazio": só Pergunta preenchida → 1 chamada; Resposta segue "".
  - "falha num campo mantém o texto dele e mostra o erro; o outro é aplicado".
  - "não aplica se o usuário editou o campo durante a chamada" (promessa controlada; digitar antes de resolver).
  - "desabilitado com os dois campos vazios" e "mostra 'Formatando…' e desabilita IA/Salvar enquanto roda".
  - "Pergunta e Resposta ficam lado a lado": o container comum das duas textareas tem a classe de colunas (`closest("[data-columns]")` — use um atributo `data-columns` no container para o teste).
- [ ] **Step 2: Ver falhar** — `npx vitest run tests/unit/card-form-modal-format.test.tsx`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver passar** + `tests/unit/card-form-modal-ai*.test.tsx` e testes do `Modal` continuam verdes.
- [ ] **Step 5: Commit** — `feat(cards): modal largo com pergunta e resposta lado a lado e botão Formatar`.

### Task 3: Markdown no modal de Testes

**Files:**
- Modify: `src/features/cards/components/TestModal.tsx` (+ `.module.css`)
- Test: `tests/unit/test-modal.test.tsx`

**Interfaces:**
- Consumes: `MarkdownView` de `@/features/estudo/editor/components/MarkdownView` (`texto`, `studyId`; sem `onResizeImage`).

Trocar `<p className={styles.questionText}>{…pergunta}</p>` e o da resposta por `<div className={styles.questionText}><MarkdownView texto={…} studyId={studyId} /></div>` (idem resposta). Para card antigo em texto puro, quebras de linha simples devem continuar visíveis: CSS `white-space: pre-line` **não** (quebra o Markdown); em vez disso, aceitar o comportamento do Markdown (linhas seguidas viram um parágrafo) — **Ruling a registrar se mudar**. Ajustar margens/fonte no CSS do TestModal para o `MarkdownView` caber no cartão (`:global(p:last-child){margin-bottom:0}` etc.).

- [ ] **Step 1: Testes que falham:** card com pergunta `"Qual é **o termo**?"` → `getByText("o termo").tagName === "STRONG"`; resposta `"- a\n- b"` após "Ver resposta" → duas `li`.
- [ ] **Step 2: Ver falhar** — `npx vitest run tests/unit/test-modal.test.tsx`.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver passar** + suíte inteira + `npx eslint` nos arquivos tocados + `npx tsc --noEmit` (só os erros já conhecidos de `src/lib/utils.ts` e `src/components/ui/{input,label}.tsx`).
- [ ] **Step 5: Commit** — `feat(cards): pergunta e resposta em Markdown no modal de Testes`.

### Task 4: Conferência no navegador

- [ ] No app local (porta 3006), abrir "Novo card" no editor e conferir o layout (sem salvar card no Estudo real; Cancelar no fim). Não clicar em IA/Formatar (chamada paga com a chave real). Conferir o Testes só se houver card existente, sem registrar resultado.
