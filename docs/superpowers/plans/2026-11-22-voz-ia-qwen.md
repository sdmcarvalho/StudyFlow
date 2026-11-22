# Voz por IA (Qwen3-TTS em tempo real): plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** acrescentar ao card Voz um motor "IA (nuvem)" que gera o áudio das células com o Qwen3-TTS da Alibaba por WebSocket, ao lado do Piper.

**Architecture:** um novo `SpeechEngine` (`engine/qwen.ts`) que respeita o contrato atual (WAV por célula), de modo que jobs, cache, MP3, Ler e Gravar ficam como estão. A configuração cresce na tabela `VoiceSettings`. A chave nunca entra no tipo `VoiceSettings`, que circula pelas tarefas: ela vai direto para o construtor do motor. O WebSocket é o do pacote `undici` (já é dependência), com o `Agent` da política anti-SSRF de `src/features/ai/url-policy.ts`.

**Tech Stack:** Next 16, React 19, Prisma 7 (SQLite/libsql), undici 8.11.2 (`WebSocket`, `Agent`), Vitest 5, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-22-voz-ia-qwen-design.md`

## Global Constraints

- Interface, mensagens e comentários em pt-BR.
- Nenhuma dependência nova. Se o `WebSocket` do undici não enviar `Authorization` (Tarefa 1), **pare e pergunte ao usuário** antes de instalar `ws`.
- URL padrão: `wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime`. Modelo padrão: `qwen3-tts-flash-realtime`. Voz padrão: `Cherry`. Idioma padrão: `Portuguese`.
- O motor acrescenta `?model=<modelo>` à URL. Cabeçalho `Authorization: Bearer <chave>`.
- Sessão: `mode: "commit"`, `response_format: "pcm"`, `sample_rate: 24000`, `speech_rate: speed`, `language_type`, `voice`, e `instructions` só quando `model.includes("instruct")`.
- O volume não vai à API: as amostras PCM são multiplicadas por `volume` (0,1–1,0).
- Pedaço máximo de 600 caracteres. Timeout de 60 s por pedaço. Uma nova tentativa após 2 s quando há throttling (HTTP 429, ou `error.code` que contenha `Throttl`/`RateLimit`, sem diferenciar maiúsculas).
- A chave nunca vai ao navegador (só `aiApiKeyMasked`/`aiHasKey`, com `maskKey` de `src/features/ai/schema.ts`), nem a logs, ao cache ou a mensagens de erro.
- Comando: até 500 caracteres. Texto de teste: até 300 caracteres. Modelo `^[A-Za-z0-9._-]{1,80}$`. Voz da IA `^[A-Za-z0-9_-]{1,64}$`.
- Testes só com chaves falsas (`sk-teste-invalida`) e sem rede externa.
- Commits em pt-BR (`feat(voz): …`), sem push. Não tocar em `package.json`/`package-lock.json` (alterações do usuário, fora deste trabalho).
- URL: `wss:` com a mesma política do gateway de IA. `ws:`/IP privado só com `STUDYFLOW_AI_ALLOW_PRIVATE=1`. (Decisão do plano: reaproveita a regra que já existe, no lugar de liberar o "localhost" da spec.)

## Review Focus

1. **Vazamento da chave:** a página, o JSON das tarefas e as mensagens de erro nunca contêm `aiApiKey`. (Testes nas Tarefas 2 e 5.)
2. **Célula longa sem espaço** (uma URL de 2 000 caracteres): vira pedaços de ≤600, sem laço infinito. (Tarefa 3.)
3. **Cancelar no meio** (Parar durante um `response.audio.delta`): o socket fecha, `onCell` não é mais chamado e a promessa rejeita com `VoiceCancelledError`. (Tarefa 4.)
4. **Motor IA sem chave salva** e o usuário clica em Ler: 503 com "Configure a chave da voz por IA.", sem tentar conectar. (Tarefa 5.)
5. **Servidor fecha o socket antes de `response.done`:** `VoiceError("A conexão com a voz por IA caiu.")`, sem ficar pendurado. (Tarefa 4.)

---

### Tarefa 1: Conexão segura com o gateway de voz (e a prova do cabeçalho)

**Files:**
- Create: `src/features/voz/engine/qwen-socket.ts`
- Test: `tests/unit/voz-qwen-socket.test.ts` (`// @vitest-environment node`)

**Interfaces:**
- Produces:
  - `checkVoiceGatewayUrl(url: string): string | null`: troca `wss:`→`https:` e `ws:`→`http:` e chama `checkGatewayUrlSyntax`. Outro protocolo → `"Use uma URL wss válida para a voz."`.
  - `type QwenSocket = { send(event: object): void; close(): void; onEvent: (e: Record<string, unknown>) => void; onClose: (info: { code: number; reason: string }) => void; onError: (kind: "auth" | "throttle" | "network") => void }`
  - `type QwenSocketFactory = (url: string, apiKey: string) => Promise<QwenSocket>`: resolve quando o socket abre; rejeita com `QwenConnectError(kind)` quando o handshake falha (401/403 → `"auth"`, 429 → `"throttle"`, outros → `"network"`).
  - `undiciSocketFactory: QwenSocketFactory`: `new WebSocket(url, { headers: { Authorization: \`Bearer ${apiKey}\` }, dispatcher })` do `undici`, com `dispatcher = new Agent(agentOptions())` compartilhado. Antes de conectar, chama `checkVoiceGatewayUrl`; se houver problema, rejeita com `BlockedDestinationError`. `send` faz `JSON.stringify` e acrescenta `event_id: randomUUID()`. Mensagens que não são JSON são ignoradas.
  - Para descobrir o status do handshake, o undici emite `error` sem status. Use o evento `close` (código 1006) junto com a resposta do `upgrade` quando o undici a expuser. Se não expuser, trate `"auth"` só pelo teste abaixo, ajustando a detecção ao que o undici 8.11.2 entrega (inspecione o objeto do evento `error`, que costuma trazer `cause`/`response`). Registre o achado num comentário.

- [ ] **Passo 1: teste que falha.** Use um servidor `node:http` em 127.0.0.1, porta 0, cujo `server.on("upgrade", (req, sock) => { seen = req.headers.authorization; sock.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); })`. Com `process.env.STUDYFLOW_AI_ALLOW_PRIVATE = "1"`:
  - `await expect(undiciSocketFactory(\`ws://127.0.0.1:${port}/api-ws/v1/realtime?model=m\`, "sk-teste-invalida")).rejects.toMatchObject({ kind: "auth" })`
  - `expect(seen).toBe("Bearer sk-teste-invalida")`
  - A mesma coisa com status 429 → `kind: "throttle"`.
  - Sem a variável: `checkVoiceGatewayUrl("ws://127.0.0.1:1/x")` não é `null`; `checkVoiceGatewayUrl("wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime")` é `null`; `checkVoiceGatewayUrl("https://x.com")` dá a mensagem de wss.
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-qwen-socket.test.ts` → FALHA (módulo inexistente).
- [ ] **Passo 3:** implementar `qwen-socket.ts`. **Se o `seen` vier `undefined`** (o undici não mandou o cabeçalho), pare e pergunte ao usuário se pode instalar `ws`.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** `git add src/features/voz/engine/qwen-socket.ts tests/unit/voz-qwen-socket.test.ts && git commit -m "feat(voz): conexão WebSocket segura com o gateway de voz por IA"`

---

### Tarefa 2: Configuração (banco, validação, leitura e gravação)

**Files:**
- Modify: `prisma/schema.prisma` (`model VoiceSettings`). Create: migration `prisma/migrations/<timestamp>_voice_ai_settings/`
- Modify: `src/features/voz/settings-schema.ts`, `src/features/voz/queries.ts`, `src/features/voz/actions.ts`
- Test: `tests/unit/voz-settings.test.ts` (ampliar)

**Interfaces:**
- Produces (em `settings-schema.ts`, client-safe):
  - `type VoiceEngineId = "piper" | "ia"`
  - `type VoiceSettings = { engine: VoiceEngineId; voice: string; speed: number; volume: number; aiBaseUrl: string; aiModel: string; aiLanguage: string; aiVoice: string; aiInstructions: string }` (**sem chave**)
  - `type VoiceSettingsInput = VoiceSettings & { aiApiKey: string }` (vazio = manter a salva)
  - `type VoiceSettingsPublic = VoiceSettings & { aiApiKeyMasked: string; aiHasKey: boolean }`
  - `DEFAULT_VOICE_SETTINGS` com os padrões da spec e `engine: "piper"`
  - `AI_LANGUAGES: { value: string; label: string }[]`: Portuguese/Português, English/Inglês, Spanish/Espanhol, French/Francês, German/Alemão, Italian/Italiano, Russian/Russo, Japanese/Japonês, Korean/Coreano, Chinese/Chinês, Auto/Automático
  - `AI_MODELS = ["qwen3-tts-flash-realtime", "qwen3-tts-instruct-flash-realtime"]`
  - `AI_VOICES = ["Cherry","Serena","Ethan","Chelsie","Momo","Vivian","Moon","Maia","Kai","Bella","Jennifer","Ryan","Katerina","Aiden","Mia","Andre","Emilien","Elias","Neil"]`
  - `supportsInstructions(model: string): boolean` (`model.includes("instruct")`)
  - `parseVoiceSettings(input: unknown): { ok: true; data: VoiceSettingsInput } | { ok: false; fieldErrors: VoiceFieldErrors }`, com `VoiceFieldErrors = Partial<Record<keyof VoiceSettingsInput, string>>`. Os campos `ai*` só são validados quando `engine === "ia"`; com Piper, os valores recebidos são guardados como vieram, desde que sejam texto (sem validar). `engine` ausente → `"piper"` (compatível com chamadas antigas). Valida a sintaxe da URL com `normalizeBaseUrl`-like para `wss:`/`ws:` (não usa o DNS: isso fica no servidor).
- Produces (servidor):
  - `getVoiceSettings(): Promise<VoiceSettingsPublic>`
  - `getVoiceSettingsWithKey(): Promise<{ settings: VoiceSettings; apiKey: string }>` (só servidor)
  - `saveVoiceSettings(input: unknown): Promise<{ ok: true; data: VoiceSettingsPublic } | { ok: false; fieldErrors?: VoiceFieldErrors; message?: string }>`
- Mensagens: `"Use uma URL wss válida para a voz."`, `"Informe a chave da API."` (IA sem chave digitada nem salva), `"Digite a chave de novo para usar outra URL."` (URL mudou e a chave está em branco), `"Escolha um modelo válido."`, `"Escolha uma voz válida."`, `"Escolha um idioma da lista."`, `"Use no máximo 500 caracteres."`.

- [ ] **Passo 1: testes que falham** em `voz-settings.test.ts`:
  - `parseVoiceSettings({ ...DEFAULT_VOICE_SETTINGS, engine: "ia", aiApiKey: "sk-teste-invalida" })` → ok.
  - Com IA: `aiModel: "a b"` → erro de modelo; `aiVoice: "../x"` → erro de voz; `aiLanguage: "Klingon"` → erro de idioma; `aiInstructions` com 501 caracteres → erro; `aiBaseUrl: "https://x"` → erro de URL.
  - Com `engine: "piper"`, `aiModel: "a b"` → ok.
  - Sem `engine` → `data.engine === "piper"`.
  - `saveVoiceSettings` com IA e chave `"sk-teste-invalida"`; depois `getVoiceSettings()` → `aiHasKey: true`, `aiApiKeyMasked: "sk-t…lida"` e `expect(JSON.stringify(result)).not.toContain("sk-teste-invalida")`.
  - Salvar de novo com `aiApiKey: ""` e a mesma URL mantém a chave (`getVoiceSettingsWithKey().apiKey === "sk-teste-invalida"`). Com outra URL e a chave em branco → `fieldErrors.aiApiKey` = "Digite a chave de novo para usar outra URL.".
  - IA sem chave nenhuma → `fieldErrors.aiApiKey` = "Informe a chave da API.".
  - Com IA, salvar com uma voz do Piper não instalada passa (a checagem do catálogo é só para o Piper).
  - Os testes atuais seguem passando (ajuste-os só para o formato novo do resultado).
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-settings.test.ts` → FALHA.
- [ ] **Passo 3:** acrescentar ao `model VoiceSettings` os campos da tabela da spec (`engine`, `aiBaseUrl`, `aiApiKey`, `aiModel`, `aiLanguage`, `aiVoice`, `aiInstructions`, todos `String` com `@default`) e rodar `npx prisma migrate dev --name voice_ai_settings`. Implementar o schema, as queries e as actions. `saveVoiceSettings` segue o padrão de `src/features/ai/actions.ts:23-51` para a regra da chave. `isInstalledVoice` só é chamado com `engine === "piper"`.
- [ ] **Passo 4:** `npx vitest run tests/unit/voz-settings.test.ts` → PASSA; `npx tsc --noEmit` → só os erros que vêm das Tarefas 5 e 6 (outros arquivos que usam o tipo antigo), que são corrigidos lá. Se o tsc travar o commit, ajuste o mínimo nesses arquivos (o tipo novo é um superconjunto).
- [ ] **Passo 5:** `git add prisma src/features/voz/settings-schema.ts src/features/voz/queries.ts src/features/voz/actions.ts tests/unit/voz-settings.test.ts && git commit -m "feat(voz): configuração da voz por IA no banco, com a chave protegida"`

---

### Tarefa 3: Áudio da IA (divisão do texto, WAV e volume)

**Files:**
- Create: `src/features/voz/engine/qwen-audio.ts`
- Test: `tests/unit/voz-qwen-audio.test.ts`

**Interfaces:**
- Produces:
  - `QWEN_SAMPLE_RATE = 24000`, `QWEN_CHUNK_CHARS = 600`
  - `splitForSpeech(text: string, max?: number): string[]`: corta no último fim de frase (`.`, `!`, `?`, `…`, `;`, seguido de espaço) dentro de `max`; se não houver, no último espaço; se não houver, corte seco em `max`. Tira os espaços das pontas e descarta pedaços vazios.
  - `pcmToWav(chunks: Buffer[], sampleRate: number, volume: number): Buffer`: concatena PCM s16le mono, multiplica cada amostra por `volume` (arredonda e limita a ±32767; com `volume === 1`, não percorre as amostras) e põe um cabeçalho WAV de 44 bytes que `parseWavHeader` (`src/features/voz/wav.ts`) aceita.

- [ ] **Passo 1: testes que falham:**
  - `splitForSpeech("Oi.")` → `["Oi."]`.
  - Texto de 1 300 caracteres com frases de ~100 → todos os pedaços com `length <= 600`, terminando em ponto, e `join(" ")` igual ao original com os espaços normalizados.
  - `"a".repeat(2000)` → 4 pedaços (600, 600, 600, 200).
  - Palavras de 10 letras sem pontuação, somando 1 500 caracteres → cortes em espaço, todos `<= 600`.
  - `pcmToWav([Buffer.from([0x10,0x00]), Buffer.from([0x20,0x00])], 24000, 1)` → `parseWavHeader` dá `{ sampleRate: 24000, sampleCount: 2 }`.
  - Com `volume = 0.5`, a amostra 1000 vira 500; com `-32768` e `volume = 1`, o valor fica intacto.
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-qwen-audio.test.ts` → FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** `git commit -m "feat(voz): divisão do texto e montagem do WAV da voz por IA"` (com os dois arquivos).

---

### Tarefa 4: Motor `QwenEngine` (protocolo em tempo real)

**Files:**
- Create: `src/features/voz/engine/qwen.ts`
- Test: `tests/unit/voz-qwen-engine.test.ts`

**Interfaces:**
- Consumes: `QwenSocketFactory`, `QwenConnectError`, `undiciSocketFactory` (Tarefa 1); `splitForSpeech`, `pcmToWav`, `QWEN_SAMPLE_RATE` (Tarefa 3); `VoiceSettings`, `supportsInstructions` (Tarefa 2); `SpeechEngine`, `VoiceError`, `VoiceCancelledError`, `speakableItems` (`engine/types.ts`).
- Produces: `class QwenEngine implements SpeechEngine { constructor(options: { apiKey: string; socketFactory?: QwenSocketFactory; chunkTimeoutMs?: number; retryDelayMs?: number }) }`
- Mensagens (exportadas): `MSG_QWEN_AUTH = "Chave de API recusada pela Alibaba."`, `MSG_QWEN_TIMEOUT = "A voz por IA não respondeu a tempo."`, `MSG_QWEN_DROPPED = "A conexão com a voz por IA caiu."`, `MSG_QWEN_BLOCKED = "Endereço do gateway não permitido."` e `qwenRefused(code: string) = \`A Alibaba recusou o pedido (${code}).\``. O `code` é cortado em 40 caracteres e passa só por `[A-Za-z0-9._-]`.

Fluxo de `synthesize`:
1. Conectar a `${aiBaseUrl}?model=${encodeURIComponent(aiModel)}`, usando `&` se a URL já tiver `?`.
2. Enviar `session.update` com a sessão da Global Constraints e esperar `session.updated`.
3. Para cada item de `speakableItems(items)` e cada pedaço de `splitForSpeech(text)`: `input_text_buffer.append { text }`, depois `input_text_buffer.commit`. Juntar `Buffer.from(delta, "base64")` de cada `response.audio.delta` até `response.done`.
4. No fim de cada célula: `onCell(n, pcmToWav(chunks, QWEN_SAMPLE_RATE, volume))`.
5. Encerrar com `session.finish` e `close()`.

Erros:
- `error` do servidor → `qwenRefused(code)`. Se for throttling, fechar, esperar `retryDelayMs` (padrão 2000), reconectar e refazer **a célula atual** uma vez.
- `onClose` antes de terminar → `MSG_QWEN_DROPPED`.
- Pedaço sem `response.done` em `chunkTimeoutMs` (padrão 60000) → `MSG_QWEN_TIMEOUT`.
- `abort` → `close()` e `VoiceCancelledError`.
- Em toda saída, limpar os timers e fechar o socket.

- [ ] **Passo 1: testes que falham.** Use uma fábrica falsa que grava os eventos enviados e permite emitir eventos do servidor. Ela responde como a API: `session.updated` depois de `session.update`, e `response.audio.delta` + `response.done` depois de cada `commit`.
  - Duas células ("Olá.", "Tudo bem?") → `onCell` chamado com 1 e 2, nessa ordem, e WAV de 24 000 Hz; a sessão enviada tem `mode: "commit"`, `response_format: "pcm"`, `sample_rate: 24000`, `speech_rate: 1.5` (com speed 1,5), `language_type: "Portuguese"`, `voice: "Cherry"`, e **não** tem `instructions` nem `volume`.
  - Com `aiModel: "qwen3-tts-instruct-flash-realtime"` e `aiInstructions: "fale devagar"` → `session.instructions === "fale devagar"`. E nenhum `append.text` contém "fale devagar".
  - Célula de 1 300 caracteres → 3 pares append/commit e um só `onCell`.
  - Célula `"..."` → nenhum append e nenhum `onCell`.
  - A fábrica rejeita com `kind: "auth"` → rejeita com `MSG_QWEN_AUTH`; a mensagem não contém a chave.
  - O servidor manda `error { code: "Throttling.RateQuota" }` na 1ª célula e responde normal depois → `onCell(1)` é chamado e houve 2 conexões (`retryDelayMs: 0`). Duas vezes seguidas → `qwenRefused("Throttling.RateQuota")`.
  - Abortar depois do 1º delta → rejeita com `VoiceCancelledError`, `close()` foi chamado e nenhum `onCell` vem depois.
  - `onClose({ code: 1006 })` depois do commit → `MSG_QWEN_DROPPED`.
  - Sem `response.done` com `chunkTimeoutMs: 50` → `MSG_QWEN_TIMEOUT`.
  - A URL pedida à fábrica é `wss://h/r?model=qwen3-tts-flash-realtime`, e a chave passada é `"sk-teste-invalida"`.
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-qwen-engine.test.ts` → FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** o mesmo comando → PASSA.
- [ ] **Passo 5:** `git commit -m "feat(voz): motor de voz por IA (Qwen3-TTS em tempo real)"`

---

### Tarefa 5: Escolha do motor, cache e amostra com texto

**Files:**
- Modify: `src/features/voz/engine/index.ts`, `src/features/voz/jobs.ts` (`resolveEngine`, criação da tarefa, `synthesizeSample`), `src/features/voz/cache.ts` (`cacheKey`), `src/app/api/voz/amostra/route.ts`
- Test: `tests/unit/voz-engine.test.ts`, `tests/unit/voz-cache.test.ts`, `tests/unit/voz-jobs.test.ts`, `tests/unit/voz-routes.test.ts` (ampliar)

**Interfaces:**
- Consumes: `QwenEngine` (Tarefa 4); `getVoiceSettingsWithKey`, `parseVoiceSettings`, `VoiceSettings` (Tarefa 2).
- Produces:
  - `getEngine(settings: VoiceSettings, apiKey: string): Promise<SpeechEngine | null>`: `fake` manda; `engine === "ia"` → `new QwenEngine({ apiKey })` (ou `null` se `apiKey === ""`); senão, o Piper de hoje.
  - `resolveEngine(settings, apiKey)`: a checagem de voz instalada só vale para o Piper. Com IA sem chave → `MSG_AI_KEY_MISSING = "Configure a chave da voz por IA."` (503).
  - `cacheKey(settings: VoiceSettings, text: string): string`: Piper → `JSON.stringify(["piper", voice, speed, volume, text])`; IA → `JSON.stringify(["ia", aiBaseUrl, aiModel, aiLanguage, aiVoice, supportsInstructions(aiModel) ? aiInstructions : "", speed, volume, text])`.
  - `synthesizeSample(userId: string, settings: VoiceSettings, apiKey: string, text?: string): Promise<Buffer>`. `text` vazio ou ausente → `SAMPLE_TEXT`. Mais de 300 caracteres → `SampleError(400, "Use no máximo 300 caracteres no teste.")`.
  - Rota `POST /api/voz/amostra`: o corpo é um `VoiceSettingsInput` + `text`. Com `aiApiKey` em branco, usa a chave salva só se `aiBaseUrl` for igual à salva; senão, 400 "Digite a chave de novo para usar outra URL.". Com IA e sem chave → 400 "Informe a chave da API.". `BlockedDestinationError` → 400 com a mensagem dela.
  - A criação da tarefa usa `getVoiceSettingsWithKey()`, e `job.settings` continua sem a chave.

- [ ] **Passo 1: testes que falham:**
  - `cacheKey`: muda quando muda cada campo da IA; com modelo não instruct, mudar `aiInstructions` não muda a chave; Piper e IA com o mesmo texto dão chaves diferentes.
  - `getEngine({ ...ia }, "")` → `null`; `getEngine({ ...ia }, "sk-teste-invalida")` → `instanceof QwenEngine` (sem `STUDYFLOW_VOZ_ENGINE=fake`).
  - Jobs (com fake): usuário com `engine: "ia"` e sem chave → a criação falha com 503 e "Configure a chave da voz por IA.".
  - Jobs: o JSON de status da tarefa (o que as rotas devolvem) não contém a chave salva.
  - Rota de amostra (fake): `text` de 301 caracteres → 400; `text: "Teste do usuário"` → 200 `audio/mpeg`; URL diferente da salva com a chave em branco → 400; a resposta de erro nunca contém `sk-teste-invalida`.
  - Os testes atuais de jobs, cache e rotas continuam passando.
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-engine.test.ts tests/unit/voz-cache.test.ts tests/unit/voz-jobs.test.ts tests/unit/voz-routes.test.ts` → FALHA.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** o mesmo comando → PASSA; `npx tsc --noEmit` → limpo, salvo o `VoiceSettingsForm` (Tarefa 6).
- [ ] **Passo 5:** `git commit -m "feat(voz): escolha do motor, cache por configuração e teste com texto digitado"`

---

### Tarefa 6: Card Voz na Configuração

**Files:**
- Modify: `src/features/voz/components/VoiceSettingsForm.tsx` (+ `.module.css`), `src/features/voz/use-voice-sample.ts`, `src/app/(app)/configuracao/page.tsx`
- Test: `tests/unit/voz-settings-form.test.tsx` (novo, no estilo de `tests/unit/ai-settings-form.test.tsx`), `tests/e2e/voz.spec.ts`

**Interfaces:**
- Consumes: `VoiceSettingsPublic`, `AI_LANGUAGES`, `AI_MODELS`, `AI_VOICES`, `supportsInstructions`, `saveVoiceSettings` (Tarefa 2); a rota de amostra (Tarefa 5).
- Produces: `VoiceSettingsForm({ initial: VoiceSettingsPublic; voices: VoiceInfo[] })`; `useVoiceSample().start(body: VoiceSettingsInput & { text: string })`.

Layout e rótulos (exatos): rádio "Motor" com "Piper (local)" e "IA (nuvem)". Com Piper: o select "Voz" de hoje. Com IA:
- "Gateway base URL"
- "Gateway API key" (`type="password"`, placeholder com o `aiApiKeyMasked` ou "Cole a chave", ajuda "Em branco mantém a chave salva.")
- "Modelo" (input + datalist `AI_MODELS`)
- "Idioma" (select `AI_LANGUAGES`)
- "Voz" (input + datalist `AI_VOICES`)
- "Comando" (textarea, `maxLength` 500; quando `!supportsInstructions(modelo)`, ajuda "Só funciona com modelos instruct, como qwen3-tts-instruct-flash-realtime.")

Depois: Velocidade e Volume, como hoje. Então "Teste" (textarea, `maxLength` 300, placeholder "Digite uma frase para ouvir (em branco, usa a frase de amostra)"). Botões "Ouvir teste" (antes "Ouvir amostra") e "Salvar". O aviso "A voz não está instalada neste ambiente." e o bloqueio dos campos por falta de Piper só valem com Motor = Piper. Depois de salvar, o campo da chave é limpo e o placeholder mostra a máscara nova.

- [ ] **Passo 1: testes que falham** (Testing Library, `saveVoiceSettings` e `fetch` simulados):
  - Com `initial.engine = "piper"`, não aparece o rótulo "Gateway base URL". Ao clicar em "IA (nuvem)", aparecem os seis campos.
  - Com Piper sem vozes instaladas e IA escolhida, "Salvar" fica habilitado.
  - "Ouvir teste" envia para `/api/voz/amostra` um JSON com `engine: "ia"`, `aiApiKey: ""` (campo em branco) e `text: "Olá"`.
  - O valor inicial do campo da chave é `""` mesmo com `aiHasKey: true`; o placeholder contém o `aiApiKeyMasked`.
  - A ajuda do instruct aparece com o modelo `qwen3-tts-flash-realtime` e some com `qwen3-tts-instruct-flash-realtime`.
- [ ] **Passo 2:** `npx vitest run tests/unit/voz-settings-form.test.tsx` → FALHA.
- [ ] **Passo 3:** implementar. A página passa o `getVoiceSettings()` público.
- [ ] **Passo 4:** `npx vitest run` (a suíte inteira) → PASSA; `npx tsc --noEmit` e `npm run lint` → limpos.
- [ ] **Passo 5:** e2e em `tests/e2e/voz.spec.ts`. Novo teste "Configuração: motor IA salva e a chave volta mascarada": escolher "IA (nuvem)", preencher a chave `sk-teste-invalida`, Salvar, recarregar → "IA (nuvem)" marcado, o campo da chave vazio, o placeholder com `sk-t…lida` e o HTML da página sem `sk-teste-invalida`. Voltar para "Piper (local)" e Salvar, para não afetar os outros testes. O teste atual da velocidade continua passando. Rodar `npx playwright test tests/e2e/voz.spec.ts` → PASSA. Se o `npm run build` local quebrar por causa dos arquivos não rastreados do usuário (`src/lib/utils.ts`, `src/components/ui/{input,label}.tsx`), mova-os temporariamente para o scratchpad, rode e devolva-os. Não os apague.
- [ ] **Passo 6:** `git commit -m "feat(voz): card Voz com motor IA, gateway, modelo, idioma, voz, comando e teste"`

---

### Tarefa 7: Documentação e verificação final

**Files:**
- Modify: `README.md` (seção "Voz")
- Modify: memória `C:\Users\Sandro\.claude\projects\c--Dev-StudyFlow\memory\project-estado-atual-voz-vps.md` (fora do repo)

- [ ] **Passo 1:** README, subseção "Voz por IA (Qwen3-TTS)":
  - criar a chave no Alibaba Cloud Model Studio, região Singapura (a chave é da região);
  - a URL padrão e a de Pequim;
  - os dois modelos (o instruct aceita o Comando);
  - vozes e Idioma (não existe pt-BR: use Português);
  - cobrança por caractere (ver a página de preços do Model Studio);
  - o cache de 24 h evita pagar duas vezes pelo mesmo texto;
  - na VPS o servidor precisa de saída para `dashscope-intl.aliyuncs.com:443`.
- [ ] **Passo 2:** `npx vitest run`, `npx tsc --noEmit`, `npm run lint` e `npx playwright test` → tudo verde (anote os números).
- [ ] **Passo 3:** `git add README.md && git commit -m "docs(voz): voz por IA no README"`. Atualizar a memória (sem push nem deploy).
