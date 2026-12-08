# Ajustes dos menus do player depois do teste no celular — desenho

Data: 2026-12-08. Continua o trabalho de `2026-12-08-player-android-menus-design.md`, na mesma
branch (`claude/awesome-hawking-f3k28f`).

## Por quê

O usuário testou o APK no celular e apontou:

1. A engrenagem repete Qualidade e Áudio e Legendas, que já têm botão na barra.
2. O painel abre por cima dos botões da barra.
3. Os menus abrem grandes demais "sem motivo": a Qualidade com 3 opções ocupa a altura toda,
   enquanto na web é um menu pequeno acima da barra.
4. Não há sinal de que a lista do painel Áudio e Legendas rola.
5. O filtro "PT-BR" esconde os servidores legendados, que também têm legenda em PT-BR. Falta um
   filtro claro de Dublado/Legendado, "até na versão web".
6. O botão da barra com o nome "Áudio" não deixa claro que ali também se escolhe legenda.
7. Na troca de servidor, um erro "Servidor retornou HTTP 403" parou o player em vez de trocar
   sozinho; tocar de novo funcionou.
8. Na web: remover "Copiar URL do stream (.m3u8)" e "Repetir vídeo" da engrenagem.
9. Informações contraditórias na faixa "Ativo". Já corrigido em `f4b6abf`: o modelo ignora a
   entrada "Desativado (Mudo)" do LibVLC.
10. O player não deve ter download; a velocidade deve ir até 10×.
11. Na web do computador, os atalhos de mouse e teclado devem ser só os da lista ATALHOS do script
    do usuário, com código melhor que o do script ("não apenas copie").
12. O aviso "Gestos: deslize esq./dir. para brilho e volume · toque duplo ±5s · segure 2×" não é
    intuitivo.
13. No app Android, a página do episódio mostra o player da web (barra, engrenagem com "Copiar URL
    do stream") antes de abrir o player nativo, e o vídeo não deve começar sozinho.

## Decisões do usuário

- Filtro: opção A, trocar os nomes dentro do Filtrar ("PT-BR" vira "Dublado", "Japonês" vira
  "Legendado"), na web e no Android.
- O painel não deve esconder os botões da barra (o usuário mudou de ideia depois de comparar
  com a web).
- Remover da web "Copiar URL do stream (.m3u8)" e "Repetir vídeo".
- O player não tem botão de download, na web e no Android: baixar fica na página do episódio e
  na do anime.
- Velocidade até 10×.
- Web no computador: só os atalhos de mouse e teclado da lista ATALHOS (o toque no celular não
  muda), com código próprio e melhor, não uma cópia do script.
- O resto: "tome a melhor decisão possível".

## O que muda

### 1. A engrenagem não repete o que tem botão na barra

- Android: o cartão Qualidade só aparece quando a barra não mostra o botão de qualidade
  (largura abaixo de 540 dp). O cartão Áudio e Legendas só aparece quando a barra não mostra o
  botão "Áudio e legendas" (abaixo de 430 dp). Os dois limites ficam num lugar só
  (`PlayerBarButtons`), usado pela barra (`adjustResponsiveHud`) e pela engrenagem. Deitado, a
  engrenagem fica com Velocidade, Escala de Tela e as ações. Em pé, continua com os quatro.
- Web: a mesma regra. O botão "Áudio e legendas" da barra aparece sempre, então o cartão sai da
  engrenagem. O chip de qualidade da barra aparece a partir de 640 px (`hidden sm:inline-flex`),
  então o cartão Qualidade ganha `sm:hidden`, o mesmo limite pelo mesmo mecanismo.
- Isso desfaz a escolha de 06/12 (`f426632`) de mostrar Qualidade na engrenagem também no
  computador, porque a regra nova do usuário é não repetir. Vai destacado no relatório.

### 2. Menus do Android do tamanho da web, acima da barra

- Os menus ficam presos embaixo, logo acima dos botões da barra, como o menu da web: 52 dp do
  fim da tela (a fileira de botões ocupa 44 dp: botões de 34 dp e 10 dp de margem da barra; mais
  8 dp de folga). A barra de progresso pode ficar sob o menu à direita, como na web.
- Deitado: engrenagem, Qualidade, Velocidade, Escala e as telas de TV têm 344 dp de largura (a
  da web, `sm:w-[344px]`), ficam à direita com 8 dp de margem e têm a altura do conteúdo, até o
  espaço entre o topo (8 dp) e a barra. O painel Áudio e Legendas mantém a largura de hoje
  (até 420 dp e 60% da tela) e tem altura fixa: o menor entre 430 dp (o máximo da web) e esse
  espaço.
- Em pé: a folha continua na largura da tela menos 12 dp de cada lado, agora acima da barra.
  Altura do conteúdo até 75% da tela (e nunca passando do espaço acima da barra); o painel Áudio
  e Legendas usa essa altura máxima fixa, para não pular ao trocar de aba.

### 3. Sinal de rolagem

- A frase da web volta, fixa embaixo da lista do painel: "N servidores disponíveis · Role para
  ver mais" na aba Áudio e "N legendas disponíveis · Role para ver mais" na aba Legendas. N são
  os itens visíveis depois do filtro, como `visibleAudioCards` e `totalVisibleSubs` da web. Com
  1, singular. Estilo da web: 11sp, `#64748B`, centralizada.
- No Android ela aparece quando a lista não cabe, medida na tela, e não pela regra "mais de 4"
  da web: o painel tem alturas diferentes deitado e em pé.
- A barra de rolagem fica sempre visível em todos os menus (sem sumir depois de um instante),
  um pouco mais clara.

### 4. Filtro Dublado/Legendado (opção A)

- Em `buildAudioServerPanelModel`, o chip de filtro com a chave `PT` passa a se chamar
  "Dublado" e o com a chave `JP` "Legendado". As chaves e a lógica de filtro não mudam: `PT` são
  os servidores dublados e as faixas em português; `JP` são os legendados e as faixas em
  japonês. Multi-áudio com as duas faixas entra nos dois.
- O grupo continua "Idioma", como nos sites de anime ("Idioma: Dublado / Legendado").
- Os filtros da aba Legendas continuam com nomes de idioma, porque lá "PT-BR" é a língua da
  legenda.

### 5. Nome do botão da barra

- Quando o áudio não é conhecido, o botão mostrava "Áudio". Passa a mostrar "Áudio e legendas"
  (o nome do painel e o `aria-label`), na web e no Android. Com o áudio conhecido, continua a
  etiqueta curta (DUB, LEG, PT-BR, JP, MULTI), como hoje. A faixa "Ativo" e o resto dos menus
  não mudam: só o botão. A dica do botão fica "Áudio e legendas" sozinha quando o áudio não é
  conhecido, em vez de "Áudio e legendas (Áudio e legendas)".
- Android: a etiqueta curta depende só do servidor e da faixa de áudio. Enquanto o modelo foi
  feito para o mesmo servidor e a mesma faixa de áudio, o botão continua com ela, mesmo que a
  legenda ou a qualidade tenham mudado e o modelo novo ainda não tenha chegado. Assim o botão não
  pisca entre "DUB" e o nome longo a cada troca de legenda (minha decisão).

### 6. Trocar sozinho quando a troca de servidor falha (Android)

- Hoje, ao escolher um servidor no menu, se o site responde com erro (ex.: HTTP 403), o player
  mostra o erro e para. A troca automática só existe para falhas durante a reprodução. Já era
  assim antes desta branch.
- Agora: tenta o mesmo servidor mais uma vez, depois de meio segundo (o 403 do teste era
  passageiro). Se falhar de novo, marca o servidor como falho, avisa ("X indisponível agora.
  Procurando outro servidor.") e usa a mesma troca automática da falha de reprodução
  (`triggerBestServerFailover`) com os servidores que sobram. O erro só aparece se não sobrar
  nenhum.
- A troca automática prefere o áudio do servidor que o usuário escolheu (quem pediu um
  legendado continua no legendado), e não o do servidor que tocava antes. Hoje ela olha o
  servidor que tocava, porque a escolha só vira "o servidor ativo" quando dá certo.

### 7. Nenhum download dentro do player; engrenagem da web sem "Repetir vídeo"

- O usuário esclareceu: o player não deve ter botão de download, nem na web nem no Android,
  porque baixar já existe na página do episódio e na página do anime.
- Android: o player nativo já não tem botão de download (conferido). Nada muda.
- Web: sai o botão "Copiar URL do stream (.m3u8)", que em servidor MP4 aparecia como "Baixar
  vídeo (MP4)" e no app abria o download: é o mesmo botão, o único caminho de download dentro do
  player. Sai também o `onStartOfflineDownload` que a página do episódio passava ao player só
  para esse botão. Os botões Baixar da página do episódio e da página do anime ficam.
- Sai o "Repetir vídeo", com o estado `loop` que só ele usava.
- "Salvar quadro (PNG)" e "Reiniciar do início" ficam.

### 8. Velocidade até 10×, a mesma lista na web e no Android

- Hoje as listas são diferentes: a web tem 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3 e 4; o
  Android tem 0.5, 0.75, 1, 1.25, 1.5 e 2.
- As duas passam a ter a lista do script do usuário, que também é a do Ctrl + roda (seção 9):
  0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9 e 10 (18 opções).
- A grade passa de 3 para 4 colunas, na web e no Android: 5 linhas. No celular deitado cabe sem
  rolar no menu novo acima da barra (5 linhas de 44 dp e o cabeçalho dão menos que os 300 dp que
  sobram).
- Acima de 4× o navegador costuma tirar o som, e o vídeo pode travar esperando carregar: é
  limite do navegador e da rede, não do app. O LibVLC aceita até 32×.
- Uma lista só no TypeScript (`PLAYER_SPEED_OPTIONS`) e uma no Java (`PlayerSpeeds.OPTIONS`), com
  um teste que lê o Java e confere que são iguais.

### 9. Atalhos de mouse e teclado da web no computador

- Vale só para a web no computador (`isDesktopShortcutsEnabled()`, e no mouse só para ponteiro
  de mouse). O toque no celular não muda: toque duplo nas laterais ±5 s e segurar 2×.
- O comportamento é exatamente a lista ATALHOS do script do usuário. O código é próprio: regras
  pequenas, tipadas e testadas em `src/lib/playerShortcuts.ts` (que tecla vira qual ação, a roda
  em passos, o aviso que soma os passos, qual legenda o C liga), e o player só liga os eventos a
  elas.

Teclado (fora de campos de texto):
- ←/→: volta/avança 5 s. Alt + ←/→: 1 minuto. Ctrl + ←/→: pausa e anda 1 quadro (24000/1001
  quadros por segundo).
- Cmd (⌘) nunca é atalho. Ctrl e Alt só valem com ←/→, um de cada vez e sem Shift; com outra
  tecla o atalho é do navegador (Ctrl + F continua buscando na página).
- Avançar/voltar não mostra a barra de controles, só um aviso rápido no topo, por 1,4 s, que soma
  os passos seguidos na mesma direção e do mesmo tipo: "+5 s", "+10 s", "+1 min 5 s", "−2
  quadros". Mudar de direção ou de tipo, ou o aviso sumir, recomeça a soma.
- ↑/↓: volume ±5 % (↑ tira o mudo), com o aviso "Volume 55%" e a barra visível.
- Espaço: toque = play/pause, ao soltar. Segurar 300 ms com o vídeo tocando = 2× enquanto a tecla
  estiver pressionada; soltar volta à velocidade escolhida e não pausa.
- F tela cheia · M mudo · C legendas. O C liga a última legenda usada, senão a padrão, senão a
  primeira; sem legendas abre o painel Áudio e Legendas na aba Legendas, onde dá para carregar um
  arquivo. Segurar F, M ou C não fica alternando; segurar ←/→ ou ↑/↓ repete.
- Esc: fecha o menu aberto; sem menu, sai da tela cheia.
- Saem: K (play/pause) e Cmd + ←/→ no Mac.

Mouse, só sobre o vídeo (não sobre botões, barra ou menus):
- Clique: play/pause, depois de 220 ms para saber se é duplo clique. Duplo clique: tela cheia. Com
  um menu aberto, o clique só fecha o menu.
- Clicar e segurar 300 ms com o vídeo tocando: 2× enquanto o botão estiver pressionado; soltar
  não pausa. O 2× do mouse e o do Espaço só acabam quando os dois soltarem.
- Botão direito + roda: volume ±5 % por passo. O menu do botão direito não abre depois desse gesto
  (Windows, onde ele abre ao soltar) nem ao apertar o botão direito sobre o vídeo (Linux e macOS,
  onde ele abre ao apertar).
- Ctrl + roda: a velocidade anda pela lista da seção 8 (0,25× a 10×), sem zoom na página, com o
  aviso "1.5×" ou "Normal". Cada vídeo começa em 1× (já é assim).
- Ctrl + clique esquerdo: velocidade de volta a 1×, sem play/pause.
- Shift + roda: volta/avança 5 s, com o mesmo aviso somado do teclado.
- Roda sozinha: rola a página, como hoje.
- Roda para cima = mais (avança, mais volume, mais rápido). Um "clique" de roda comum vale um
  passo; no touchpad os movimentos pequenos somam até 50 px; parar 300 ms ou mudar de direção
  zera a soma. Roda em linhas (Firefox) ou páginas vira pixels.
- Saem no mouse: o duplo clique nas laterais para ±5 s e o clique nas laterais que mostrava ou
  escondia a barra.
- Melhorias sobre o script (minha decisão): as regras são funções puras com testes; o aviso de
  tempo usa o mesmo lugar do aviso de 2×; o Espaço só vira 2× com o vídeo tocando (pausado, segurar
  vale como toque); arrastar um arquivo de legenda para o player continua (não é atalho).

### 10. Aviso de gestos e atalhos mais claro, certo para cada aparelho

- Hoje é uma linha com abreviações, e a versão de toque aparece em qualquer Android, mas brilho e
  volume só existem no player do app.
- Passa a ser o componente `PlayerGesturesHint`, com três versões:
  - App Android: um desenho da tela do player dividido ao meio. Metade esquerda: "Deslize ↕
    Brilho" e "Dois toques −5 s". Metade direita: "Deslize ↕ Volume" e "Dois toques +5 s".
    Embaixo: "Segure o dedo na tela: 2× enquanto segurar · Toques seguidos somam 5 s".
  - Navegador com toque (Android, iPhone): o mesmo desenho só com os dois toques e o segurar.
  - Computador: "Atalhos do player" com os mais usados numa linha (Espaço, ← →, F) e "Ver todos",
    que abre a lista completa da seção 9 em dois grupos, Teclado e Mouse, com as teclas desenhadas
    como teclas. E a linha da legenda: arrastar um arquivo .ass, .srt ou .vtt para o player.
- Toque é: app Android, navegador Android, ou `(hover: none) and (pointer: coarse)`.

### 11. No app Android, a página mostra só a capa e o play

- Hoje, antes de abrir o player nativo, a página mostra a barra do player da web (tempo, +85s,
  Áudio e legendas, transmitir, engrenagem, tela cheia), e a engrenagem abre o menu da web, com
  opções que o player nativo não tem ("Copiar URL do stream"). Tocar em qualquer lugar do vídeo,
  na barra de progresso, no +85s ou nos botões de ±5 s abre o player nativo.
- Passa a ser uma tela de início (`NativePlayerStartCard`): a capa do episódio, o botão de play no
  meio com o texto embaixo ("Continuar de 1:57" com progresso salvo, senão "Assistir"), "Assistir
  do início" quando há progresso, e uma barra fina com o quanto já foi visto. Sem barra de
  controles, engrenagem, painéis, gestos ou atalhos da web.
- Nada começa sozinho: o player nativo só abre com o toque no play ou em "Assistir do início".
  Tocar na capa fora dos botões não faz nada, para não abrir sem querer ao rolar a página.
- Carregando: "Carregando episódio..."; abrindo: "Abrindo player..."; erro: a mensagem e "Tentar
  novamente", como hoje.
- Servidor, áudio, legenda, qualidade e episódio continuam escolhidos na página (lista de
  servidores, botões de episódio) e dentro do player nativo.

## Fora

- Seletor visível "Dublado | Legendado" no topo do painel (opção B, recusada).
- Troca automática no carregamento de episódio: lá o resolvedor já tenta todos os servidores.
- Gestos de toque do celular (web e app): não mudam.
- Abrir o player nativo sozinho ao entrar na página.

## Abordagens consideradas

- Filtro: A, renomear dentro do Filtrar (escolhida pelo usuário), contra B, seletor visível no
  topo da aba Áudio.
- Rolagem: a frase da web com a barra sempre visível (escolhida), contra uma pílula flutuante
  "Role para ver mais" sobre a lista (não é a da web), contra só a barra sempre visível (fraca:
  foi o que o usuário não viu).
- Engrenagem: decidir pela largura com os mesmos limites da barra (escolhida), contra ler a
  visibilidade dos botões (depende da ordem das atualizações ao girar).
- Posição: menus presos acima da barra com a largura da web (escolhida), contra o painel lateral
  de altura toda (cobre os botões, rejeitado pelo usuário), contra parar acima da barra de
  progresso (mais 20 dp perdidos no painel de faixas, sem ganho que a web tenha).
- Falha na troca: tentar de novo e depois trocar (escolhida), contra trocar direto (perde o
  servidor escolhido por um erro passageiro), contra só tentar de novo (não resolve servidor
  realmente fora do ar).
- Atalhos: regras puras testadas ligadas ao player (escolhida), contra copiar o script (o usuário
  pediu código melhor; o script mexe direto no DOM e não tem testes).
- Aviso de gestos: desenho da tela dividida ao meio (escolhido, os gestos dependem do lado),
  contra uma lista com ícones (mais longa e sem o "onde").
- Android antes do play: tela de início só com capa e play (escolhida), contra esconder só a
  engrenagem (continuava parecendo o player da web), contra abrir o player nativo ao entrar
  (o usuário não quer que comece sozinho).

## Testes

- Vitest/node: rótulos "Dublado" e "Legendado" nos filtros do painel de áudio, no modelo nativo
  e no da web; rótulo do botão; `PlayerSettingsMenu` sem o cartão Áudio e Legendas, com
  Qualidade `sm:hidden`, sem "Repetir vídeo" e sem "Copiar URL do stream".
- JUnit: os limites da barra; a engrenagem sem os cartões nas larguras certas; a posição e o
  tamanho dos menus; o texto da frase de rolagem.
- Node (leitura do código): a Activity usa os limites compartilhados; o layout tem a frase e
  `fadeScrollbars="false"`; a troca manual tenta de novo e chama a troca automática.
- Velocidade: a lista do TypeScript, a engrenagem da web mostrando "10×" em 4 colunas, a lista
  do Java igual à do TypeScript.
- Atalhos: as regras puras (teclas com e sem modificadores, repetição, roda em passos, soma do
  aviso, legenda do C, velocidade) e o player respondendo a teclado, clique, duplo clique, segurar
  e roda num teste de componente.
- Aviso: as três versões do `PlayerGesturesHint`.
- Android: `NativePlayerStartCard` (textos, botões, barra) e o player no modo nativo sem barra
  nem engrenagem e sem abrir o player nativo sozinho.
- Uma renderização Robolectric temporária, não commitada, para ver os menus, a frase e a barra.
