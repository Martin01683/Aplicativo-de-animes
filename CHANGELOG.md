# Changelog

Todas as alterações relevantes do **Anisync** são geradas automaticamente a partir dos commits de cada release.

## [v1.0.63] — 2026-12-10

### Correções
- Corrige cabeçalhos do proxy e adiciona alerta de saúde dos servidores (`44afbc9`)

## [v1.0.62] — 2026-12-10

### Correções
- Solução temporária para novo layout e protetor dos servidores (`90b5b9a`)
- Traduz as tags que ainda estavam sem tradução (`68196c1`)

### Melhorias e Manutenção
- Desliga a atribuição do Claude em commits e pull requests (`e9d8d34`)

## [v1.0.61] — 2026-12-09

### Correções
- Episódios aparecem sempre como "EP N" (`8476719`)
- Título do catálogo não abre mais um anime parecido de outra obra (`20479df`)
- Marcador "SUB" dos cards passa a ser "LEG" (`3fb359c`)
- Textos do aria2c e do yt-dlp mais simples (`3689ca3`)
- Episódios assistidos no player nativo mostram a própria imagem (`3182604`)
- Aniplay volta a aparecer em "Transmitir para TV" (`63db927`)
- Títulos do AniList que existem nos provedores deixam de aparecer como Indisponível (`2ca3bf5`)
- A notificação de nova versão rola a tela até o fim do caminho (`f64b833`)
- Rótulo Dublado só aparece quando é mesmo a versão dublada (`60ced6e`)
- Alinha as tags exibidas com o site público do AniList (`9e78672`)
- Mostra "Sem censura" só no servidor que tem a versão sem censura (`ed4f348`)
- Arrastar e soltar volta a funcionar no Android (`8880f2d`)
- Botão de apagar não muda de lugar ao pedir confirmação (`b80c02a`)
- Mostra todas as tags do AniList na página do anime (`5e7996c`)
- Borda da barra de notificações não mexe no brilho nem no volume (`bf9360a`)
- Mantém os filtros do Catálogo durante a sessão (`1f7e869`)
- Corrige animes que apareciam na temporada errada (`a8f2103`)

### Melhorias e Manutenção
- Remove os 2 avisos do ESLint (`476f954`)

## [v1.0.60] — 2026-12-09

### Correções
- Player nativo volta a aceitar os links .org do TopAnimes (`fe7c2ce`)
- Pre-push explica e não trava quando o Node é antigo para o Capacitor 9 (`08b0a31`)

### Melhorias e Manutenção
- Liga o cache do npm no setup-node (`ac1ce32`)
- Roda os testes Java (JUnit) do app no GitHub Actions (`db40837`)
- Atualiza dependências para as últimas versões estáveis (`e55fec6`)

## [v1.0.59] — 2026-12-08

### Correções
- Mantém a previsão do próximo episódio quando o TheTVDB não lista episódios (`27b7d58`)
- Carrega a lista de episódios do TheTVDB para séries ainda sem slug (`c3a88b7`)

## [v1.0.58] — 2026-12-08

### Correções
- Npm run dev volta a iniciar no Windows (`1721f21`)

### Melhorias e Manutenção
- Roda os testes do launcher também no Windows (`f3696a1`)

## [v1.0.57] — 2026-12-07

### Novidades
- Vigia de recarga para o npm run dev (`cb2755b`)
- Idioma da dublagem no calendário e outros ajustes (`7d8b432`)

### Correções
- Npm run dev volta a usar o PORT do .env (`37091d6`)
- Npm start sobe o modo produção pelo tsx (`b8b3ec6`)
- Página volta sozinha após reinícios seguidos e .env reinicia o servidor (`de708f5`)
- Coloca entre aspas os globs do --exclude no script dev (`03a5384`)
- Reduz rajadas no Google Tradutor com batch posicional, limite de concorrência e detecção de /sorry (`fc40fe7`)
- Evita HTTP 429 do nginx de origem e retentativa oculta no hostResilience (`8bace3e`)
- Corrige bugs e fortalece implementação dos commits 7d8b432..3a548f1 (`46374cb`)
- Registra /api/schedule-notices no servidor web (`3a548f1`)
- Endurece transporte HTTPS do DeepL contra exceções não tratadas e respostas abusivas (`95bcc53`)
- Corrige erro 429 do DeepL no Node usando perfil TLS Safari (`a2c254d`)

### Melhorias e Manutenção
- Atualiza .env.example e allowlist do gitleaks (`beb5f9d`)
- Plano de implementação da recarga automática no npm run dev (`8154c1d`)
- Design da recarga automática no npm run dev e ajustes de configuração (`bd7090d`)

## [v1.0.56] — 2026-12-06

### Correções
- Reconciliação de armazenamento offline, correção de download nativo, unificação de cards e ajustes de UX (`66151ab`)

## [v1.0.55] — 2026-12-06

### Novidades
- Metadados de downloads com seletor prévio, nova busca dedicada, tags flutuantes e melhorias no player/TV Cast (`b0d508f`)
- Filtros por categoria, ordenação padrão por qualidade e legendas restritas ao servidor ativo (`7d724b8`)

### Melhorias e Manutenção
- Acelera marcador dublado/legendado e exibe qualidade nos servidores do episódio (`3e20345`)

## [v1.0.54] — 2026-12-04

- Build de manutenção sem novos commits desde a versão anterior.

## [v1.0.52] — 2026-12-04

### Correções
- Migra TopAnimes para .org, desacopla metadados por prioridade e organiza servidores Dub/Leg (`5968e05`)

## [v1.0.51] — 2026-12-03

### Correções
- Completa última linha visível de tags e aproxima botão de spoilers sem truncamento (`10cc6aa`)

## [v1.0.50] — 2026-12-03

### Novidades
- Adiciona porcentagem individual por tag, proteção contra rate limit do AniList e melhorias responsivas (`a4777cd`)
- Aprimora layout responsivo de Temas e Tags, filtros e resiliência de chunks (`166e9a5`)

### Correções
- Corrige contadores de episódios pendentes e limpeza de progresso do player (`97d304c`)

## [v1.0.49] — 2026-12-02

### Novidades
- Sincroniza automaticamente episódios antigos já assistidos ao histórico (`b95011c`)

## [v1.0.48] — 2026-12-02

### Novidades
- Adiciona trava regressiva de 10s para confirmar limpeza total do histórico (`b2d2f8a`)

### Correções
- Oculta sinopse dos episódios por padrão no perfil do anime (`5099baf`)

## [v1.0.47] — 2026-12-02

### Novidades
- Histórico e progresso ilimitados via IndexedDB e restaura contagem de Especiais (`20933cf`)

### Correções
- Temporadas/especiais, pendências, badges, avisos de programação, sinopse de episódios, histórico completo e player Android (`d1cab2d`)

## [v1.0.46] — 2026-12-01

### Novidades
- Ordenação com direção crescente e decrescente em todas as abas de Listas (`2f30c53`)
- Filtro em todas as abas de Listas, Mais Favoritados no Catálogo e clareza no Calendário (`fb8b5ca`)

## [v1.0.45] — 2026-12-01

### Novidades
- Dynamic capability engine, field-level rules, and redesigned priorities UI (`53a6d82`)
- Exibe total de episódios da temporada no contador e permite marcar vistos indisponíveis já lançados (`8b3fd2f`)
- Controles por recurso, arquitetura dinâmica e remoção de Catálogo (Descobrir) (`cd75930`)
- Reorganiza Listas e Configurações, corrige disponibilidade do catálogo e exibe motores aria2c/yt-dlp (`30557e1`)
- Honor metadata priorities on episode page and tighten priority chip sizing (`81750bb`)
- Dynamic metadata priorities, live synopsis source translation, and compact Settings UI (`ee1d95c`)
- Catálogo AniList com tags, porcentagem mínima, exclusão em 3 estados e testes de serviços (`039fd54`)

### Correções
- Revisa e aprimora commits da dev (progresso O(1), multi-temporada, AniList, caches e testes Vitest) (`075a6d2`)
- Corrige transmissão TV, player Android, TheTVDB/especiais, favoritos, provedores e layout mobile (`e908d2e`)
- Desacopla Pendentes dos avisos, limpa tags de áudio dos títulos e aplica prioridades de metadados (`8476139`)
- Substitui chamada restante de isItemFavorited pelo lookup em O(1) (`d77dec4`)
- Corrige rolagem e navegação em Configurações, travamento do Histórico, truncamento em Listas e persiste tags do catálogo (`673f5db`)
- Isolate cross-anime episode navigation, live-sync Android VLC servers, and prevent Listas tab truncation (`43aa7b3`)

### Melhorias e Manutenção
- Fix desktop popover clipping, lock column width, and 360px mobile polish (`ca025af`)
- Configura Vitest + Testing Library e migra suítes principais (`e2ec107`)

## [v1.0.44] — 2026-11-27

### Novidades
- Notificação estilo YouTube com capa e botão Parar e sincronia do tempo na TV via TimeSeekRange DLNA (`216b503`)

## [v1.0.43] — 2026-11-27

### Correções
- Corrige destaque de áudio, parada imediata na TV e seek/sincronia do Vidstreaming e demais servidores (`6ad150b`)

## [v1.0.42] — 2026-11-27

### Correções
- Corrige Vidstreaming na TV LG, volume inicial DLNA e servidores do TopAnimes no Hinata Soul (`cdd4ba0`)

## [v1.0.41] — 2026-11-27

### Correções
- Corrige conexão DLNA com LG webOS/R2 e restaura menu hierárquico Servidor -> Qualidade/Idioma/Legendas (`98c6f35`)

## [v1.0.40] — 2026-11-26

### Novidades
- Adiciona botão baixar temporada e limite configurável de downloads simultâneos (`46dde9b`)

### Correções
- Corrige controles, sincronização em tempo real, reconexão, cast offline e buffer local, e adiciona qualidade/áudio/legendas na TV e seleção automática de episódio baixado (`9a13e01`)
- Remove tag redundante Offline nos cards de episódio que já exibem Salvo (`a9faca0`)
- Bloqueia episódios futuros após final de temporada e exibe títulos TheTVDB na página do episódio (`1a91bd0`)

## [v1.0.39] — 2026-11-26

### Correções
- Corrige falso positivo de nova versão no fallback Atom e na comparação SemVer (`b6f4099`)

### Melhorias e Manutenção
- Adiciona guarda de pre-push para workflows, scripts shell, OpenSSL e Java (`3d9b027`)

## [v1.0.38] — 2026-11-26

### Novidades
- Adiciona downloads offline em fila com aria2c em velocidade máxima e yt-dlp sempre atualizados (`fe0d74a`)
- Adiciona suporte nativo ao servidor Aniplay/Abyss no Web e Android (`77a1998`)
- Switch TV cast skip to 5s, add 1% hold volume buttons, and save JSON backups to Android Downloads (`2c51fe2`)

### Correções
- Remove flag no-docs incompatível com OpenSSL 3.0 ao compilar aria2c para Android (`dd6c97f`)
- Sincroniza volume real da TV antes de iniciar e corrige bug de seek voltando ao 0:00 no Android (`2d0a248`)
- Adiciona fallback anti-403/429 no verificador de atualizações e corrige posição do rodapé do changelog (`9be9e98`)
- Keep TV cast controls accessible, support live server switching, and prevent DLNA clock reset after seek (`48cf033`)

## [v1.0.36] — 2026-11-26

### Novidades
- TV Cast em segundo plano, DeepL, TheTVDB/TheXEM, MyAnimeList, backup JSON e melhorias no atualizador (`be8ee44`)
- Prioritize TheTVDB profile, fix TopAnimes/MixDrop/HinataSoul detection, and persist calendar layout (`f2b7a15`)

### Correções
- Resolve CI lint and npm warnings, localize language/country to PT-BR, and fix TV cast seekbar scrubbing (`c0a3e7c`)

### Melhorias e Manutenção
- Atualiza descrições de TheTVDB, MyAnimeList e LiveChart.me em Configurações (`0a840da`)
- Exibe botão Ler sinopse completa apenas quando há texto truncado (`809102b`)
- Unifica tags de mídia, áudio e gêneros do TheTVDB na página do episódio e remove botão Todas as temporadas (`c44830f`)

## [v1.0.35] — 2026-11-24

### Novidades
- Reorganize anime profile layout (Style A) and eagerly hydrate PT-BR episode titles with loading skeleton (`dcb5779`)

## [v1.0.34] — 2026-11-24

### Correções
- Eliminate +5s seek jump-back by blocking VLC 3.0 TimeCallback echo and stale mid-seek updates (`a33acf1`)

### Melhorias e Manutenção
- Upgrade Gradle wrapper to 9.9.2 and AGP to 9.5.2 (`010cbc8`)

## [v1.0.33] — 2026-11-24

### Correções
- Load official TheTVDB PT-BR episode titles directly with shared cache and clean Japanese brackets (`0fcc942`)

## [v1.0.32] — 2026-11-24

### Novidades
- Option 2 Crunchyroll-style episode cards, Sem censura badge, and PT-BR episode title translation (`43a2194`)

## [v1.0.31] — 2026-11-24

### Novidades
- Separate DUB and LEG audio tracks with switcher tabs and audio-scoped playback (`9068da4`)

## [v1.0.30] — 2026-11-24

### Correções
- Match notification small icon silhouette exactly to the Anisync app logo (`9771e35`)

## [v1.0.29] — 2026-11-24

### Correções
- Use exact LibVLC seek and directional TimeChanged guard so +5s forward skips never jump backward (`e607853`)

## [v1.0.28] — 2026-11-24

### Correções
- Only record episodes in watch history after video playback actually starts (`08c9d04`)
- Keep 'Marcar temporada como vista' below season header on mobile single-season tabs (`0e2905f`)

## [v1.0.27] — 2026-11-24

### Correções
- Disable long-press haptic vibration, text selection, and drag/contextmenu callouts on cards (`634c448`)

## [v1.0.26] — 2026-11-24

### Correções
- Standardize card footer into two fixed rows to prevent tag truncation (`8efb9bd`)

## [v1.0.25] — 2026-11-24

### Correções
- Add monochrome Anisync small icon for system notifications (`efbdfc7`)
- Standardize season cards, deduplicate player menu and episode notices, and auto-exit fullscreen at series end (`169fc0b`)
- Compact card footer tags onto a single balanced row (`4dc2ab8`)
- Unify multi-season arc entries and improve TheTVDB season alignment (`544e02c`)

### Melhorias e Manutenção
- Remove 1/5 min intervals, notification sound, and quiet hours options (`d93b0e1`)

## [v1.0.24] — 2026-11-23

### Novidades
- Add Sonarr-style collapsible seasons with Expandir tudo / Recolher tudo (`89f1c7d`)
- Unify all anime seasons on a single page with season tabs and cross-season playback (`b08d6e7`)

### Correções
- Label undated episodes as 'A ser anunciada' and ignore TV network names / TBA placeholders (`9fd67f6`)

## [v1.0.23] — 2026-11-23

### Novidades
- Add anime synopses with Google Translate, prioritize TheTVDB artwork, and move episode synopsis/button above actions (`534f616`)

### Correções
- Eliminate LibVLC audio dropouts on seek and pause/resume (`7701f5c`)

## [v1.0.22] — 2026-11-23

### Correções
- Upgrade Capacitor 8, Android SDK 36, latest dependencies, and fix build warnings (`447c977`)

### Melhorias e Manutenção
- Update libvlc-all from 3.6.5 to 3.7.8 (`861198c`)

## [v1.0.20] — 2026-11-23

### Melhorias e Manutenção
- Rename server to provider and update episode logic (`720fbea`)

## [v1.0.19] — 2026-11-23

### Novidades
- Clarify that release dates and countdowns reflect official launch forecasts (`58d8416`)

## [v1.0.18] — 2026-11-23

### Novidades
- Show complete episode guide with release dates, live countdowns, and improved server matching (`988347c`)
- Overhaul notification center, native Android delivery, quiet hours, and per-anime mute (`16f2b4d`)

### Correções
- Remove update dot from settings gear, scroll update actions to download panel, and boost calendar countdown contrast (`36b404f`)

## [v1.0.17] — 2026-11-22

### Novidades
- Hide full UI during double-tap side seek leaving only progress bar and seek delta (`1ed5394`)

### Correções
- Serve zero-WebSocket Vite client shim when DISABLE_HMR is enabled (`36647d1`)

## [v1.0.16] — 2026-11-22

### Novidades
- Add real buffered progress bar to native Android LibVLC and web players (`d5cc3e3`)

## [v1.0.15] — 2026-11-22

### Melhorias e Manutenção
- Move test fixtures out of public/ and exclude public/assets/aistudio from Vite builds (`04374fd`)

## [v1.0.14] — 2026-11-22

### Correções
- Serialize ServerOption embedUrl and providerKind in VlcPlayerActivity (`ee50478`)
- Preserve active playback on screen-off reopen and reliably sync watch history (`95f675f`)

### Melhorias e Manutenção
- Remove unused AI Studio chat attachments and ignore future uploads (`10873cd`)
- Add pre-push build checks and Android Java static guard tests (`9ed8e00`)

## [v1.0.13] — 2026-11-22

### Novidades
- Rebrand to Anisync, add Hinata Soul source, history management, and faster episode loading (`d245429`)

## [v1.0.12] — 2026-11-21

### Correções
- Show subtitle/audio track language instead of raw LibVLC 'Track N' (`91eeea6`)
- Prevent infinite startup update check loop and repeated toast (`1688b33`)
- Separate subtitle/audio player menus and startup update check toggle (`2b709c0`)
- Prevent runaway auto-advance on premature stream EOF (`b5be21d`)

## [v1.0.11] — 2026-11-21

### Novidades
- Add weekly calendar, autocomplete, A-Z glossary, rich metadata and JW Player/DooPlay AJAX improvements (`dde4e00`)

### Correções
- Stack audio filter and catalog selects vertically on mobile in SettingsModal (`a89350c`)
- Capitalize server names, auto-generate release changelog, and clear CI/ESLint warnings (`f6831e1`)
- Unmask KojimaCDN MPEG-TS segments and prevent LibVLC black screen (`afb5312`)
- Restore LibVLC video surface when returning from another app (`539f944`)

### Melhorias e Manutenção
- Suppress dev-dist glob warning in VitePWA devOptions (`d7bf4d8`)
- Auto-regenerate CHANGELOG.md from git commits on every release (`a07741d`)
- Fix Vite __dirname and deprecated server.hmr.server warnings (`5d76532`)

## [v1.0.10] — 2026-11-21

### Novidades
- Watched episode/season toggles and cancelable APK update UI (`0c4f4bc`)

## [v1.0.9] — 2026-11-21

### Correções
- Persist video scale and resume episode playback progress (`19535b8`)

## [v1.0.8] — 2026-11-21

### Novidades
- Implement custom back navigation and APK installer (`1b22494`)

### Melhorias e Manutenção
- Fix APK installation and update UI layout (`3e9cfb3`)

## [v1.0.7] — 2026-11-21

### Correções
- Fix update interval mobile layout and keep skip intro fixed at 85s (`443bfdd`)
- Stack Tempo do botão Pular Abertura vertically on mobile (`fb76f48`)

## [v1.0.6] — 2026-11-21

### Novidades
- Add settings modal, GitHub updater, unified Android player UI, and in-fullscreen episode navigation (`2f98abe`)

### Correções
- Add brightness/volume swipe, reliable double-tap +/-5s, and compact gesture hint (`5c3b254`)
- Publish a signed release APK so updates install over the old app (`db645bb`)

### Melhorias e Manutenção
- Create a new versioned GitHub release per build instead of overwriting latest-apk (`9224e21`)

## [latest-apk] — 2026-11-21

### Novidades
- Embed LibVLC native player and disable desktop shortcuts on Android (`1007095`)
- Add Capacitor Android project, LocalProxy plugin, and compiled APK (`245ca9c`)
- Setup project structure and main application (`0408d19`)

### Correções
- Grant contents: write to the release job in the reusable workflow (`d1f35f7`)
- Resolve npm peer dependency conflict in GitHub Actions build (`1c5699d`)

### Melhorias e Manutenção
- Update workflow structure test for the separate publish job (`ea8b69f`)
- Add husky, gitleaks, eslint, prettier, and reusable CI workflow (`3278368`)
- Add GitHub Actions workflow for automatic Android APK build (`4075fea`)
- Initial commit (`43319f8`)

