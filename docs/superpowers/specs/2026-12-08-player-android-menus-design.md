# Menus novos no player do Android

Data: 2026-12-08 · Status: aguardando aprovação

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

- Os menus do player do Android mostram o mesmo conteúdo dos menus da web, com o mesmo visual.
- As regras (nomes de servidor, etiquetas de áudio, selos de qualidade, filtros, ordem, tipos de
  legenda) ficam só no JavaScript.
- O player continua funcionando sem o JavaScript: se o modelo não chegar, aparecem os menus de
  hoje.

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
  Tocar numa legenda de outro servidor troca de servidor e já seleciona essa legenda.
- No fim de cada aba ficam os itens que só o Android tem: "Saída de áudio" em Áudio e "Carregar
  legenda local" em Legendas.

**Escala de Tela**: cada modo com a descrição da web.

## Fora do escopo

- A aba "Transmitir para TV" dentro do player. Fica para um segundo projeto, depois deste.
- Ajustes de estilo da legenda (atraso, tamanho, cor). Existem na web desde 27/11 e nunca
  existiram no Android; é outro recurso.
- Ações que a web tem e o player nativo não: repetir vídeo, salvar quadro, baixar ou copiar o
  stream.
- Barra inferior, gaveta de episódios e gestos: sem mudança.
- A regra de áudio do failover (`inferServerOptionAudioTag`) fica como está.

## Nada pode piorar

- Abrir o player, tocar, trocar servidor ou qualidade e o failover nunca esperam pelo
  JavaScript.
- Nada novo nos extras do Intent. O Android limita o tamanho do Intent (cerca de 1 MB por
  transação), e a lista inteira de episódios da série já vai por ele.
- Comportamentos do player nativo protegidos por testes continuam iguais: seek, superfície do
  vídeo, tela apagada, rótulos das faixas.
- Se o JavaScript não responder, aparecem os menus de hoje.

## Abordagens

- A, descartada: reescrever as regras em Java. Duplica o `episodeServers.ts` (quase 2.000
  linhas, mais de 1.000 de testes), e toda mudança teria de ser feita duas vezes. O Java também
  não recebe os dados de áudio, qualidade e torrent dos servidores.
- **B, escolhida: o JavaScript monta o conteúdo dos menus e o Java desenha.** Detalhes em Design.
- C, descartada: abrir os menus React numa WebView transparente sobre o vídeo. Reaproveitaria
  tudo, mas cria uma estrutura nova num player de 6.320 linhas: segunda WebView, comunicação a
  cada toque, botão voltar, tela cheia, gestos e memória em aparelhos fracos.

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
     o formato e se é legenda local;
   - a seleção pendente: o idioma de áudio ou a legenda pedidos ao trocar de servidor. Ela vale
     só para o servidor pedido; se o failover trocar para outro, o Java a descarta.
2. **JavaScript: módulo novo** (por exemplo `src/lib/nativePlayerMenu.ts`). Ele guarda os
   servidores de cada episódio e o `fallbackAudio` do episódio (o mesmo que o `AnimePlayer`
   recebe). Entram os servidores do episódio aberto por `playWithNativeVlc`, os que hoje vão por
   `updateNativeVlcServerOptions` (inclusive os que chegam depois de trocar de episódio) e os que
   vierem na lista do Java, juntados pelo mesmo critério de duplicata que a web já usa
   (`canonicalizeServerOptionKey`). A cada estado recebido, monta o modelo com as funções que a
   web já usa: `groupEpisodeServersByAudio`, `buildAudioServerPanelModel`,
   `buildSubtitlePanelModel`, `buildActiveTrackContextSummary`, `formatCompactAudioBarLabel`,
   `buildPlayerQualityMenuModel`, `groupTrackFilterChipsByCategory` e `sortAudioServerCards`. A
   montagem é uma função pura, que dá para testar sem o Android. O ouvinte fica junto do ouvinte
   de `episodeChanged` em `App.tsx`, que vive enquanto o player estiver aberto.
3. **JavaScript → Java: o modelo.** Método novo do plugin, com URL do episódio, a revisão do
   estado que gerou o modelo e o modelo. Vai direto para a tela aberta, como
   `mergeExternalServerOptions` faz hoje, sem passar pelo Intent. O Java descarta modelo de outro
   episódio, de revisão antiga ou que não consiga ler, e redesenha o menu se ele estiver aberto.
   O JavaScript manda os servidores (como hoje) antes do modelo que os cita.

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
- Menu principal: resumo e etiqueta de Qualidade e de Áudio e Legendas; modos de escala com id,
  nome e descrição.
- Qualidade: opções com índice da stream, rótulo, selo e se está ativa; e se é qualidade única.
- Áudio: cartões completos (com `filterKeys`); filtros com contagem e a categoria de cada um; a
  ordem dos cartões já calculada para cada modo de ordenação; e se mostra o filtro, se mostra a
  ordenação e se ela é lista ou alternância.
- Legendas: itens do português e demais, item "Desativadas", filtros com categoria e, para cada
  item, o que fazer ao tocar: selecionar a faixa do LibVLC pelo id, ou trocar para o servidor X
  pedindo a legenda Y.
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
- Sem modelo para o estado atual: os menus de hoje, mantidos como reserva.

### Telas

- O cartão do menu continua no canto inferior direito. Pode ficar mais largo para caber o
  painel, mas tem de caber num celular de 360 dp em pé.
- No painel Áudio e Legendas, cabeçalho, faixa "Ativo", abas e barra de filtro ficam fixos e só
  a lista rola, como na web. Isso importa no celular deitado, com pouca altura.
- O botão de qualidade da barra abre Qualidade; o de legendas abre o painel na aba Legendas.
- Cores e medidas seguem a web: cartão `#11151E`, cartão ativo `#161B26` com borda `#F97316`,
  bordas brancas a 9%, texto secundário `#94A3B8`, laranjas `#F97316`, `#FB923C` e `#FDBA74`.

## Outras decisões

- O menu da engrenagem passa a ter Qualidade e Áudio e Legendas, como na web; os botões da barra
  continuam como atalhos. O teste de 29/11 que proíbe isso (`src/lib/nativeVlcPlayer.test.ts:395`)
  muda junto.
- Na web, o botão de legendas abre o painel na aba Áudio (`initialSection="audio"` fixo em
  `AnimePlayer.tsx:3741`). No Android ele abre em Legendas, como hoje.
- Compilação: este ambiente tem JDK 21 e acesso aos servidores do Android SDK e do Gradle. O SDK
  é instalado aqui para compilar o APK e para o hook de pre-push, que bloqueia push com mudança
  em `android/` sem SDK.

## Fica a critério de quem implementa

- Nomes do evento, do método, do módulo e dos campos do modelo.
- Como dividir o `VlcPlayerActivity.java` (por exemplo, classes separadas para desenhar os
  menus).
- Os ícones em vetor (os da web vêm do lucide).
- Largura exata do cartão e espaçamentos.
- Quando reenviar o estado (por exemplo, juntar mudanças seguidas num envio só).

## Como saber que funcionou

- Vitest: para as mesmas entradas, a função que monta o modelo produz os mesmos cartões,
  filtros, rótulos e ordens que a web mostra; a seleção pendente resolve o id certo; o resultado
  é JSON puro.
- Guarda estática, no estilo de `androidBuildGuard.test.ts`: as chaves que o Java lê existem no
  tipo TypeScript do modelo, e os nomes do evento e do método batem nos dois lados. Outra
  confirma que os menus de hoje continuam sendo usados quando não há modelo.
- O teste da linha 395 atualizado para a estrutura nova; os demais testes do player nativo
  passando.
- O APK compila (`./gradlew assembleDebug`).
- No aparelho, com o APK de debug: um episódio com vários servidores (DUB, LEG, multi-áudio,
  torrent); filtrar, combinar filtros e ordenar; trocar de servidor por um chip de áudio e por
  uma legenda de outro servidor; trocar de episódio dentro do player e ver o menu atualizado.
