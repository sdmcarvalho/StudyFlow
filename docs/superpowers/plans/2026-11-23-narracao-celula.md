# Narração da célula no editor: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** botão Narrar na barra do editor que gera o MP3 da célula selecionada e o guarda em `<pasta>/audios/`, com ▶ e ⬇ na linha das datas da célula.

**Architecture:**
- Um hash client-safe do texto falado diz se o áudio está desatualizado.
- Um módulo de servidor guarda e lê `audios/<cellId>.mp3` + `.json`.
- `synthesizeCellMp3` usa a fila e o cache da Voz.
- Rotas novas em `/estudo/[id]/audios`, no mesmo padrão da rota de imagens.
- O `EditorView` carrega a lista, narra (salva antes) e passa o áudio de cada célula ao `Cell`.

**Tech Stack:** Next 16, React 19, Vitest 5 + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-23-narracao-celula-design.md`

## Global Constraints

- Interface, mensagens e comentários em pt-BR. Commits `feat(editor): …` / `feat(voz): …`, sem push.
- Nenhuma dependência nova. Não tocar em `package.json`/`package-lock.json`.
- Arquivos em LF. Ao editar com scripts Python, use `open(..., newline="")`. Rode o Vitest com caminho `C:/…` (no bash, `cd "C:/Dev/StudyFlow"`).
- Id de célula aceito no caminho: `^[A-Za-z0-9_-]{1,64}$`, e ele precisa existir no conteúdo **salvo**.
- Limite do pedido de narração: 10 min (`NARRATION_TIMEOUT_MS = 10 * 60 * 1000`).
- Mensagens fixas:
  - sem pasta: "Defina uma pasta válida para guardar áudios";
  - sem texto: "Esta célula não tem texto para narrar";
  - sem seleção: "Selecione uma célula";
  - célula narrando: "Essa célula já está sendo narrada.";
  - sucesso: "Narração pronta.";
  - desatualizado: "O texto mudou depois da narração. Narre de novo para atualizar.";
  - não encontrado: "Registro não encontrado." / "Célula não encontrada.".
- Nome do download: `<descrição> - célula <N>.mp3` (N = posição atual, começando em 1).
- Motores reais nunca são chamados nos testes: use `STUDYFLOW_VOZ_ENGINE=fake`.

## Review Focus

1. **Id de célula que tenta sair da pasta** (`..%2F..%2Fx`, `a/b`, ou um id que não está no conteúdo): sempre 404, nada é lido ou gravado fora de `audios/`. Testado na Tarefa 3.
2. **Texto editado e ainda não salvo:** o Narrar salva antes; se o salvamento falhar, não narra. Testado na Tarefa 5.
3. **Narrar a mesma célula duas vezes ao mesmo tempo** (duplo clique, duas abas): o segundo pedido recebe 409 e o arquivo não fica corrompido (temporário + rename). Testado na Tarefa 2.
4. **Áudio regravado tocando a versão velha do cache do navegador:** a URL leva `?v=<geradoEm>`. Testado na Tarefa 4.
5. **Estudo de outro usuário:** `GET` e `POST` dão 404. Testado na Tarefa 3.

---

### Task 1: Hash do texto falado

**Files:**
- Create: `src/features/voz/narration-hash.ts`
- Test: `tests/unit/voz-narration-hash.test.ts`

**Interfaces:**
- Produces: `speechHash(markdown: string): string`. É FNV-1a de 64 bits (BigInt) sobre `toSpeakable(markdown)` em UTF-8 e devolve 16 dígitos hexadecimais minúsculos. Client-safe: não importa nada do Node.

- [ ] **Passo 1: testes que falham:**
  - `speechHash("Olá mundo")` casa com `/^[0-9a-f]{16}$/` e é estável;
  - `"Olá mundo"` e `"Olá mundo!"` dão hashes diferentes;
  - `"**Olá** mundo"` e `"Olá mundo"` dão o mesmo hash (a formatação não muda a fala);
  - `speechHash("")` tem 16 dígitos;
  - `"ação"` e `"acao"` dão hashes diferentes.
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-narration-hash.test.ts` → FALHA.
- [ ] **Passo 3:** implementar. Use `TextEncoder` para os bytes, offset `0xcbf29ce484222325n`, primo `0x100000001b3n` e máscara de 64 bits.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** commit `feat(voz): hash do texto falado para a narração da célula`.

---

### Task 2: Guardar o áudio e narrar uma célula (servidor)

**Files:**
- Create: `src/features/voz/cell-audio.ts`
- Modify: `src/features/voz/jobs.ts` (nova função `synthesizeCellMp3`; o reset dos testes limpa o conjunto novo)
- Test: `tests/unit/voz-cell-audio.test.ts`, `tests/unit/voz-jobs.test.ts` (ampliar)

**Interfaces:**
- Consumes: `joinFolder` (`@/features/estudo/folder-path`), `ensureFolder` (`@/features/estudo/folders`), e `cacheKey`, `cacheGet`, `cachePut`, `encodeMp3`, a fila (`enqueue`/`dequeue`) e `raceAbort`, já em `jobs.ts`.
- Produces, em `cell-audio.ts`:
  - `CELL_ID = /^[A-Za-z0-9_-]{1,64}$/`
  - `type CellAudioMeta = { cellId: string; hash: string; geradoEm: string }`
  - `audiosDir(folder: string): string`, que devolve `joinFolder(folder, "audios")`
  - `writeCellAudio(folder: string, cellId: string, mp3: Buffer, hash: string, now?: Date): Promise<CellAudioMeta>`: grava `<cellId>.mp3` e `<cellId>.json` (`{hash, geradoEm}`), cada um por temporário + rename. Lança `Error` para id inválido ou pasta que não pode ser criada.
  - `listCellAudios(folder: string): Promise<CellAudioMeta[]>`: lê os `.json` válidos que têm o `.mp3` ao lado. Pasta ausente → `[]`. JSON quebrado é ignorado.
  - `readCellAudio(folder: string, cellId: string): Promise<Buffer | null>`
- Produces, em `jobs.ts`:
  - `NARRATION_TIMEOUT_MS`
  - `synthesizeCellMp3(userId: string, key: string, settings: VoiceSettings, apiKey: string, text: string): Promise<Buffer>`. `key` = `${studyId}:${cellId}` e é o que trava as narrações simultâneas.
  - Comportamento: valida o texto (vazio → `SampleError(400, "Esta célula não tem texto para narrar")`; acima de `maxCellChars()` → 400 com a mesma mensagem por célula da Voz), resolve o motor (`resolveEngine` → 503), usa o cache (`cacheKey(settings, text)`), entra na fila e devolve o MP3. A mesma `key` em andamento → `SampleError(409, "Essa célula já está sendo narrada.")`. Prazo `NARRATION_TIMEOUT_MS` → 504 `MSG_TOO_SLOW`. Siga a estrutura de `synthesizeSample`, sem o limite de 300 caracteres.

- [ ] **Passo 1: testes que falham:**
  - `cell-audio`, numa pasta temporária:
    - grava e lista `[{cellId:"c1", hash:"h", geradoEm:"2026-11-23T10:00:00.000Z"}]` (com `now` fixo);
    - `readCellAudio` devolve os bytes;
    - gravar de novo substitui;
    - id `"../x"` lança erro e não cria nada fora de `audios/`;
    - um `.json` sem o `.mp3` não aparece na lista;
    - pasta inexistente lista `[]`.
  - `jobs` (motor falso / `getEngine` simulado como nos testes existentes):
    - devolve um MP3 não vazio;
    - a segunda chamada com o mesmo texto vem do cache (o motor é chamado 1 vez);
    - texto `""` → 400;
    - duas chamadas simultâneas com a mesma `key` → a segunda rejeita com 409;
    - motor IA sem chave → 503 "Configure a chave da voz por IA.".
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-cell-audio.test.ts tests/unit/voz-jobs.test.ts` → FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** commit `feat(voz): guardar e gerar o áudio de uma célula`.

---

### Task 3: Rotas `/estudo/[id]/audios`

**Files:**
- Create: `src/app/(app)/estudo/[id]/audios/route.ts` (GET da lista) e `src/app/(app)/estudo/[id]/audios/[cellId]/route.ts` (POST para narrar, GET para o MP3)
- Test: `tests/unit/narration-routes.test.ts` (modelo: `tests/unit/image-routes.test.ts` e `tests/unit/voz-routes.test.ts`)

**Interfaces:**
- Consumes: `getStudyDocument(id)` (`@/features/estudo/queries`), que devolve `{id, descricao, pasta, cells}` ou `null` para o dono errado; `normalizeFolderPath`, `isForeignPath`; `toSpeakable`; `speechHash` (Tarefa 1); `cell-audio` e `synthesizeCellMp3` (Tarefa 2); `getVoiceSettingsWithKey`; `rejectUnsafePost` (`@/features/ai/route-guard`) no POST; `authErrorResponse`.
- Produces:
  - `GET /estudo/[id]/audios` → 200 `{ audios: CellAudioMeta[] }`. Estudo inexistente ou de outro dono → 404. Sem pasta válida → `{audios: []}`.
  - `POST /estudo/[id]/audios/[cellId]` → 200 `CellAudioMeta`. Erros `{message}`: 404 Registro / Célula, 400 pasta / sem texto, e o status de `SampleError`; `VoiceError` → 500 com a mensagem.
  - `GET /estudo/[id]/audios/[cellId]` → `audio/mpeg`, `Cache-Control: no-store`. Com `?baixar=1`: `Content-Disposition: attachment; filename="celula-<N>.mp3"; filename*=UTF-8''<encodeURIComponent("<descrição> - célula <N>.mp3")>`. Sem arquivo → 404.

- [ ] **Passo 1: testes que falham** (motor falso, pasta temporária no Estudo, sessão como em `voz-routes.test.ts`):
  - POST da célula 2 → 200 com `hash === speechHash(texto)`; aparecem `audios/c2.mp3` e `c2.json`;
  - GET da lista traz a célula;
  - GET do MP3 → `audio/mpeg` com bytes;
  - `?baixar=1` → `content-disposition` contém `filename*=UTF-8''Estudo%20de%20voz%20-%20c%C3%A9lula%202.mp3`;
  - cellId `"..%2F..%2Fx"`, `"a.b"` ou um id fora do conteúdo → 404 no POST e no GET, sem arquivo criado;
  - outro usuário → 404 nos três;
  - Estudo sem pasta → POST 400 "Defina uma pasta válida para guardar áudios", e a lista vem vazia;
  - célula só com imagem → 400 "Esta célula não tem texto para narrar";
  - POST com Origin de outro site → recusado (o mesmo status que `rejectUnsafePost` dá hoje).
- [ ] **Passo 2:** `npx vitest run tests/unit/narration-routes.test.ts` → FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** commit `feat(editor): rotas para narrar, listar e servir o áudio da célula`.

---

### Task 4: Ícones, botão Narrar na barra e ▶/⬇ na célula

**Files:**
- Modify: `src/features/estudo/editor/components/toolbar-icons.tsx` (`PlayIcon`, `PauseIcon`, `DownloadIcon`), `Toolbar.tsx`, `Cell.tsx`, `Cell.module.css`, `CellList.tsx` (repassa as props)
- Test: `tests/unit/toolbar.test.tsx`, `tests/unit/cell.test.tsx` (ampliar)

**Interfaces:**
- Toolbar ganha as props:
  - `onNarrate?: () => void`
  - `canNarrate?: boolean`
  - `narrating?: boolean`
  - `narrateHint?: string` (o `title` quando está desabilitado)
- O botão fica depois do Resumir: `className={styles.save}`, `aria-label="Narrar"`, `<MicIcon />` de `@/components/ui/icons` + `<span>Narrar</span>`. O `title` é "Narrando…" enquanto gera, "Narrar a célula atual" quando está habilitado, ou `narrateHint`.
- Cell ganha as props:
  - `audio?: { url: string; downloadUrl: string; fileName: string; stale: boolean }`
- Com `audio`, a linha das datas começa com:
  - `<button aria-label="Ouvir narração">` (▶) ou `"Pausar narração"` (⏸) enquanto toca;
  - um link `<a aria-label="Baixar MP3" href={downloadUrl} download={fileName}>`;
  - `<span className={styles.audioSeparator} aria-hidden="true">|</span>`;
  - em seguida, as datas.
- Com `stale`, os dois ganham `data-stale` e o `title` "O texto mudou depois da narração. Narre de novo para atualizar.".
- O `<audio>` é criado sob demanda com `src={url}`. Ele pausa ao desmontar ou quando outra célula começa a tocar (um evento `document` `"studyflow:narration-play"` com o id da célula, disparado ao tocar).
- A linha das datas passa a aparecer também quando há `audio` sem datas.

- [ ] **Passo 1: testes que falham:**
  - Toolbar:
    - sem `onNarrate`, o botão não aparece;
    - com `canNarrate=false` e `narrateHint="Selecione uma célula"`, fica desabilitado com esse `title`;
    - um clique chama `onNarrate`;
    - com `narrating`, mostra o `title` "Narrando…".
  - Cell:
    - sem `audio`, não há "Ouvir narração";
    - com `audio`, há o botão, o link com `href` e `download`, e o "|" antes de "Criada em" (confira a ordem com `compareDocumentPosition`);
    - clicar em ▶ chama `play` num `Audio` falso (`vi.stubGlobal("Audio", …)`, como em `voice-sample.test.tsx`) e troca o rótulo para "Pausar narração";
    - com `stale`, o `title` é o da desatualização;
    - `url` com `?v=` é usada como está.
- [ ] **Passo 2:** `npx vitest run tests/unit/toolbar.test.tsx tests/unit/cell.test.tsx` → FALHA.
- [ ] **Passo 3:** implementar. O CSS:
  - `.audioSeparator` com `color: var(--color-border-strong)`;
  - os botões com 24 px de altura, no traço dos controles;
  - `[data-stale]` com `opacity: .5`;
  - a linha das datas com `align-items: center`.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** commit `feat(editor): botão Narrar na barra e ouvir/baixar na célula`.

---

### Task 5: Ligação no EditorView

**Files:**
- Create: `src/features/estudo/editor/narration.ts` (cliente: `fetchCellAudios(studyId)`, `narrateCell(studyId, cellId)`, `cellAudioUrls(studyId, cellId, geradoEm)`)
- Modify: `src/features/estudo/editor/components/EditorView.tsx`
- Test: `tests/unit/editor-view.test.tsx` (ampliar)

**Interfaces:**
- `fetchCellAudios(studyId): Promise<CellAudioMeta[]>`: falha → `[]`.
- `narrateCell(studyId, cellId): Promise<{ ok: true; meta: CellAudioMeta } | { ok: false; message: string }>`: rede → "Não foi possível falar com o servidor. Tente de novo.".
- `cellAudioUrls(...)` devolve:
  - `url = /estudo/<id>/audios/<cellId>?v=<encodeURIComponent(geradoEm)>`;
  - `downloadUrl = …?baixar=1&v=…`.
- No EditorView:
  - estado `audios: Record<cellId, CellAudioMeta>`, carregado num `useEffect` ao montar;
  - a célula atual é `currentId`, a mesma do Resumir;
  - `narrateHint` vale, nesta ordem:
    - "Selecione uma célula" quando `currentId === null`;
    - "Defina uma pasta válida para guardar áudios" quando `!imagesEnabled`;
    - "Esta célula não tem texto para narrar" quando `toSpeakable(texto) === ""`;
  - `handleNarrate`:
    - `narratingRef` impede o clique duplo;
    - chama `saveNow()`; um resultado diferente de `"saved"` mostra o toast do Salvar e sai;
    - chama `narrateCell`;
    - sucesso: atualiza `audios` e mostra o toast "Narração pronta.";
    - erro: mostra o toast com `message`;
  - para cada célula com áudio, `CellList` recebe:
    - `audio={{ ...urls, fileName: \`${descricao} - célula ${posição}.mp3\`, stale: speechHash(cell.texto) !== meta.hash }}`.

- [ ] **Passo 1: testes que falham** (`fetch` simulado, `saveNow` pelo fluxo real do editor como nos testes existentes):
  - ao montar, faz `GET /estudo/s1/audios` e mostra ▶ na célula listada;
  - Narrar sem célula selecionada → desabilitado com "Selecione uma célula";
  - com a célula em edição, Narrar faz o salvamento (`PUT`/action existente) **antes** do `POST /estudo/s1/audios/c1` (confira a ordem das chamadas) e depois mostra "Narração pronta." e o ▶;
  - salvamento que falha → nenhum `POST`;
  - erro do POST `{message: "Configure a chave da voz por IA."}` vira toast;
  - editar o texto depois → o ▶ ganha o `title` de desatualizado.
- [ ] **Passo 2:** `npx vitest run tests/unit/editor-view.test.tsx` → FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npx vitest run` (a suíte toda), `npx tsc --noEmit` e `npm run lint` → limpos. O `tsc` pode acusar só os 3 arquivos não rastreados do usuário.
- [ ] **Passo 5:** commit `feat(editor): narrar a célula selecionada e mostrar o áudio guardado`.

---

### Task 6: e2e, README e verificação final

**Files:**
- Modify: `tests/e2e/editor.spec.ts` (ou um `narracao.spec.ts` novo), `README.md`

- [ ] **Passo 1:** e2e com o motor falso:
  1. num Estudo com pasta (os helpers `insertStudy` criam a pasta na base e2e), clique numa célula e em **Narrar**;
  2. veja o toast "Narração pronta." e o botão "Ouvir narração";
  3. recarregue a página e veja o "Ouvir narração" e o "Baixar MP3" de novo;
  4. confira o `href` do download com `?baixar=1`.
  Rode `npx playwright test <arquivo>` → PASSA. Se o build parar com `SecurityFatalError` do Next, repita uma vez.
- [ ] **Passo 2:** README, seção "Voz", subseção "Narração da célula no editor":
  - o botão Narrar;
  - a pasta `audios/`;
  - os ícones ▶/⬇;
  - o que significa "desatualizado";
  - excluir a célula não apaga o áudio.
- [ ] **Passo 3:** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` e `npx playwright test` → tudo verde.
- [ ] **Passo 4:** commit `docs(editor): narração da célula no README` (e o e2e).
