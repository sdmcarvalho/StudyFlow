# Grifo (caneta marca-texto) no editor do Estudo — design

Data: 2026-11-26. Tamanho: mudança pequena.

## Intenção

Marcar ideias importantes no texto das células, com mais de uma cor para indicar o nível de importância. Os grifos ficam só espalhados no texto (como num livro grifado); não há tela para juntar ou filtrar trechos grifados.

**Não faz parte:** listar/filtrar grifos, grifo em células de código, cores escolhidas livremente pelo usuário.
**Seria um fracasso se:** o texto ficasse ilegível durante a edição, se a narração lesse as marcas ("igual igual") ou se abrisse brecha de HTML na visualização.

## Abordagens consideradas

- **A) Marcação curta `==` (escolhida pelo usuário).** `==texto==`, `==!texto==`, `==!!texto==`. Curta, legível, `==` é o grifo do Obsidian/Typora; regra de exibição própria, sem dependência nova. Risco: `==` digitado por acaso vira grifo (escape `\==`).
- **B) HTML `<mark class="…">`.** Padrão da web, mas polui o texto e exigiria liberar HTML na visualização ou instalar `rehype-raw`.
- **C) Atributos `[texto]{.importante}`.** Mais longa e não é entendida por outros editores. Descartada.

## Design

**Níveis e cores** (proposta aceita; nomes e tons podem ser ajustados no plano):

| Marcação | Nível | Cor |
|---|---|---|
| `==texto==` | Importante | amarelo |
| `==!texto==` | Muito importante | laranja |
| `==!!texto==` | Essencial | rosa-avermelhado |

As cores precisam ser legíveis nos temas claro e escuro do app (fundo translúcido, texto na cor normal).

**Barra de ferramentas:** botão caneta (só ícone) com duas partes: clicar na caneta aplica a última cor usada (começa em amarelo; lembrada no navegador); a setinha abre um menu com Importante, Muito importante, Essencial e Remover grifo. Fica habilitado nas mesmas condições dos botões de formatação (célula em edição).

**Aplicar:** sobre a seleção na célula em edição, envolve o trecho com a marcação do nível. Se a seleção já está dentro de um grifo (ou é exatamente um), trocar de cor substitui o marcador; Remover tira os marcadores. Sem seleção, insere o marcador vazio com o cursor no meio, como o negrito faz hoje.

**Exibição:** um plugin remark próprio (sem dependência) transforma os trechos em `<mark>` com uma classe por nível no preview e no modo dividido. O grifo pode conter negrito, itálico, código inline e links; não atravessa parágrafos. Não vale dentro de blocos ou trechos de código. `\==` mostra `==` literal.

**Outros usos do texto:**
- Narração (`speakable.ts`): remove os marcadores e lê só o texto.
- Card a partir de seleção no textarea: remove os marcadores da pergunta.
- Resumir (IA) e backup em zip: recebem o texto como está (a marcação é legível).

## Deixado para quem implementa

Ícone da caneta, tons exatos das cores, onde guardar "última cor" (localStorage, chave com prefixo do app), nome da classe CSS de cada nível, e a regra exata de "seleção dentro de um grifo".
