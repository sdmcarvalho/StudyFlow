# Backup da pasta do Estudo em zip — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Botão Backup no modal "Editar registro" que baixa um zip da pasta do Estudo, com caminhos a partir da pasta base.

**Architecture:** Um módulo só de servidor (`backup-zip.ts`) lista os arquivos da pasta e monta o zip (STORE, `zlib.crc32`) como `ReadableStream`, um arquivo por vez. A rota `GET /estudo/[id]/backup` confere dono e pasta e devolve o stream. O modal chama a rota com `fetch`, baixa o blob e mostra os erros.

**Tech Stack:** Next 16 (route handler), Node `zlib`/`fs`, React 19, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-23-backup-zip-design.md`

## Global Constraints

- Nenhuma dependência nova. Textos em pt-BR.
- Zip: método 0 (STORE), flag 0x0800 (UTF-8), versão 20, separador `/`, sem ZIP64.
- Limites: total ≤ 0xFFFFFFFF bytes (dados + cabeçalhos) e ≤ 65 535 entradas, conferidos antes de enviar.
- Excluídos: links simbólicos, não-arquivos, nomes terminados em `.tmp`.
- Mensagens: `MSG_BACKUP_FOLDER = "Defina uma pasta válida para fazer o backup"` (400); `MSG_BACKUP_FOREIGN = "A pasta deste Estudo é de outro sistema operacional; faça o backup pelo servidor onde ela está."` (400); `MSG_BACKUP_EMPTY = "A pasta deste Estudo ainda não tem arquivos."` (404); `MSG_BACKUP_TOO_BIG = "A pasta passa de 4 GB ou de 65 535 arquivos; o backup em zip não cabe."` (413); `MSG_STUDY_NOT_FOUND` = "Registro não encontrado." (404).
- Nome do arquivo: `<último segmento> - backup AAAA-MM-DD.zip` (`todayIso()`), em `Content-Disposition: attachment; filename*=UTF-8''<encodeURIComponent>`.

## Review Focus

- Nomes com acento e espaço (`Cálculo I/imagens/foto 1.png`): o zip abre no Explorer do Windows com o nome certo. Teste: o nome no diretório central é o UTF-8 exato e a flag 0x0800 está ligada.
- Pasta fora da pasta base (Estudo antigo em `D:\Outros\Física`): a raiz do zip é `Física/`. Teste em `zipRootName`.
- Arquivo que some entre a listagem e o envio: o stream termina com erro em vez de gerar um zip inválido silenciosamente. Teste: apagar o arquivo depois de `collectBackupEntries` faz a leitura do stream rejeitar.
- Outro usuário pede o backup pelo id: 404, sem vazar a pasta. Teste na rota.
- Clicar Backup duas vezes seguidas: um só download. Teste no modal (botão desativado com "Preparando…").

---

### Task 1: Montagem do zip

**Files:**
- Create: `src/features/estudo/backup-zip.ts`
- Test: `tests/unit/backup-zip.test.ts` (com um leitor de zip mínimo no próprio teste: acha o EOCD, percorre o diretório central, lê cada cabeçalho local e confere o CRC com `zlib.crc32`)

**Interfaces:**
- Produces:
  - `type BackupEntry = { name: string; file: string; size: number; mtime: Date }` (`name` = caminho dentro do zip, com `/`)
  - `zipRootName(folder: string, base: string): string` — caminho de `folder` relativo a `base` com `/` (ex.: `Sandro/AprendizaMaquina`) se `isInsideFolder(base, folder)` e diferente de `base`; senão o último segmento.
  - `collectBackupEntries(folder: string, root: string): Promise<BackupEntry[]>` — recursivo, ordem alfabética, aplica as exclusões; pasta inexistente → `[]`.
  - `zipFitsLimits(entries: BackupEntry[]): boolean`
  - `createZipStream(entries: BackupEntry[]): ReadableStream<Uint8Array>` — por arquivo: lê o arquivo inteiro, cabeçalho local + dados; no fim, diretório central + EOCD. Data/hora em formato DOS a partir de `mtime`. Falha de leitura → `controller.error`.

- [ ] **Step 1: testes** — `zipRootName("C:\\StudyFlow\\Sandro\\Aprend", "C:\\StudyFlow") === "Sandro/Aprend"`, `zipRootName("/var/lib/studyflow/Ana/Calc", "/var/lib/studyflow") === "Ana/Calc"`, fora da base → `"Física"`; `collectBackupEntries` numa pasta temporária com `imagens/a.png`, `audios/c1.mp3`, `audios/c1.json`, `x.tmp`, `Cálculo/foto 1.png` devolve os 4 nomes sob `root/`, sem o `.tmp`, ordenados; pasta inexistente → `[]`; `zipFitsLimits` falso com 65 536 entradas e com soma > 0xFFFFFFFF; o zip gerado tem as entradas na ordem, bytes e CRC iguais aos arquivos, flag 0x0800 e nome UTF-8; arquivo apagado após a coleta → `reader.read()` rejeita.
- [ ] **Step 2:** `npx vitest run tests/unit/backup-zip.test.ts` → FAIL (módulo inexistente).
- [ ] **Step 3:** implementar `backup-zip.ts` (só servidor; `fs.readdir` com `withFileTypes`, `lstat` para pular links).
- [ ] **Step 4:** mesmo comando → PASS.
- [ ] **Step 5:** `git commit -m "feat(estudo): montagem do zip da pasta do Estudo"`

### Task 2: Rota do backup

**Files:**
- Create: `src/app/(app)/estudo/[id]/backup/route.ts`
- Test: `tests/unit/backup-route.test.ts` (padrão de `tests/unit/narration-routes.test.ts`: usuário de teste, `signInAs`, pasta temporária; `STUDYFLOW_BASE_DIR` apontando para a raiz temporária)

**Interfaces:**
- Consumes: Task 1; `getStudyFolder(id)` de `@/features/estudo/queries`; `baseFolder()`; `normalizeFolderPath`, `isForeignPath`, `authErrorResponse`, `todayIso`.
- Produces: `GET(request, { params: Promise<{ id: string }> })` → 200 `application/zip`, `Cache-Control: no-store`, `Content-Disposition` conforme Global Constraints; erros JSON `{ message }`. Exporta as constantes `MSG_BACKUP_*`.

- [ ] **Step 1: testes** — dono recebe 200, `Content-Disposition` com `filename*=UTF-8''Aprend%20-%20backup%20<hoje>.zip` e zip cujas entradas começam com `<usuário>/Aprend/`; outro usuário → 404 "Registro não encontrado."; sem sessão → resposta de `authErrorResponse` (401); pasta inválida → 400 `MSG_BACKUP_FOLDER`; pasta de outro sistema (`/var/...` no Windows ou `C:\...` no Linux, escolhido por `process.platform`) → 400 `MSG_BACKUP_FOREIGN`; pasta vazia ou inexistente → 404 `MSG_BACKUP_EMPTY`; limites estourados (mock de `zipFitsLimits` → false) → 413 `MSG_BACKUP_TOO_BIG`.
- [ ] **Step 2:** `npx vitest run tests/unit/backup-route.test.ts` → FAIL.
- [ ] **Step 3:** implementar a rota.
- [ ] **Step 4:** mesmo comando → PASS.
- [ ] **Step 5:** `git commit -m "feat(estudo): rota GET /estudo/[id]/backup"`

### Task 3: Botão Backup no modal

**Files:**
- Create: `src/features/estudo/backup-client.ts`
- Modify: `src/features/estudo/components/StudyFormModal.tsx` (rodapé `styles.actions`), `src/features/estudo/components/StudyFormModal.module.css`
- Modify: `README.md` (seção curta "Backup da pasta do Estudo": como extrair em `C:\StudyFlow`)
- Test: `tests/unit/backup-client.test.ts`, `tests/unit/study-form-modal.test.tsx`

**Interfaces:**
- Consumes: Task 2 (URL `/estudo/<id>/backup`, erros `{ message }`).
- Produces: `downloadBackup(studyId: string): Promise<{ ok: true } | { ok: false; message: string }>` — `fetch` com `cache: "no-store"`; ok → blob, nome tirado de `filename*=UTF-8''…` (padrão `backup.zip`), `URL.createObjectURL`, `<a download>` clicado e `revokeObjectURL`; erro → `message` do corpo ou "Não foi possível fazer o backup."; falha de rede → "Não foi possível falar com o servidor. Tente de novo."

- [ ] **Step 1: testes** — `downloadBackup` com `fetch` simulado: sucesso dispara o clique com `download` = nome decodificado (`Física - backup 2026-11-23.zip`); 404 devolve a mensagem do servidor; rede caída devolve a mensagem de rede. Modal: "Editar registro" mostra o botão "Backup", "Novo registro" não mostra; clique chama `downloadBackup(record.id)`, o botão fica "Preparando…" e desativado até terminar (dois cliques = uma chamada); erro aparece em `role="alert"` dentro do modal.
- [ ] **Step 2:** `npx vitest run tests/unit/backup-client.test.ts tests/unit/study-form-modal.test.tsx` → FAIL.
- [ ] **Step 3:** implementar o cliente e o botão (`variant="secondary"`, alinhado à esquerda com `margin-right: auto`).
- [ ] **Step 4:** mesmo comando → PASS; depois `npx vitest run`, `npx tsc --noEmit`, `npx eslint` nos arquivos alterados → limpos.
- [ ] **Step 5:** `git commit -m "feat(estudo): botão Backup no modal Editar registro"`
