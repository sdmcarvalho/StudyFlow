# Narração da célula no editor: design

Data: 2026-11-23. Status: aguardando aprovação do usuário.

## Intenção

Narrar uma célula sem sair do editor: um botão na barra superior gera o áudio da célula selecionada, e a
própria célula ganha os botões para ouvir e baixar o MP3. O áudio fica guardado junto do Estudo.

## Decisões do usuário (2026-11-23)

- O botão de gerar fica na **barra de ícones superior** do editor.
- Depois que o áudio existe, a célula mostra um ícone para **ouvir** e outro para **baixar o MP3**, **antes da
  data de criação**, com os grupos separados por "|".
- O áudio fica **guardado** (opção A): continua disponível depois de recarregar a página.

## Objetivos

- Botão **Narrar** (ícone de microfone + texto) na barra, logo depois do **Resumir**, no mesmo estilo
  (`styles.save`). Age sobre a célula selecionada (a mesma regra do Resumir). Sem célula: desabilitado, com a
  dica "Selecione uma célula". Gerando: "Narrando…" e desabilitado.
- Na linha das datas da célula: `[▶] [⬇] | Criada em … Alterada em …`. O ▶ vira ⏸ enquanto toca. O ⬇ baixa
  `<descrição do Estudo> - célula <N>.mp3`.
- Áudio desatualizado: se o texto falado da célula mudou depois da narração, os dois ícones aparecem
  atenuados, com a dica "O texto mudou depois da narração. Narre de novo para atualizar.", e continuam tocando
  e baixando o áudio antigo.
- O áudio usa o motor e a configuração da **Configuração → Voz** (Piper ou IA), com o mesmo cache.

## Não objetivos

- Apagar o áudio quando a célula é excluída, ou copiá-lo quando o Estudo muda de pasta. Os arquivos órfãos
  ficam na pasta (sugestão futura: limpeza).
- Narrar várias células de uma vez pelo editor (isso já é a tela Voz).
- Tocar as células em sequência no editor.

## Antiobjetivos

- Áudio de outra pessoa ou de outro Estudo acessível pela URL (as rotas conferem o dono, como as imagens).
- O áudio de uma célula tocando para outra (o nome do arquivo vem do id da célula, validado).
- Narrar um texto diferente do que a pessoa vê porque a edição ainda não foi salva.

## Abordagens consideradas

| | Como | Por que não / por que sim |
|---|---|---|
| Reusar as tarefas da tela Voz | `POST /api/voz/jobs` com início = fim | A faixa exige ≥ 2 células e início < fim; o MP3 some em 1 h. Não serve. |
| Pedido assíncrono (202 + consulta) | O servidor gera em segundo plano, e o editor consulta | Mais peças (estado em memória, consulta); só seria necessário se o proxy cortasse o pedido. |
| **Pedido que espera o áudio (escolhida)** | `POST` responde quando o MP3 está pronto, com limite de 10 min | Mais simples. O Nginx da VPS espera até 660 s (`deploy/nginx/studyflow.conf`). |

## Design

### Onde o áudio fica

- `<pasta do Estudo>/audios/<id-da-célula>.mp3` e, ao lado, `<id-da-célula>.json` com
  `{ "hash": "<hash do texto falado>", "geradoEm": "<ISO>" }`.
- Mesmas regras de pasta das imagens (`src/features/estudo/folders.ts`, rota
  `src/app/(app)/estudo/[id]/imagens/route.ts`): sem pasta válida → "Defina uma pasta válida para guardar
  áudios" e o botão Narrar desabilitado com essa dica.
- O id da célula só entra no caminho se casar com `^[A-Za-z0-9_-]{1,64}$` **e** existir no conteúdo salvo do
  Estudo.
- A gravação usa arquivo temporário + rename (quem lê nunca vê um MP3 pela metade). Narrar de novo substitui.

### Texto e desatualização

- O texto falado é `toSpeakable(cell.texto)` (`src/features/voz/speakable.ts`, já client-safe).
- O hash é uma função pura client-safe nova (FNV-1a 64 bits em hexadecimal, sobre o texto falado). O
  servidor grava o hash; o editor recalcula sobre o texto atual e compara. Diferente → desatualizado.
- Célula sem texto falável (só imagem, só código): Narrar desabilitado com a dica "Esta célula não tem texto
  para narrar".

### Rotas (mesmo preâmbulo das rotas atuais: sessão, Host local + Origin do app, JSON)

- `GET /estudo/[id]/audios` → `{ audios: [{ cellId, hash, geradoEm }] }`, lido dos `.json` da pasta. Sem
  pasta ou sem `audios/`: lista vazia.
- `POST /estudo/[id]/audios/[cellId]` → narra a célula **salva** e responde `{ cellId, hash, geradoEm }`.
  Erros em pt-BR: 404 (Estudo ou célula não encontrados), 400 (sem pasta, sem texto falável, célula acima do
  limite por célula da Voz), 503 (voz não instalada, IA sem chave), 409 (essa célula já está sendo narrada),
  e a mensagem do motor (`VoiceError`) com 500.
- `GET /estudo/[id]/audios/[cellId]` → `audio/mpeg`, `Cache-Control: no-store`. Com `?baixar=1`:
  `Content-Disposition: attachment; filename*=UTF-8''<descrição> - célula <N>.mp3` (N = posição atual).

### Servidor

- Uma função nova em `src/features/voz/jobs.ts`, `synthesizeCellMp3(userId, settings, apiKey, text)`. Ela entra
  na **mesma fila** das tarefas e amostras (um motor por vez), com o limite de 10 min, e reaproveita
  `cacheKey`/`cacheGet`/`cachePut` e `encodeMp3`. A mesma célula não pode ser narrada duas vezes ao mesmo tempo.
- A rota resolve a configuração e a chave com `getVoiceSettingsWithKey()` (a chave nunca volta ao navegador).

### Editor

- Ao clicar em **Narrar**, o editor primeiro chama `saveNow()`. Se o salvamento falhar, mostra o toast e não
  narra. Depois faz o `POST`, atualiza o mapa `audios` (estado do `EditorView`, carregado do `GET` ao abrir) e
  mostra o toast "Narração pronta.".
- `Cell` recebe `audio?: { hash; geradoEm }`, `audioStale: boolean`, `audioUrl` e o nome do download. O ▶ usa
  um `<audio>` só dessa célula (tocar outra célula pausa a anterior). A URL leva `?v=<geradoEm>` para não tocar
  o arquivo antigo do cache do navegador.
- Os ícones ▶ e ⬇ aparecem em todos os modos (edição, dividido, visualização). O separador "|" é o mesmo
  traço da barra (`styles.separator`), adaptado à linha das datas.
- Ícones novos em `toolbar-icons.tsx`: microfone (Narrar), play/pause (Ouvir) e download (Baixar), no
  traço dos ícones atuais. O `MicIcon` de `components/ui/icons` já existe e é usado se tiver o mesmo estilo.

### Testes (sem rede, sem motor real)

- Hash: o mesmo texto dá o mesmo hash; textos diferentes dão hashes diferentes; Markdown que fala igual
  (só formatação) dá o mesmo hash.
- Rotas (motor falso): dono errado → 404; id de célula inválido ou fora do conteúdo → 404; sem pasta → 400;
  narra, grava o `.mp3` e o `.json`, lista e serve; `?baixar=1` traz o nome; narrar de novo substitui; 409 em
  duas narrações simultâneas da mesma célula.
- Editor: Narrar desabilitado sem célula, sem pasta e sem texto falável; clicar salva antes e depois pede;
  os ícones ▶/⬇ aparecem depois; texto alterado deixa os ícones atenuados com a dica; o "|" aparece entre os
  ícones e as datas.
- e2e: num Estudo com pasta, narrar uma célula com o motor falso, recarregar e ver ▶ e ⬇.

### Documentação

- README, seção "Voz": a narração por célula no editor e a pasta `audios/`.

## O que fica para quem implementar

- Nomes internos, o desenho exato dos ícones, os textos de ajuda menores e a organização dos arquivos novos
  (por exemplo `src/features/estudo/editor/narration.ts`).
