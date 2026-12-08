# Ajustes dos menus do player depois do teste no celular — desenho

Data: 2026-12-08. Continua o trabalho de `2026-12-08-player-android-menus-design.md`, na mesma
branch (`claude/awesome-hawking-f3k28f`).

## Por quê

O usuário testou o APK no celular e apontou:

1. A engrenagem repete Qualidade e Áudio e Legendas, que já têm botão na barra.
2. Não há sinal de que a lista do painel Áudio e Legendas rola.
3. O filtro "PT-BR" esconde os servidores legendados, que também têm legenda em PT-BR. Falta um
   filtro claro de Dublado/Legendado, "até na versão web".
4. Informações contraditórias na faixa "Ativo" ("Faixa 2 · idioma não informado" ao lado de
   "PT-BR · Dublado"). Já corrigido em `f4b6abf`: o modelo ignora a entrada "Desativado (Mudo)"
   do LibVLC.

## Decisões do usuário

- Filtro: opção A, trocar os nomes dentro do Filtrar ("PT-BR" vira "Dublado", "Japonês" vira
  "Legendado"), na web e no Android.
- O painel continua por cima dos botões da barra, com a altura toda: assim cabe mais coisa.
- O resto: "tome a melhor decisão possível".

## O que muda

### 1. A engrenagem não repete o que tem botão na barra

- Android: o cartão Qualidade só aparece quando a barra não mostra o botão de qualidade
  (largura abaixo de 540 dp). O cartão Áudio e Legendas só aparece quando a barra não mostra o
  botão "Áudio e legendas" (abaixo de 430 dp). Os dois limites ficam num lugar só, usado pela
  barra (`adjustResponsiveHud`) e pela engrenagem. Deitado, a engrenagem fica com Velocidade,
  Escala de Tela e as ações. Em pé, continua com os quatro cartões.
- Web: a mesma regra. O botão "Áudio e legendas" da barra aparece sempre, então o cartão sai da
  engrenagem. O chip de qualidade da barra aparece a partir de 640 px (`hidden sm:inline-flex`),
  então o cartão Qualidade ganha `sm:hidden`, o mesmo limite pelo mesmo mecanismo.
- Isso desfaz a escolha de 06/12 (`f426632`) de mostrar Qualidade na engrenagem também no
  computador, porque a regra nova do usuário é não repetir. Vai destacado no relatório.

### 2. Filtro Dublado/Legendado (opção A)

- Em `buildAudioServerPanelModel`, o chip de filtro com a chave `PT` passa a se chamar
  "Dublado" e o com a chave `JP` "Legendado". As chaves e a lógica de filtro não mudam: `PT` são
  os servidores dublados e as faixas em português; `JP` são os legendados e as faixas em
  japonês. Multi-áudio com as duas faixas entra nos dois.
- O grupo continua "Idioma", como nos sites de anime ("Idioma: Dublado / Legendado").
- Os filtros da aba Legendas continuam com nomes de idioma, porque lá "PT-BR" é a língua da
  legenda.

### 3. Sinal de rolagem

- A frase da web volta, fixa embaixo da lista do painel: "N servidores disponíveis · Role para
  ver mais" na aba Áudio e "N legendas disponíveis · Role para ver mais" na aba Legendas. N são
  os itens visíveis depois do filtro, como `visibleAudioCards` e `totalVisibleSubs` da web.
  Estilo da web: 11sp, `#64748B`, centralizada.
- No Android ela aparece quando a lista não cabe, medida na tela, e não pela regra "mais de 4"
  da web. Em pé, a folha mostra uns 9 itens e a frase seria falsa; deitado, 4 itens já não
  cabem.
- A barra de rolagem fica sempre visível em todos os menus (sem sumir depois de um instante),
  um pouco mais clara.

## Fora

- Posição e altura do painel: ficam como estão (decisão do usuário).
- Seletor visível "Dublado | Legendado" no topo do painel (opção B, recusada).

## Abordagens consideradas

- Filtro: A, renomear dentro do Filtrar (escolhida pelo usuário), contra B, seletor visível no
  topo da aba Áudio.
- Rolagem: a frase da web com a barra sempre visível (escolhida), contra uma pílula flutuante
  "Role para ver mais" sobre a lista (não é a da web), contra só a barra sempre visível (fraca:
  foi o que o usuário não viu).
- Engrenagem: decidir pela largura com os mesmos limites da barra (escolhida), contra ler a
  visibilidade dos botões (depende da ordem das atualizações ao girar).

## Testes

- Vitest: rótulos "Dublado" e "Legendado" nos filtros do painel de áudio, no modelo nativo e no
  painel da web; `PlayerSettingsMenu` sem o cartão Áudio e Legendas e com Qualidade `sm:hidden`.
- JUnit: os limites da barra; a engrenagem sem os cartões nas larguras certas.
- Node (leitura do código): a Activity usa os limites compartilhados; o layout tem a frase e
  `fadeScrollbars="false"`.
- Uma renderização Robolectric temporária, não commitada, para ver a frase e a engrenagem.
