# Backup da pasta do Estudo em zip — design

**Data:** 2026-11-23 · **Tamanho:** mudança pequena

## Intenção

O usuário quer levar a pasta de um Estudo da VPS (`/var/lib/studyflow/<usuário>/<pasta>`, com `imagens/` e `audios/`) para o computador, em `C:\StudyFlow\<as mesmas pastas>`. O servidor não alcança o computador do usuário, então a VPS empacota a pasta em zip e o navegador baixa o arquivo; o usuário extrai em `C:\StudyFlow`.

## Objetivos

- Botão **Backup** no modal "Editar registro" (só na edição, não em "Novo registro").
- `GET /estudo/<id>/backup` devolve um `.zip` com tudo o que há dentro da pasta do Estudo (subpastas incluídas), só para o dono.
- Dentro do zip, os caminhos repetem a estrutura a partir da pasta base: `Sandro/AprendizaMaquina/imagens/x.png`. Extrair em `C:\StudyFlow` reproduz as pastas. Se a pasta do Estudo não estiver dentro da pasta base, a raiz do zip é o último segmento da pasta.
- Nome do arquivo: `<último segmento da pasta> - backup AAAA-MM-DD.zip` (data local do servidor).

## Não objetivos

- Banco de dados, restaurar a partir do zip, cópia incremental, gravar direto numa pasta local.
- ZIP64 (arquivos acima de 4 GB ou mais de 65 535 entradas).

## Restrições

- Nenhuma dependência nova: zip montado à mão (método STORE, sem compressão; CRC com `zlib.crc32` do Node).
- A VPS é compartilhada: o zip vai sendo enviado arquivo por arquivo (um arquivo por vez na memória), nunca a pasta inteira.
- Ficam de fora atalhos (links simbólicos), o que não for arquivo comum e os temporários `*.tmp`.
- Pasta sem valor válido ou de outro sistema operacional (`isForeignPath`) → 400 com mensagem em pt-BR; pasta inexistente ou vazia no disco → 404 "A pasta deste Estudo ainda não tem arquivos."; acima de 4 GB no total ou de 65 535 arquivos → 413 com aviso. Os limites são conferidos antes de começar a enviar.
- Erros aparecem no modal (o botão usa `fetch` e baixa o blob, então um erro não vira um arquivo baixado). Enquanto prepara, o botão mostra "Preparando…" e fica desativado.
- Nomes em UTF-8 (flag de bit 11 do zip), separador `/`.

## Abordagens

- **Zip baixado pelo navegador** (escolhida): simples, funciona em qualquer navegador, gera um backup datado; baixa a pasta inteira toda vez.
- Site gravando numa pasta local escolhida (File System Access API): incremental, mas só Chrome e Edge e pede permissão a cada sessão.
- App local puxando da VPS (login ou SSH): sincroniza de verdade, mas exige credencial guardada no app local ou chave SSH.

## Fica para quem constrói

Nomes de arquivos e funções, layout do botão no rodapé do modal, ordem das entradas (alfabética).
