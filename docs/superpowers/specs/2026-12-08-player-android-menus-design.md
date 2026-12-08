# Menus novos no player do Android

Data: 2026-12-08 · Status: aprovado em 08/12

## Por quê

Em 06/12 o player da web ganhou menus novos (`PlayerSettingsMenu.tsx`, `PlayerTracksPanel.tsx`
e `playerQualityMenu.ts`, nos commits `eef5fb8` e `f426632`). No app Android o vídeo toca numa
tela nativa à parte (`VlcPlayerActivity.java`), com menus montados à mão em Java, e nada disso
chegou lá. O player do Android deve mostrar os mesmos menus, e mudanças futuras nas regras
desses menus devem valer nos dois lados sem reescrever nada.

## Como está hoje

- Web: o `AnimePlayer.tsx` toca o vídeo e monta os menus com `episodeServers.ts` e
  `playerQualityMenu.ts`.
- Android: o `AnimePlayer.tsx` só abre o `VlcPlayerActivity` (`playWithNativeVlc`,
  `AnimePlayer.tsx:1487`). Os menus nativos (`renderSettingsTab`, `VlcPlayerActivity.java:3890`)
  são linhas de texto com ✓. A engrenagem tem Servidor, Velocidade, Áudio (faixas do LibVLC e
  saída de áudio), Escala de Tela e Girar Tela. Qualidade e Legendas abrem pelos botões da barra
  inferior.
- O player nativo abre deitado (`SCREEN_ORIENTATION_SENSOR_LANDSCAPE`,
  `VlcPlayerActivity.java:586`) e só fica em pé quando a pessoa toca em "Girar Tela"
  (`toggleOrientation`). O menu é um cartão de 290 dp no canto inferior direito
  (`vlc_settings_card` em `activity_vlc_player.xml`), com uma lista que rola.
- A lista de servidores no Android já vem do JavaScript. Ele manda servidores para o player
  aberto (`updateNativeVlcServerOptions`, `App.tsx:2775`) e manda de novo quando o episódio muda
  dentro do player (`App.tsx:3171`). Desses servidores, o Java guarda só `nume`, `label`,
  `embedUrl` e `providerKind` (`VlcPlayerActivity.java:939`).
- O que está tocando, só o Java sabe: servidor ativo, qualidades do servidor, faixas de áudio e
  legenda do LibVLC, legenda local. O Java também troca de servidor sozinho
  (`switchServerInFullscreen` e o failover em `triggerBestServerFailover`) e resolve o embed por
  conta própria.
- Os dados de abertura vão nos extras do Intent (`NativeVlcPlayerPlugin.play`), incluindo
  streams, lista de episódios e servidores.
- Já existe regra escrita duas vezes que divergiu: a detecção de dublado/legendado
  (`inferServerOptionAudioTag`, `VlcPlayerActivity.java:2170`, contra
  `inferPlayerOptionAudioType`, `episodeServers.ts:97`).

## Objetivos

- Os menus do player do Android mostram o mesmo conteúdo dos menus da web, com o mesmo visual,
  e funcionam bem com o celular deitado, que é como o player abre.
- As regras (nomes de servidor, etiquetas de áudio, selos de qualidade, filtros, ordem, tipos de
  legenda) ficam só no JavaScript.
- Uma interface só: os menus de hoje saem do código. O player continua funcionando sem o
  JavaScript: o menu novo aparece numa versão simples, com o que o próprio player sabe.
- Pesar pouco no celular: nenhuma página web nova dentro do player.

## O que entra

**Menu da engrenagem**, em cartões com ícone, resumo e etiqueta, como na web:

- Qualidade: resumo ("Resolução única do servidor" ou "Resolução manual") e etiqueta laranja com
  a qualidade ativa.
- Áudio e Legendas: servidor ativo no resumo e etiqueta de áudio colorida (DUB verde, LEG azul,
  Multi âmbar).
- Velocidade e Escala de Tela com etiqueta, laranja quando fora do padrão.
- Bloco de ações: "Reiniciar do início" (quando a posição passou de 3 s) e "Girar tela", que só
  existe no Android.

**Qualidade**: cada opção com o rótulo e o selo 4K, 2K, Full HD, HD ou SD. Quando o servidor tem
uma qualidade só, aparece uma linha sem toque, com "Qualidade única disponível neste servidor".

**Painel "Áudio e Legendas"**, no lugar das abas Servidores, Áudio e Legendas de hoje:

- Faixa "Ativo: servidor · áudio · Leg: legenda".
- Abas "Áudio (N)" e "Legendas (M)".
- Áudio: botão Filtrar com categorias (Idioma, Qualidade, Fonte, Tipo) e a opção "Combinar
  filtros"; ordenação por maior qualidade, menor qualidade e, quando há torrents, mais seeds.
  Cartões com nome, linha de detalhes, saúde dos seeds e escolha de áudio num toque ("Escolha o
  áudio (1 clique)", "+N áudios"). Servidor indisponível aparece como "Indisponível agora", e o
  cartão Offline vem primeiro.
- Legendas: filtro; grupo do português primeiro e depois as demais; selos de tipo (Completa,
  Placas / Sinais, SDH) e de formato (ASS, SRT, VTT); linha de detalhe; item "Desativadas".
  Como na web, a lista mostra as legendas do servidor que está tocando (o
  `buildSubtitlePanelModel` não lista legendas de outros servidores).
- No fim de cada aba ficam os itens que só o Android tem: "Saída de áudio" em Áudio e "Carregar
  legenda local" em Legendas.

**Escala de Tela**: cada modo com a descrição da web.

**Botão "Áudio e legendas" na barra**, no lugar do botão de legendas, igual ao da web (detalhes
em Telas).

## Fora do escopo

- A aba "Transmitir para TV" dentro do player. Fica para um segundo projeto, depois deste.
- Ajustes de estilo da legenda (atraso, tamanho, cor). Existem na web desde 27/11 e nunca
  existiram no Android; é outro recurso.
- Ações que a web tem e o player nativo não: repetir vídeo, salvar quadro, baixar ou copiar o
  stream.
- Barra inferior, gaveta de episódios e gestos: sem mudança, fora o botão de legendas, que vira
  o "Áudio e legendas" da web.
- A regra de áudio do failover (`inferServerOptionAudioTag`) fica como está.
- O painel da web com o celular deitado em tela cheia. A medição em Telas mostra que lá a lista
  também some; é outra tarefa.

## Nada pode piorar

- Abrir o player, tocar, trocar servidor ou qualidade e o failover nunca esperam pelo
  JavaScript.
- Nada novo nos extras do Intent. O Android limita o tamanho do Intent (cerca de 1 MB por
  transação), e a lista inteira de episódios da série já vai por ele.
- Comportamentos do player nativo protegidos por testes continuam iguais: seek, superfície do
  vídeo, tela apagada, rótulos das faixas.
- Se o JavaScript não responder, o menu novo funciona na versão simples, com tudo o que os
  menus de hoje mostram.

## Abordagens

- A, descartada: reescrever as regras em Java. Duplica o `episodeServers.ts` (quase 2.000
  linhas, mais de 1.000 de testes), e toda mudança teria de ser feita duas vezes. O Java também
  não recebe os dados de áudio, qualidade e torrent dos servidores.
- **B, escolhida em 08/12: o JavaScript monta o conteúdo dos menus e o Java desenha.** As
  regras ficam num lugar só. O desenho existe duas vezes, em React e em Java: quando o visual
  da web mudar, o Java tem de mudar também. É a mais leve no celular: os menus nativos quase não
  gastam memória, e as contas rodam na página do app, que já está aberta. Detalhes em Design.
- C, descartada: abrir os próprios componentes React numa WebView transparente sobre o vídeo.
  Regras e desenho seriam um código só. Custa uma segunda página web dentro do player. Medido
  num navegador de computador simulando celular: 2,5 a 2,7 MB de memória de JavaScript, e a
  primeira abertura leva de 0,10 a 0,17 s, chegando a 0,45 a 0,68 s com o processador 6 vezes
  mais lento. Também exigiria ligar botão voltar, toques e tela cheia entre as duas camadas.
- D, descartada: passar a interface inteira do player para React. As correções do LibVLC
  (seek, áudio que some, tela preta, tela apagada) estão na tela nativa, e a barra de progresso
  seria redesenhada sobre o vídeo o tempo todo.

## Design

### Conversa entre os dois lados

1. **Java → JavaScript: estado do player.** Evento novo do plugin `NativeVlcPlayer`, enviado ao
   abrir e sempre que algo abaixo muda. Leva:
   - URL do episódio e um número de revisão, que o Java aumenta a cada envio;
   - a lista de servidores que o Java tem (`nume`, `label`, `embedUrl`, `providerKind`), o
     servidor ativo e os que falharam. O Java também busca servidores sozinho
     (`fetchEpisodeServerOptions`), e nenhum servidor que ele tem pode sumir do menu;
   - qualidades do servidor ativo (rótulos), a ativa e a altura detectada do vídeo;
   - faixas de áudio e de legenda do LibVLC, sem a faixa "Desativar", e quais estão ativas. Cada
     faixa leva id, o rótulo que o Java mostra hoje, o código de idioma quando o LibVLC informa,
     o rótulo original da legenda externa e se é legenda local. O formato (ASS, SRT, VTT) não vem
     do Java, que não o conhece de um jeito confiável: como na web, sai dos dados de legenda do
     servidor, achados por esse rótulo;
   - a seleção pendente: o idioma de áudio pedido ao trocar de servidor por um chip de áudio.
     Ela vale só para o servidor pedido; se o failover trocar para outro, o Java a descarta.
2. **JavaScript: módulo novo** (por exemplo `src/lib/nativePlayerMenu.ts`). Ele guarda os
   servidores de cada episódio e o `fallbackAudio` do episódio (o mesmo que o `AnimePlayer`
   recebe). Entram os servidores do episódio aberto por `playWithNativeVlc`, os que hoje vão por
   `updateNativeVlcServerOptions` (inclusive os que chegam depois de trocar de episódio) e os que
   vierem na lista do Java, juntados pelo mesmo critério de duplicata que a web já usa
   (`canonicalizeServerOptionKey`). Para um episódio aberto pela gaveta do player, o
   `fallbackAudio` sai da regra de `EpisodeWorkspace.tsx:2092` (tipo do episódio na lista da
   série, depois o tipo da série, depois a inferência pelos metadados), que passa para `src/lib`
   e é usada nos dois lugares. A cada estado recebido, o módulo monta o modelo com as funções
   que a web já usa: `groupEpisodeServersByAudio`, `buildAudioServerPanelModel`,
   `buildSubtitlePanelModel`, `buildActiveTrackContextSummary`, `formatCompactAudioBarLabel`,
   `buildPlayerQualityMenuModel`, `groupTrackFilterChipsByCategory` e `sortAudioServerCards`. A
   montagem é uma função pura, que dá para testar sem o Android. O ouvinte fica junto do ouvinte
   de `episodeChanged` em `App.tsx`, que vive enquanto o player estiver aberto.
3. **JavaScript → Java: o modelo.** Método novo do plugin, com URL do episódio, a revisão do
   estado que gerou o modelo e o modelo. Vai direto para a tela aberta, como
   `mergeExternalServerOptions` faz hoje, sem passar pelo Intent. O JavaScript manda os
   servidores (como hoje) antes do modelo que os cita.
4. **Como o Java junta o modelo com o que ele sabe.** Não há espera nem troca de interface.
   - O que existe e o que está ativo vêm sempre do Java, que é quem está tocando: servidores,
     qualidades, faixas e quais estão ativos. O modelo só acrescenta detalhes aos itens que
     conhece, achados pelo `nume` do servidor, pelo índice da stream e pelo id da faixa.
   - Item que o Java tem e o modelo ainda não conhece aparece na versão simples (nome e marca de
     ativo), no fim da lista. Item do modelo que aponta para servidor ou faixa que o Java não tem
     mais não aparece.
   - Sem modelo do episódio aberto (nos primeiros instantes, logo depois de trocar de episódio
     ou se o JavaScript falhar), tudo aparece na versão simples: cartões com o nome, sem selos,
     etiquetas coloridas, filtros, ordenação nem chips de áudio de outros servidores. É o mesmo
     conteúdo que os menus de hoje mostram, no desenho novo.
   - Textos que dependem do que está ativo (faixa "Ativo", resumos da engrenagem, etiqueta do
     botão da barra) vêm no modelo junto com os ids ativos para os quais foram montados. Se o
     ativo mudou desde então, o Java mostra a versão simples desses textos até chegar o modelo
     novo.
   - O Java descarta modelo de outro episódio, que não consiga ler ou mais antigo que o último
     que recebeu. Se o menu estiver aberto, redesenha com o modelo novo.
   - Essa regra fica numa classe Java simples, com teste JUnit em `android/app/src/test`.

### Regras que hoje estão dentro dos componentes

Algumas regras e textos derivados dos dados estão dentro de `PlayerSettingsMenu.tsx` e
`PlayerTracksPanel.tsx`, não em `src/lib`: a cor da etiqueta de áudio (`getAudioPillClasses`),
as descrições da escala (`VIDEO_SCALE_DESCRIPTIONS`), os nomes e descrições dos modos de
ordenação e o resumo da Qualidade ("Resolução única do servidor", "Resolução manual"). Elas
passam para `src/lib` e são usadas pelos componentes da web e pelo modelo do Android. As classes
do Tailwind continuam nos componentes; o modelo leva só o nome da cor, e o Java converte o nome
em cor. Textos fixos da interface (títulos, "Filtrar", "Combinar filtros", "Escolha o áudio (1
clique)") ficam escritos no Java.

### O que o modelo traz pronto

- Textos e etiquetas já formatados, com a cor dada por nome (`emerald`, `sky`, `amber`, `rose`,
  `violet`, `slate`).
- Menu principal: resumo e etiqueta de Qualidade e de Áudio e Legendas (a mesma etiqueta curta
  vai no botão da barra); modos de escala com id, nome e descrição.
- Qualidade: opções com índice da stream, rótulo, selo e se está ativa; e se é qualidade única.
- Áudio: cartões completos (com `filterKeys`); filtros com contagem e a categoria de cada um; a
  ordem dos cartões já calculada para cada modo de ordenação; se mostra o filtro, se mostra a
  ordenação e se ela é lista ou alternância; para cada cartão e chip de áudio, o que fazer ao
  tocar: selecionar a faixa do LibVLC pelo id (no servidor que está tocando), trocar de servidor
  ou trocar pedindo um idioma de áudio. As faixas de áudio do LibVLC entram como as faixas
  embutidas da web (`embeddedAudioTracks` em `buildAudioServerPanelModel`), inclusive na lista
  simples que aparece quando não há cartões.
- Legendas: itens do português e demais, filtros com categoria e, para cada item, o id da faixa
  do LibVLC a selecionar. O item "Desativadas" é desenhado pelo Java.
- Seleção a aplicar: quando o estado traz uma seleção pendente e as faixas do novo servidor já
  chegaram, o modelo diz qual id selecionar. O Java aplica uma vez e limpa a pendência. A
  comparação de idiomas fica no JavaScript.

### O que fica no Java

- Desenhar tudo: cartões, etiquetas, chips, menus de filtro e de ordenação, com ícones novos em
  vetor.
- Estado de tela: aba aberta, filtros marcados, "Combinar filtros", modo de ordenação, cartões
  expandidos. Como na web, ele zera ao fechar o painel, e filtros que deixam de existir num
  modelo novo são descartados. Filtrar é genérico: E entre categorias, OU dentro da mesma
  categoria. Ordenar é usar a ordem que veio pronta. O rótulo do botão Filtrar ("PT-BR + 1080p",
  "3 filtros") é a única regra pequena copiada para o Java.
- Ações: trocar servidor, qualidade, áudio e legenda continuam como hoje. O Java guarda a
  seleção pendente e a manda no estado.
- A versão simples de cada item, com os dados que o Java já tem (item 4).
- Os menus de hoje de Servidor, Áudio, Legendas, Qualidade, Velocidade e Escala saem do código.
  A aba "Transmitir para TV" continua como está até o segundo projeto.

### Telas

- O player abre deitado, então o arranjo deitado é o principal. Medido com os componentes da web
  a 800×360 (um celular comum deitado): na altura que o menu tem na web em tela cheia (62% da
  tela, 223 px), a lista do painel Áudio e Legendas fica com 0 px; mesmo com a tela toda, sobram
  de 100 a 152 px, porque cabeçalho, faixa "Ativo", abas e barra de filtro ficam fixos. Por isso
  o Android não copia esse arranjo.
- Deitado: o menu abre como painel lateral à direita, com a altura toda da tela e margens
  pequenas, com até uns 420 dp de largura e no máximo 60% da largura da tela. Tocar fora fecha,
  como hoje.
- Em pé (depois de "Girar Tela"): o menu abre por baixo, na largura toda com margens, com até
  75% da altura, como a web faz no celular.
- No painel Áudio e Legendas, só a primeira linha fica fixa: voltar, abas "Áudio (N)" e
  "Legendas (M)" e fechar. Faixa "Ativo", filtro e ordenação ficam no topo da lista e rolam com
  ela. Assim a parte que rola ocupa toda a altura abaixo dessa linha (cerca de 280 dp a 800×360)
  e o começo da lista aparece ao abrir.
- Engrenagem: os quatro cartões (Qualidade, Áudio e Legendas, Velocidade, Escala de Tela)
  aparecem sem rolar a 800×360 dp; as ações ficam abaixo e rolam se faltar espaço.
- Ao girar com o menu aberto, ele continua aberto (como hoje) e passa para o arranjo da nova
  orientação.
- Vindo da engrenagem, o painel tem seta de voltar; aberto pelos botões da barra, não tem, como
  na web.
- O botão de legendas da barra (`vlc_btn_tracks`) vira o "Áudio e legendas" da web: ícone de
  idiomas e, com a tela a partir de 640 dp de largura, a etiqueta curta do áudio ativo ao lado
  (PT-BR, JP, DUB, LEG, MULTI; "Áudio" na versão simples). Abre o painel na aba Áudio. Fica
  laranja quando há legenda ligada e destacado enquanto o painel está aberto, como na web.
- Abaixo de 430 dp de largura (celular em pé), esse botão continua escondido como hoje, porque a
  barra não tem espaço; o painel continua na engrenagem.
- O botão de qualidade da barra abre Qualidade.
- Cores e medidas seguem a web: cartão `#11151E`, cartão ativo `#161B26` com borda `#F97316`,
  bordas brancas a 9%, texto secundário `#94A3B8`, laranjas `#F97316`, `#FB923C` e `#FDBA74`.

## Outras decisões

- O menu da engrenagem passa a ter Qualidade e Áudio e Legendas, como na web; os botões da barra
  continuam como atalhos. O teste de 29/11 que proíbe isso (`src/lib/nativeVlcPlayer.test.ts:395`)
  muda junto.
- O botão da barra fica igual ao "Áudio e legendas" da web (`AnimePlayer.tsx:3533`), que abre
  na aba Áudio. O mesmo teste de 29/11 exige que o botão do Android abra em Legendas
  (`src/lib/nativeVlcPlayer.test.ts:398`) e também muda.
- Compilação: este ambiente tem JDK 21 e acesso aos servidores do Android SDK e do Gradle. O SDK
  é instalado aqui para compilar o APK e para o hook de pre-push, que bloqueia push com mudança
  em `android/` sem SDK.
- Aqui não roda emulador Android. O APK de debug é testado no celular do usuário.

## Fica a critério de quem implementa

- Nomes do evento, do método, do módulo e dos campos do modelo.
- Como dividir o `VlcPlayerActivity.java` (por exemplo, classes separadas para desenhar os
  menus).
- Os ícones em vetor (os da web vêm do lucide).
- Margens, largura exata do painel e espaçamentos, dentro das metas de Telas.
- Como o menu de filtro abre (dentro do painel ou numa janela por cima) e as animações.
- Quando reenviar o estado (por exemplo, juntar mudanças seguidas num envio só).
- Como a versão simples mostra cada item, desde que use os mesmos cartões do desenho novo.

## Como saber que funcionou

- Vitest: para as mesmas entradas, a função que monta o modelo produz os mesmos cartões,
  filtros, rótulos e ordens que a web mostra; a seleção pendente resolve o id certo; o
  `fallbackAudio` de um episódio aberto pela gaveta sai igual ao da página do episódio; o
  resultado é JSON puro.
- JUnit: a regra do item 4 (item sem detalhe aparece simples e no fim; item que aponta para o
  que sumiu não aparece; o ativo vem do Java; textos de ativo ficam simples quando o ativo
  mudou; modelo antigo ou de outro episódio é descartado).
- Guarda estática, no estilo de `androidBuildGuard.test.ts`: as chaves que o Java lê existem no
  tipo TypeScript do modelo, e os nomes do evento e do método batem nos dois lados.
- O teste da linha 395 atualizado para a estrutura nova; os demais testes do player nativo
  passando.
- O APK compila (`./gradlew assembleDebug`).
- No celular, com o APK de debug, deitado: um episódio com vários servidores (DUB, LEG,
  multi-áudio, torrent); o botão "Áudio e legendas" da barra mostra a etiqueta do áudio e abre
  na aba Áudio; a lista aparece ao abrir o painel; os quatro cartões da engrenagem aparecem sem
  rolar; filtrar, combinar filtros e ordenar; trocar de servidor por um chip de áudio; trocar
  de episódio dentro do player e ver o menu atualizado.
  Depois, "Girar Tela" com o menu aberto e repetir em pé.
- No APK de debug, uma opção que ignora o modelo, para conferir a versão simples no celular.
