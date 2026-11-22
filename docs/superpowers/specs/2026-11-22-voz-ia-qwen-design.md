# Voz por IA (Qwen3-TTS em tempo real) — design

Data: 2026-11-22. Status: aguardando aprovação do usuário.

## Intenção

Gerar os áudios das células (Ler e Gravar MP3 em `/estudo/[id]/voz`) com um modelo de voz na nuvem, o
Qwen3-TTS da Alibaba Cloud Model Studio, em português do Brasil, com voz mais natural que a do Piper. O Piper
continua como opção (gratuito, offline).

## Decisões do usuário

- A IA é uma **opção ao lado do Piper**, não substitui (2026-11-22).
- Chamada pela **API em tempo real (WebSocket)**, modelo `qwen3-tts-flash-realtime` (opção B, 2026-11-22).
- Campos pedidos no card Voz: Gateway base URL, Gateway API key, Modelo, Dialeto, Voz, Comando junto com o
  texto, Teste (campo para digitar algo).

## Objetivos

- Card **Voz** da Configuração com um seletor **Motor: Piper (local) / IA (nuvem)**.
- Com IA: os mesmos Ler, Gravar, cache e MP3 de hoje, sem mudar a página da Voz.
- Campo de teste: digitar uma frase e ouvir com os valores do formulário (ainda não salvos).

## Não objetivos

- Outros provedores de TTS (OpenAI, ElevenLabs). O motor é escrito para o protocolo do Qwen.
- API HTTP não-tempo-real (`qwen3-tts-flash`). Não implementada.
- Clonagem ou desenho de voz, dicionário de pronúncia, estimativa de custo antes de Gravar. Ficam como
  sugestões futuras.

## Antiobjetivos

- A chave aparecer no navegador, em log, no cache ou em mensagem de erro.
- O texto do "Comando" ser lido em voz alta.
- Trocar de voz ou de modelo e continuar ouvindo um MP3 antigo do cache.
- Testes fazendo chamadas reais (pagas) à Alibaba.

## O que a API exige (docs lidas em 2026-11-22)

- WebSocket: `wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime?model=<modelo>` (Singapura; Pequim é
  `wss://dashscope.aliyuncs.com/...`). Cabeçalho `Authorization: Bearer <chave>`. A chave é da região.
- Eventos do cliente: `session.update` (sessão), `input_text_buffer.append` (`text`),
  `input_text_buffer.commit`, `session.finish`. Cada evento com `event_id` próprio.
- Sessão: `voice` (obrigatório), `mode` (`server_commit` | `commit`), `language_type` (`Portuguese`, `English`,
  `Spanish`, … `Auto`), `response_format` (`pcm` | `wav` | `mp3` | `opus`), `sample_rate` (8000, 16000,
  24000, 48000), `speech_rate` 0,5–2, `volume` 0–100 (padrão 50), `pitch_rate` 0,5–2. No modelo
  `qwen3-tts-instruct-flash-realtime` há também `instructions` (estilo em linguagem natural).
- Eventos do servidor: `session.created`, `session.updated`, `input_text_buffer.committed`,
  `response.audio.delta` (`delta` em Base64), `response.audio.done`, `response.done`
  (`response.usage.characters`), `session.finished`, `error` (`error.code`, `error.message`).
- Chave ruim: o handshake falha com 401/403.
- **Dialeto:** no Qwen3-TTS, dialeto é a escolha de uma voz chinesa (Xangai, Pequim, Sichuan, Cantonês…), não um
  parâmetro. Não há variante pt-BR: todas as vozes falam português com `language_type: "Portuguese"`.

## Abordagens consideradas

| | A. HTTP (`qwen3-tts-flash`) | **B. Tempo real (escolhida)** |
|---|---|---|
| Fluxo | POST por pedaço → link de WAV (24 h) → download | Um WebSocket por tarefa, áudio PCM em pedaços |
| Velocidade/volume | Não documentados | `speech_rate`, `volume` |
| Limite | 600 caracteres por chamada | Não documentado |
| Complexidade | Menor | Maior (protocolo de eventos) |

B foi escolhida porque mantém Velocidade e Volume e entrega o áudio direto.

## Design

### Dados (Prisma, migration nova em `VoiceSettings`)

Campos novos, com padrão, para não quebrar linhas existentes:

| Campo | Tipo | Padrão |
|---|---|---|
| `engine` | String | `"piper"` (`"piper"` ou `"ia"`) |
| `aiBaseUrl` | String | `"wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime"` |
| `aiApiKey` | String | `""` |
| `aiModel` | String | `"qwen3-tts-flash-realtime"` |
| `aiLanguage` | String | `"Portuguese"` |
| `aiVoice` | String | `"Cherry"` |
| `aiInstructions` | String | `""` |

`voice` (Piper), `speed` e `volume` continuam e valem para os dois motores.

### Card Voz (`VoiceSettingsForm`)

```
Voz
  Motor           (•) Piper (local)   ( ) IA (nuvem)
  — Piper —       Voz [select instaladas]
  — IA —          Gateway base URL [wss://dashscope-intl…/realtime]
                  Gateway API key  [••••abcd] (vazio mantém a salva)
                  Modelo  [qwen3-tts-flash-realtime ▾]  (input + datalist)
                  Idioma  [Português ▾]
                  Voz     [Cherry ▾]                     (input + datalist)
                  Comando [__________________________]   (só modelos "instruct")
  Velocidade [1]  Volume [1]
  Teste  [Digite uma frase para ouvir…            ]
  [Ouvir teste]                                 [Salvar]
```

- **"Dialeto" vira "Idioma"** (minha decisão, pela documentação). Lista: Português (padrão), Inglês,
  Espanhol, Francês, Alemão, Italiano, Russo, Japonês, Coreano, Chinês, Automático → os valores de
  `language_type`.
- **Modelo**: datalist com `qwen3-tts-flash-realtime` e `qwen3-tts-instruct-flash-realtime`, aceitando texto
  livre (`^[A-Za-z0-9._-]{1,80}$`).
- **Voz**: datalist com as vozes da lista oficial (Cherry, Serena, Ethan, Chelsie, Momo, Vivian, Moon, Maia,
  Kai, Bella, Jennifer, Ryan, Katerina, Aiden, Mia, Andre, Emilien, Elias, Neil…), aceitando texto livre
  (`^[A-Za-z0-9_-]{1,64}$`).
- **Comando**: até 500 caracteres. Só é enviado (`session.instructions`) quando o modelo contém `instruct`.
  Com outro modelo, o campo continua editável e ganha a ajuda "Só funciona com modelos instruct". Nunca é
  colado ao texto falado. (Minha decisão.)
- **Teste**: até 300 caracteres. Vazio → usa a frase de amostra atual. "Ouvir teste" fala com os valores do
  formulário, como o "Ouvir amostra" faz hoje (o botão é renomeado).
- Seções Piper e IA aparecem conforme o Motor escolhido. Com Piper sem vozes instaladas, o aviso atual só
  aparece quando Motor = Piper.

### Regras da chave (iguais às da Configuração de IA)

- Fica em texto no SQLite, nunca volta inteira ao navegador: a página recebe só `aiApiKeyMasked`/`aiHasKey`.
- Salvar com a chave em branco mantém a guardada, mas não quando a URL mudou (erro no campo da chave).
- O teste com chave em branco usa a salva só se a URL do formulário for igual à salva.
- Salvar com Motor = IA exige chave (digitada ou guardada).
- URL: só `wss://`. `ws://` só em `127.0.0.1`/`localhost` (testes). O `?model=` é acrescentado pelo motor.
- Mensagens de erro do servidor da Alibaba são resumidas (código HTTP ou `error.code`) e nunca levam a chave.

### Motor `engine/qwen.ts` (contrato `SpeechEngine`, sem mudança)

- Uma conexão WebSocket por chamada de `synthesize` (uma tarefa de Ler/Gravar ou um teste). Usa o `WebSocket`
  global do Node 24 (undici) com `headers` no segundo argumento. **Primeiro passo do plano: confirmar que esse
  cabeçalho é enviado.** Se não for, parar e perguntar ao usuário antes de instalar o pacote `ws`.
- Sessão: `mode: "commit"`, `response_format: "pcm"`, `sample_rate: 24000`, `speech_rate: speed`,
  `language_type`, `voice`, e `instructions` quando o modelo for instruct. O volume **não** vai à API: é
  aplicado no PCM aqui (multiplicar por `volume` ≤ 1), como o Piper faz, para os dois motores soarem iguais.
- Por célula, em ordem: dividir o texto em pedaços de até 600 caracteres por fim de frase (sem frase, por
  espaço; sem espaço, corte seco). Para cada pedaço, `append` + `commit`, juntar os `delta` até
  `response.done`. Concatenar o PCM, montar o WAV (24 000 Hz, mono, 16 bits) e chamar `onCell`.
  `speakableItems` continua filtrando células sem letra nem dígito.
- Fim: `session.finish` e fechar. `AbortSignal` → fechar o socket na hora e rejeitar com
  `VoiceCancelledError`.
- Erros → `VoiceError` com mensagem pt-BR: handshake 401/403 → "Chave de API recusada pela Alibaba.";
  `error` do servidor → "A Alibaba recusou o pedido (<code>)."; sem resposta em 60 s por pedaço → "A voz por
  IA não respondeu a tempo."; conexão caiu → "A conexão com a voz por IA caiu.". Limite de pedidos
  (código de throttling ou HTTP 429): uma nova tentativa da célula após 2 s, numa conexão nova. Depois disso,
  erro.
- A fábrica do WebSocket é injetável (parâmetro do construtor) para os testes usarem um socket falso.

### Escolha do motor e cache

- `getEngine(settings)`: `STUDYFLOW_VOZ_ENGINE=fake` continua mandando; `engine === "ia"` → `QwenEngine` (sem
  chave → "Configure a chave da voz por IA."); senão, o Piper de hoje. A verificação de "voz instalada" de
  `resolveEngine`, `saveVoiceSettings` e da rota de amostra só vale para o Piper.
- `cacheKey` passa a incluir motor e, com IA, modelo, URL, idioma, voz e comando (a chave **não** entra).
  Os MP3 antigos do Piper deixam de ser achados e somem pela limpeza de 24 h. Aceitável.
- A rota `POST /api/voz/amostra` passa a aceitar o formulário inteiro + `text` (teste); o servidor junta a
  chave salva conforme as regras acima. O cache da amostra usa o texto digitado.

### Testes (sem rede)

- Unitários: `parseVoiceSettings` (campos novos, limites, regras de URL); divisão em pedaços de 600; montagem
  do WAV e volume; `QwenEngine` com socket falso (sequência de eventos, `instructions` só em instruct,
  cancelamento, 401, `error`, timeout, nova tentativa); `cacheKey` muda com cada campo e não contém a chave;
  regras de chave do `saveVoiceSettings`.
- e2e: o card mostra ou esconde as seções pelo Motor, salva com IA e a página recarrega com a chave mascarada.
  O teste de áudio continua com o motor falso.
- Só chaves falsas (`sk-teste-invalida`).

### Documentação

- README, seção "Voz": como obter a chave (Model Studio, região Singapura), modelos, vozes, custo por
  caractere.
- Memória do projeto atualizada ao fim.

## O que fica para quem implementar

- Nomes internos, estrutura dos arquivos novos e textos de ajuda menores.
- O `event_id` (UUID por evento) e os detalhes do parser de eventos.
- O limite de pedaço pode subir se a API tempo-real aceitar mais de 600 caracteres sem erro. O padrão é 600.
