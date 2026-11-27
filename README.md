# StudyFlow

App para organizar temas de estudo. Next.js (App Router) + TypeScript, Prisma + SQLite.

`Design/` guarda o protótipo estático e o design system usados como referência visual. Ela não é alterada.
Spec e plano de implementação ficam em `docs/superpowers/`.

## Setup

```bash
cp .env.example .env
# Preencha SUPERUSER_EMAIL, SUPERUSER_PASSWORD e SUPERUSER_NAME no .env antes do próximo passo.
npm install
npm run db:migrate
npm run auth:bootstrap
npm run db:seed
npm run dev
```

Depois do `auth:bootstrap`, apague `SUPERUSER_PASSWORD` do `.env` (ele só é usado nessa etapa). O `db:seed` recusa rodar se o superusuário já tem dados (Estudos, cards, resultados ou agenda); só use `SEED_FORCE=1` em bancos de teste.

Para os testes e2e, instale o navegador uma vez com `npx playwright install chromium`. O `npm run test:e2e` faz um build e sobrescreve `.next` (pare o `npm run dev` antes); ele usa banco (`prisma/e2e.db`), superusuário e pasta base próprios e nunca toca no banco de desenvolvimento.

O app abre em http://localhost:3000 e redireciona para `/estudo`.

**Gateway de IA local (só desenvolvimento).** Por padrão o servidor só chama gateways **https** que resolvem para endereços públicos (proteção contra SSRF, ver "Notas de produção"). Se você tinha salvo um gateway local em `http://localhost` (por exemplo Ollama em `http://localhost:11434/v1`), ele deixa de funcionar até você colocar `STUDYFLOW_AI_ALLOW_PRIVATE=1` no `.env` de desenvolvimento e reiniciar o `npm run dev`. Nunca defina isso na VPS.

## Pasta dos Estudos

Cada Estudo tem uma pasta real no disco (caminho absoluto do Windows, como `C:\Estudos\Cálculo`). O app cria a pasta ao salvar o Estudo, não aceita dois Estudos ativos na mesma pasta e, quando a pasta muda, copia `imagens\` para a nova sem apagar a antiga. O app nunca apaga nada do disco.

A variável opcional `STUDYFLOW_BASE_DIR` (padrão `C:\StudyFlow`) define a pasta base: o `npm run db:seed` cria `<base>\<nome>` para cada registro de exemplo, e o modal de novo Estudo começa com `<base>\` no campo Pasta. Na prática, as pastas de cada usuário ficam em `<base>\<pasta do usuário>` (ver Autenticação). Os testes e2e usam uma pasta temporária própria.

**Backup da pasta.** No modal "Editar registro", o botão **Backup** baixa `<pasta> - backup AAAA-MM-DD.zip` com tudo o que há na pasta salva do Estudo (`imagens\`, `audios\`…), menos atalhos e temporários `.tmp`. Dentro do zip os caminhos começam na pasta base (por exemplo `Sandro/AprendizaMaquina/imagens/x.png`): para copiar a pasta da VPS para o computador, extraia o zip em `C:\StudyFlow`. O zip não tem compressão (imagens e MP3 já são comprimidos), é montado arquivo por arquivo e é lido em pedaços (nenhum arquivo fica inteiro na memória) e aceita até 4 GB e 65 535 arquivos. Só o dono do Estudo baixa, e só se a pasta estiver dentro da pasta dele; uma pasta de outro sistema operacional (caminho do Linux num servidor Windows) recusa o backup.

## Grifo no editor

O botão **caneta** da barra do editor (depois do Tachado) grifa a seleção da célula em edição, em três níveis de importância:

| Marcação | Nível | Cor |
|---|---|---|
| `==texto==` | Importante | amarelo |
| `==!texto==` | Muito importante | laranja |
| `==!!texto==` | Essencial | rosa-avermelhado |

- Clicar na caneta aplica a última cor usada (guardada no navegador); a setinha ao lado abre o menu com os níveis e **Remover grifo**. Escolher outra cor com o cursor dentro de um grifo troca a cor dele.
- O grifo aparece com fundo colorido na visualização. Não vale dentro de código nem de fórmula, não atravessa linhas, e `\==` mostra `==` sem grifar.
- A narração e o Card ignoram as marcas (grifar uma célula já narrada não deixa o áudio desatualizado).

## Voz (ler e gravar em MP3)

Na tela **Estudo**, cada registro tem o botão **Voz**. Ele abre uma tela onde você escolhe um intervalo de células do Estudo (inicial e final) e então:

- **Ler**: abre a tela de leitura, que mostra as células do intervalo e as lê em voz alta, célula a célula (Tocar/Pausar, Anterior, Próxima e "Tocar daqui");
- **Gravar**: gera um MP3 do intervalo e deixa baixá-lo (`<Descrição> - células <inicial> a <final>.mp3`).

A voz é sintetizada **localmente** pelo Piper (`piper-tts`; offline, sem serviço de terceiros), nas vozes pt-BR. Células sem texto para ler (só imagem, só código, só pontuação) aparecem e são puladas.

### Instalação

O recurso é opcional: sem a instalação o app funciona normalmente e a tela Voz avisa "A voz não está instalada neste ambiente.". O instalador (`npm run voz:install`) cria um ambiente Python próprio (`venv`), instala `piper-tts` 1.8.0 e baixa as quatro vozes pt-BR (faber, cadu, edresson e jeff). Ele é **idempotente**: uma segunda execução pula tudo o que já existe. O app usa o Python desse `venv` sozinho; não é preciso definir `STUDYFLOW_VOZ_PYTHON`.

**Windows** (desenvolvimento):

1. Instale o Python 3.9 ou mais novo (python.org, marcando "Add python.exe to PATH") e confira com `python --version`.
2. Na pasta do projeto: `npm run voz:install`. Instala em `<STUDYFLOW_VOZ_DIR>`, que por padrão é `C:\StudyFlow\voz` (`voz` dentro da pasta base, ver "Pasta dos Estudos"). Leva cerca de 1 minuto.
3. Reinicie o `npm run dev`.

Para outra pasta ou outro Python: `npm run voz:install -- --dir D:\voz --python py` (ou as variáveis `STUDYFLOW_VOZ_DIR` e `STUDYFLOW_VOZ_SYSTEM_PYTHON`).

**VPS** (Ubuntu/Debian):

```bash
sudo apt install -y python3-venv   # a VPS tem o Python 3, mas não o módulo venv
cd /opt/studyflow
npm run voz:install                # instala em /var/lib/studyflow/voz (padrão: <STUDYFLOW_BASE_DIR>/voz)
pm2 startOrReload ecosystem.config.js && pm2 save
```

O comando roda com o mesmo usuário do PM2, para ele poder ler a pasta. Não define nenhuma variável no `ecosystem.config.js`.

**O instalador não lê o `.env`.** Ele calcula a pasta com as variáveis do shell em que roda. Se `STUDYFLOW_BASE_DIR` ou `STUDYFLOW_VOZ_DIR` estão definidas só no `.env` do app, exporte os mesmos valores no shell ao rodar `npm run voz:install` (por exemplo `STUDYFLOW_BASE_DIR=/srv/sf npm run voz:install`). Os valores precisam ser iguais aos do app; senão a instalação vai para uma pasta que o app não procura e a tela Voz continua avisando que a voz não está instalada. Na pasta padrão o instalador termina dizendo que não há nada a configurar. Numa pasta fora do padrão, ele mostra o `STUDYFLOW_VOZ_DIR` que o app precisa ter.

### Variáveis de ambiente (todas opcionais)

| Variável | Para que serve |
|---|---|
| `STUDYFLOW_VOZ_DIR` | Pasta da Voz, com `venv/`, `voices/` e `cache/`. Padrão: `voz` dentro da pasta base (`C:\StudyFlow\voz` no Windows, `/var/lib/studyflow/voz` na VPS). |
| `STUDYFLOW_VOZ_PYTHON` | Python do ambiente do Piper. Se não definida, vale o do `venv` criado pelo instalador (`<STUDYFLOW_VOZ_DIR>\venv\Scripts\python.exe` no Windows, `<STUDYFLOW_VOZ_DIR>/venv/bin/python` no Linux). Quando definida, vence. Precisa ser o **caminho absoluto** do executável do Python (p.ex. `/var/lib/studyflow/voz/venv/bin/python`). Um nome solto como `python3` faz o app dizer que a voz "não está instalada". |
| `STUDYFLOW_VOZ_MAX_CHARS` | Limite de caracteres falados por tarefa. Padrão: 60 000 (**a confirmar na VPS**: o valor depende da velocidade do Piper nas 2 CPUs compartilhadas; reduza se a geração passar de uns 10 minutos). |
| `STUDYFLOW_VOZ_MAX_CELL_CHARS` | Limite de caracteres falados por célula. Padrão: 20 000. O áudio de uma célula fica inteiro na memória até virar MP3 (cerca de 50 MB nesse tamanho), então este limite segura o pico de memória do app (o PM2 o reinicia acima de 500 MB). |
| `STUDYFLOW_VOZ_JOB_TIMEOUT_MS` | Tempo máximo de uma tarefa, em milissegundos. Padrão: 20 minutos. |
| `STUDYFLOW_VOZ_ENGINE` | `fake` seleciona um motor falso (áudio de silêncio) e **só os testes e2e definem**. **Nunca defina em produção**: o `ecosystem.config.js` não a define, e um teste unitário garante isso. |

### Limites

- Uma geração por vez no servidor; as demais ficam "na fila".
- Uma tarefa ativa por usuário ("Você já tem uma voz em andamento.").
- Tempo máximo de 20 minutos por tarefa; passando disso: "A geração demorou demais.".
- No máximo 60 000 caracteres falados por tarefa (`STUDYFLOW_VOZ_MAX_CHARS`) e 20 000 por célula (`STUDYFLOW_VOZ_MAX_CELL_CHARS`). Uma célula maior é recusada com "A célula N tem X caracteres falados; o limite por célula é 20 000. Divida a célula.".
- Tarefas ficam em memória: reiniciar o app perde as em andamento (é só clicar de novo). Sair da tela cancela a tarefa.
- Cache em disco (`<STUDYFLOW_VOZ_DIR>/cache`): células já geradas são reaproveitadas por 24 horas, com teto de 500 MB.
- O MP3 de um **Gravar** concluído é descartado quando o mesmo usuário inicia outra tarefa, e tarefas concluídas somem em 1 hora. **Baixe o arquivo logo ao terminar.**

### Configuração da voz

Em **Configuração**, a seção **Voz** vale para Ler e Gravar (a configuração salva é lida quando a tarefa é criada). O campo **Motor** escolhe entre **Piper (local)** e **IA (nuvem)**. Com Piper:

- **Voz**: uma das instaladas (o idioma aparece como informação, derivado da voz);
- **Velocidade**: 0,5 a 2,0 (padrão 1,0);
- **Volume**: 0,1 a 1,0 (padrão 1,0). Para ouvir mais alto, use o volume do player ou do sistema;
- **Tom** não existe: o Piper não tem esse controle.

O campo **Teste** recebe uma frase (até 300 caracteres) e o botão **Ouvir teste** a fala com os valores do formulário, antes de salvar. Em branco, ele usa uma frase de amostra.

### Narração da célula no editor

No editor do Estudo, o botão **Narrar** da barra (depois do Resumir) gera o áudio da **célula selecionada** com o motor e a configuração de **Configuração → Voz** (Piper ou IA). Antes de narrar, o editor salva o documento: o áudio sai do texto salvo.

- O MP3 fica em `<pasta do Estudo>/audios/<id da célula>.mp3`, com um `.json` ao lado (o hash do texto falado e a data). Sem pasta válida no Estudo, o Narrar fica desabilitado.
- Depois de narrada, a linha das datas da célula mostra **▶ Ouvir** e **⬇ Baixar MP3** antes de "Criada em", separados por `|`. O download sai como `<descrição> - célula N.mp3`.
- Se o texto falado mudar depois (só formatação não conta), os dois ícones ficam atenuados com a dica "Narre de novo para atualizar". Eles continuam tocando o áudio antigo até lá.
- Narrar de novo substitui o arquivo. Excluir a célula **não** apaga o áudio da pasta, e trocar a pasta do Estudo não o copia.
- Usa a mesma fila da tela Voz (um áudio por vez) e o mesmo cache. O pedido espera o áudio ficar pronto, por até 10 minutos.

### Voz por IA (Qwen3-TTS)

Com **Motor: IA (nuvem)**, o áudio das células vem do **Qwen3-TTS** da Alibaba Cloud Model Studio, pela API em tempo real (WebSocket). Ler, Gravar, o cache e o MP3 funcionam como com o Piper.

- **Chave**: crie uma API key no Model Studio (console da Alibaba Cloud). A chave é **da região**: a de Singapura só vale em `dashscope-intl`, a de Pequim só em `dashscope`.
- **Gateway base URL**: padrão `wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime` (Singapura). Pequim: `wss://dashscope.aliyuncs.com/api-ws/v1/realtime`. O `?model=` é acrescentado pelo app.
- **Gateway API key**: fica no banco, nunca volta ao navegador (aparece mascarada) e não entra no cache nem nos logs. Em branco, mantém a salva. Para trocar a URL, digite a chave de novo.
- **Modelo**: `qwen3-tts-flash-realtime` (padrão) ou `qwen3-tts-instruct-flash-realtime`. Só o *instruct* usa o **Comando** (até 500 caracteres de instrução de estilo, por exemplo "fale devagar, com tom de professor"). O Comando nunca é lido em voz alta.
- **Idioma**: `language_type` da API. Não existe pt-BR: use **Português**. O sotaque depende da voz. Os "dialetos" do Qwen são vozes chinesas e não valem para português.
- **Voz**: nome da voz da Alibaba (Cherry, Serena, Ethan, Andre…). A lista do campo é só sugestão, e você pode digitar outra.
- **Velocidade** vai para a API (`speech_rate`). O **Volume** é aplicado no próprio app, como no Piper.
- **Custo**: a Alibaba cobra por caractere (veja a página de preços do Model Studio). O cache de 24 h evita pagar duas vezes pelo mesmo texto com a mesma configuração.
- Células longas são divididas em pedaços de até 600 caracteres, em fim de frase. Se a API recusar por excesso de pedidos, o app tenta mais uma vez depois de 2 s.
- **Dois protocolos, escolhidos pela URL**:
  - termina em `/realtime`: Qwen3-TTS em tempo real (`qwen3-tts-flash-realtime`, `qwen3-tts-instruct-flash-realtime`);
  - termina em `/inference`: Qwen-Audio-TTS e CosyVoice (o `SpeechSynthesizer` do SDK `tts_v2`), por exemplo `qwen-audio-3.1-tts-flash` e `qwen-audio-3.0-tts-plus`. Nele, o **Comando** vai como `instruction` com qualquer modelo, e o Idioma vira `language_hints` (Português → `pt`).
- **URL do espaço de trabalho**: as contas novas usam um endereço próprio, que aparece no exemplo de código do console. O formato é `wss://<id-do-workspace>.ap-southeast-1.maas.aliyuncs.com/api-ws/v1/inference`, e a chave desse espaço só vale nesse endereço. Com ela, `dashscope-intl` responde `InvalidApiKey`.
- **Português do Brasil no /inference**: o `qwen-audio-3.0-tts-plus` só tem vozes em chinês e inglês. Para português, use o `qwen-audio-3.1-tts-flash` com a voz `qwen-audio-3.1-tts-flash-aurora_pt_br` (português do Brasil) ou `qwen-audio-3.1-tts-flash-farol_pt`, ou ainda uma voz multilíngue `_v3.1` (por exemplo `longanlingxin_v3.1`) com o Idioma Português. A voz precisa ser do mesmo modelo.
- **Servidor (VPS)**: precisa de saída para `dashscope-intl.aliyuncs.com:443`, ou para o endereço do espaço de trabalho. A URL passa pela mesma política anti-SSRF do gateway de IA: só endereços públicos, `wss://`.

### Licenças e atribuição

- **Piper** (`piper-tts`): GPL-3.0-or-later (embute o espeak-ng, GPLv3). Roda como **processo separado**, instalado na máquina do próprio usuário; o StudyFlow não o linka nem o redistribui.
- **Vozes** (baixadas do repositório `rhasspy/piper-voices`): `pt_BR-faber-medium`, `pt_BR-cadu-medium` e `pt_BR-jeff-medium` são **CC0** (domínio público). `pt_BR-edresson-low` é **CC BY 4.0** e exige atribuição: *voz baseada no corpus **TTS-Portuguese-Corpus**, de Edresson Casanova e colaboradores (https://github.com/Edresson/TTS-Portuguese-Corpus), licença CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)*. Ao usar ou compartilhar áudio gerado com essa voz, mantenha essa atribuição.
- **`@breezystack/lamejs`** (codificador MP3 em JavaScript, dependência npm): LGPL-3.0.

### Roteiro de teste manual (Piper de verdade)

Os testes automáticos usam o motor falso; antes de liberar, ouça o resultado real em cada ambiente.

**Windows:**

1. `npm run voz:install` (confira no fim: "Pronto." e o caminho do Python do `venv`).
2. `npm run dev`, entre e abra **Configuração**. Na seção **Voz**, clique em **Ouvir amostra** e confirme que a frase é falada.
3. Em **Estudo**, clique em **Voz** num registro com ao menos 3 células. Deixe as células 1 e 2 e clique em **Ler**: confira que cada célula é destacada e lida, e que **Próxima** e **Anterior** mudam a célula.
4. Volte, clique em **Gravar**, espere "Pronto", use **Baixar MP3** e toque o arquivo no player: deve ter as duas células, na ordem, com uma pausa entre elas.

**VPS** (depois do deploy, com o usuário presente):

1. `sudo apt install -y python3-venv` e `npm run voz:install` (como acima); `pm2 startOrReload ecosystem.config.js && pm2 save`.
2. Em https://estudo.aiontecno.com.br, **Configuração → Voz → Ouvir amostra**.
3. **Estudo → Voz → Ler** com 2 células, e depois **Gravar** com 2 células; baixe e toque o MP3.
4. Anote o tempo de um trecho curto para decidir o `STUDYFLOW_VOZ_MAX_CHARS` da VPS e confira com `pm2 logs studyflow` que não houve erro do Piper.

## Autenticação

O acesso é por e-mail e senha em `/login`; todas as páginas e APIs exigem sessão, e o cadastro não é aberto (não há auto-cadastro).

**Primeiro acesso.** Defina `SUPERUSER_EMAIL`, `SUPERUSER_PASSWORD` e `SUPERUSER_NAME` no `.env` e rode `npm run auth:bootstrap`. O comando cria o superusuário (ou converte o usuário local antigo, mantendo os dados dele) e é idempotente: pode rodar de novo sem duplicar nada e não sobrescreve a senha já definida. Depois entre em http://localhost:3000/login e remova `SUPERUSER_PASSWORD` do `.env`.

- **Usuários** (item do menu, só para o superusuário): cria usuários comuns, redefine senha, desativa/reativa e exclui. Só existe um superusuário.
- **Minha conta** (em Configuração): cada usuário troca a própria senha.
- **Dados por usuário**: Estudos, cards, agenda e configuração de IA são de cada usuário. As pastas dos Estudos ficam dentro da raiz do usuário, `<base>\<pasta do usuário>` (por exemplo `C:\StudyFlow\Maria`); o app recusa pastas fora dela. Excluir um usuário apaga só as linhas do banco, nunca as pastas do disco.

> Atenção: `npm run db:seed` **substitui** os registros de exemplo do superusuário (apaga cards, resultados, agenda e Estudos dele e recria os 8 de exemplo). Por segurança ele recusa rodar se o superusuário já tem dados, a menos que `SEED_FORCE=1`; não use isso em um banco com dados reais.

## Scripts

| Script | O que faz |
|---|---|
| `npm run dev` | servidor de desenvolvimento |
| `npm run build` / `npm start` | build e servidor de produção |
| `npm run lint` | ESLint |
| `npm test` | testes unitários (Vitest) |
| `npm run test:e2e` | testes de ponta a ponta (Playwright) |
| `npm run db:migrate` | aplica migrations no banco de desenvolvimento |
| `npm run auth:bootstrap` | cria (ou converte) o superusuário a partir de `SUPERUSER_*` no `.env`; idempotente |
| `npm run db:seed` | recria os registros de exemplo do superusuário; recusa se ele já tem dados (só `SEED_FORCE=1` em banco de teste) |

## Deploy na VPS

Publicação em https://estudo.aiontecno.com.br numa VPS Linux (Ubuntu/Debian) que já hospeda o ATCRM (porta 3000). Arquitetura: o app roda via **PM2** (processo `studyflow`, `next start -p 3002 -H 127.0.0.1`) atrás de um **Nginx** com TLS (Certbot). O código fica em `/opt/studyflow`; o banco em `/opt/studyflow-data` e as pastas dos Estudos em `/var/lib/studyflow`, ambos fora do código. Os arquivos de apoio são `ecosystem.config.js` e `deploy/nginx/studyflow.conf`.

### 1. Preparar a VPS

Node, Nginx, Certbot e PM2 já existem por causa do CRM. Confira as versões **antes de qualquer outro passo** (principalmente `node -v`: dele depende o restante):

```bash
node -v      # precisa ser >= 22.19.0 (exigência do undici 8, usado pelo cliente de IA)
nginx -v
pm2 -v
```

Se o Node for mais antigo (a instalação do CRM pode ter sido Node 20), há duas saídas:

- **Atualizar o Node** (por exemplo, NodeSource 22: `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs`). Atenção: a VPS é compartilhada. Atualizar o Node afeta também o CRM; confirme que o CRM roda na versão nova e reinicie o processo dele no PM2 (`pm2 restart atcrm`). A decisão é sua.
- **Manter o Node e fixar o `undici` numa 7.x** (funciona no Node >= 20.18.1). Essa troca é feita **na máquina de desenvolvimento, nunca na VPS** (editar `package.json`/`package-lock.json` no servidor faria o próximo `git pull` conflitar): escolha uma release 7.x exata com pelo menos 2 semanas de publicada, rode `npm install undici@7.x.y --save-exact`, repita `npx vitest run tests/unit/safe-fetch.test.ts tests/unit/url-policy.test.ts` para confirmar que a política de destino do cliente de IA continua passando e relaxe ou remova o `engines` do `package.json` (`>=22.19.0`) para refletir o Node suportado. Faça commit e push e só então rode o `git pull` na VPS. Com o `engines` mantido em `>=22.19.0`, o `npm ci` avisa se o Node estiver abaixo.

Se algo estiver faltando: `sudo apt install -y nginx certbot python3-certbot-nginx` e `sudo npm i -g pm2`.

### 2. Código, pastas e `.env`

```bash
sudo git clone https://github.com/sdmcarvalho/StudyFlow.git /opt/studyflow
sudo chown -R "$USER": /opt/studyflow            # usuário que roda o PM2
sudo mkdir -p /opt/studyflow-data /var/lib/studyflow
sudo chown "$USER": /opt/studyflow-data /var/lib/studyflow
cd /opt/studyflow
cp .env.example .env
chmod 600 .env     # a VPS é compartilhada: só o seu usuário lê o arquivo
```

Edite o `.env` (nunca vá para o git). **Substitua** a linha 1, que vem ativa do exemplo (`DATABASE_URL="file:./prisma/dev.db"`), por esta, e acrescente as demais:

```
DATABASE_URL=file:/opt/studyflow-data/studyflow.db
STUDYFLOW_BASE_DIR="/var/lib/studyflow"
SUPERUSER_EMAIL="seu-email@exemplo.com"
SUPERUSER_PASSWORD="uma-senha-forte-1"
SUPERUSER_NAME="Seu Nome"
```

Não deixe duas linhas `DATABASE_URL` nem esqueça a do exemplo: se o valor relativo (`file:./prisma/dev.db`, padrão do desenvolvimento no Windows) continuar valendo, o banco acaba dentro de `/opt/studyflow/prisma/`, junto do código. Confira com `grep -n '^DATABASE_URL' .env` (uma única linha, caminho absoluto). Não defina `STUDYFLOW_AI_ALLOW_PRIVATE` em produção (ver "Notas de produção").

### 3. Dependências, banco e build

```bash
npm ci
npx prisma migrate deploy
npm run auth:bootstrap     # cria o superusuário
sed -i '/^SUPERUSER_PASSWORD=/d' .env    # apaga a senha em texto puro do .env (veja abaixo)
grep -c '^SUPERUSER_PASSWORD' .env       # deve imprimir 0
npm run build
```

A remoção de `SUPERUSER_PASSWORD` logo depois do `auth:bootstrap` não é opcional: a VPS é compartilhada com o CRM, e deixar a senha do superusuário em texto puro no disco amplia o estrago de qualquer leitura indevida do `.env`. O `auth:bootstrap` só usa a senha nessa etapa.

O `auth:bootstrap` usa o `tsx`, que é dependência de desenvolvimento: rode o `npm ci` sem `NODE_ENV=production` no ambiente do shell (ou com `--include=dev`).

### 4. Subir com o PM2

```bash
pm2 start ecosystem.config.js
pm2 save
pm2 startup    # só se ainda não estiver configurado por causa do CRM; siga a instrução impressa
pm2 logs studyflow --lines 30
pm2 show studyflow | grep -i TZ        # confirma TZ=America/Sao_Paulo no processo (ou: pm2 env <id> | grep TZ)
curl -I http://127.0.0.1:3002/login    # deve responder 200
sudo ss -tlnp                          # só o Nginx em 0.0.0.0 (ver "Notas de produção")
```

O `ecosystem.config.js` define `TZ=America/Sao_Paulo` para o processo: as datas dos agendamentos usam o fuso do servidor, e sem isso a VPS (UTC) mudaria o dia às 21h de Brasília. A variável só é aplicada ao processo quando o PM2 lê o arquivo, então a atualização usa `pm2 startOrReload ecosystem.config.js` (um `pm2 restart studyflow` mantém o ambiente antigo). Depois de recarregar, rode sempre `pm2 save`: o `pm2 resurrect` do boot usa o dump salvo, e um dump antigo traria o StudyFlow de volta em UTC.

### 5. Nginx e HTTPS

Aponte o DNS de `estudo.aiontecno.com.br` para o IP da VPS e então:

```bash
sudo cp deploy/nginx/studyflow.conf /etc/nginx/sites-available/studyflow
sudo ln -s /etc/nginx/sites-available/studyflow /etc/nginx/sites-enabled/studyflow
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d estudo.aiontecno.com.br
```

O Certbot acrescenta o bloco `:443` e o redirecionamento http -> https no próprio arquivo. O HTTPS é obrigatório: o cookie de sessão (`studyflow_session`) é `httpOnly`, `SameSite=Lax` e `secure` quando `NODE_ENV=production` (o PM2 define isso), então o navegador não o aceita por HTTP puro e o login não funciona sem o passo do Certbot.

### Atualizar uma versão

```bash
cd /opt/studyflow
sudo apt install -y python3-venv   # só na primeira vez (necessário para a Voz, ver "Voz (ler e gravar em MP3)")
git pull && npm ci && npx prisma migrate deploy   # a migração add_voice_settings é nova (tabela VoiceSettings)
npm run voz:install                # primeira vez, ou quando as vozes mudarem; idempotente (pula o que já existe)
npm run build && pm2 startOrReload ecosystem.config.js && pm2 save
pm2 show studyflow | grep -i TZ    # confirma TZ=America/Sao_Paulo (ou: pm2 env <id> | grep TZ)
```

O `npm run voz:install` não é necessário para o app subir: sem ele, a tela Voz avisa que a voz não está instalada neste ambiente e nada mais é afetado.

### Notas de produção

- **Nunca** rode `npm run db:seed` nem `npm run db:migrate` (`prisma migrate dev`) em produção: o seed substitui os dados do superusuário e o `migrate dev` pode resetar o banco. Em produção só `prisma migrate deploy`.
- A porta 3002 escuta só em `127.0.0.1`; só 80/443 ficam públicas. O Nginx precisa repassar o `Host` original (o app compara o cabeçalho `Origin` com o `Host`) e `X-Forwarded-Proto`/`X-Forwarded-Host`; o `deploy/nginx/studyflow.conf` já faz isso, não o altere para reescrever o `Host`.
- Cliente de IA: o servidor só chama gateways **https** cujo nome resolve apenas para endereços públicos. `STUDYFLOW_AI_ALLOW_PRIVATE=1` relaxa essa regra (para um gateway local em desenvolvimento) e **não** deve ser definido na VPS. As variáveis `HTTP_PROXY`/`HTTPS_PROXY` de saída são ignoradas pelo cliente de IA; a VPS precisa ter saída direta para o gateway.
- Cliente de IA e custos: as chamadas de IA usam o gateway e a chave que cada usuário salvou em Configuração (não existe chave compartilhada do servidor), então o custo recai sobre quem chamou.
- **Resíduo do SSRF (serviços ligados em 0.0.0.0).** A política de destino do gateway de IA trata o IP público da própria VPS como "público". Do próprio servidor, uma conexão ao IP público da VPS sai pelo loopback e o `ufw` não a filtra; assim, qualquer serviço com TLS escutando em `0.0.0.0` e protegido só pelo firewall externo ficaria alcançável pelo recurso de gateway de IA. Por isso, serviços internos (o CRM na 3000, a Evolution API na 8081 etc.) precisam escutar em `127.0.0.1`. Não há código no StudyFlow para cobrir isso; é configuração da VPS. Faça a verificação abaixo no deploy e sempre que um serviço novo for instalado.
- **Verificação do deploy (portas):** rode `sudo ss -tlnp` e confirme que nada além do Nginx (80/443) escuta em `0.0.0.0` ou `[::]`. Todo o resto deve aparecer em `127.0.0.1:<porta>`. Se algum serviço aparecer em `0.0.0.0`, mude o endereço de escuta dele (ou não o exponha) antes de liberar o uso do recurso de IA.
- O banco (`/opt/studyflow-data`) e as pastas dos Estudos (`/var/lib/studyflow`) ficam fora de `/opt/studyflow`, então um `git pull` ou reclone não os afeta. O backup deles é responsabilidade do operador (fora do escopo deste projeto).
