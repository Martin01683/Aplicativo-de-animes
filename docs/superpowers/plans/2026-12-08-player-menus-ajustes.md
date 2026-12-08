# Ajustes dos menus do player — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar os ajustes pedidos depois do teste no celular: menus do Android compactos e sem
duplicados, filtro Dublado/Legendado, rótulo do botão, troca automática na falha da troca manual,
web sem download nem "Repetir vídeo", velocidade até 10×, atalhos do computador iguais à lista do
usuário, aviso de gestos claro e tela de início no app Android.

**Architecture:** Regras novas em funções puras com testes (`src/lib/*`, classes Java puras); os
componentes e a Activity só ligam eventos a elas. O modelo de menus (JS → Java) não muda de
formato.

**Tech Stack:** React 19 + TypeScript + Vitest (happy-dom), node:test legado, Capacitor 8, Java 21 +
JUnit, LibVLC 3.7.8.

**Spec:** `docs/superpowers/specs/2026-12-08-player-menus-ajustes-design.md`

## Global Constraints

- Branch `claude/awesome-hawking-f3k28f`; sem PR, sem merge.
- Textos em português do Brasil, iguais aos do spec ("Dublado", "Legendado", "Áudio e legendas",
  "Role para ver mais", "Continuar de 1:57", "Assistir", "Assistir do início").
- Velocidades: `[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10]`, grade
  de 4 colunas.
- Atalhos: segurar 300 ms; clique espera 220 ms; aviso 1,4 s; roda 50 px por passo, zera após
  300 ms ou troca de direção; volume ±0,05; quadro 1001/24000 s.
- Menus do Android: 52 dp acima do fim da tela; deitado 344 dp; painel de faixas min(420, 60%) ×
  min(430, h − 60); em pé w − 24, até min(75%, h − 64).
- Toque no celular não muda.
- `npm test` e `ANDROID_HOME=/opt/android-sdk npm run prepush:check` verdes antes do push.

## Review Focus

- Teclado com foco num campo de texto ou num botão: atalhos não podem roubar a digitação nem
  ativar o botão duas vezes (Espaço).
- Ctrl + roda fora do vídeo (sobre a barra ou a página): zoom e rolagem do navegador continuam.
- Clique que termina um "segurar" e Ctrl + clique: não podem pausar o vídeo.
- Android sem progresso salvo, carregando ou com erro: a tela de início mostra o estado certo e
  nunca abre o player sozinho.
- Troca manual com todos os servidores falhando: o erro aparece uma vez, sem laço de trocas.

---

### Task 1: filtros Dublado/Legendado e rótulo do botão (TS)

**Files:** `src/lib/episodeServers.ts`, `src/lib/episodeServers.test.ts` (node),
`src/lib/nativePlayerMenu.test.ts` (fixture `-u`), `src/components/AnimePlayer.tsx` (botão).

**Produces:** `GENERIC_AUDIO_BAR_LABEL = 'Áudio'`, `formatAudioBarButtonLabel(label: string): string`
(genérico → "Áudio e legendas"), `formatAudioBarButtonTitle(label: string): string` (genérico →
"Áudio e legendas", senão "Áudio e legendas (X)").

- [ ] Testes: filtros do painel `['Todos', 'Dublado', 'Legendado', 'Inglês', '1080p', 'Torrent']`;
  os dois helpers; modelo nativo com os mesmos rótulos. Ver falhar.
- [ ] Trocar só os rótulos `PT`/`JP` de `filters`; criar os helpers; usar no botão da barra.
- [ ] `npx tsx --test src/lib/episodeServers.test.ts` e `npx vitest run src/lib/nativePlayerMenu.test.ts -u`
  verdes; commit.

### Task 2: velocidade até 10× (TS e Java)

**Files:** criar `src/lib/playerSpeeds.ts` + teste vitest; criar
`android/.../PlayerSpeeds.java`; `AnimePlayer.tsx`, `PlayerSettingsMenu.tsx` (4 colunas),
`VlcPlayerActivity.java`, `PlayerMenuRenderer.showSpeed` (4 colunas).

**Produces:** `PLAYER_SPEED_OPTIONS: readonly number[]`, `stepPlayerSpeed(current: number, dir: 1 | -1): number`
(fora da lista parte de 1×; trava nas pontas), `formatPlayerSpeedToast(rate: number): string`
("Normal" ou "1.5×"). Java `PlayerSpeeds.OPTIONS`.

- [ ] Testes: lista exata; passos e pontas; teste que lê `PlayerSpeeds.java` e compara; menu da web
  mostra "10×" e `grid-cols-4`. Ver falhar; implementar; verde; commit.

### Task 3: engrenagem da web sem duplicados, sem "Repetir vídeo" e sem download

**Files:** `PlayerSettingsMenu.tsx` + teste, `AnimePlayer.tsx`, `EpisodeWorkspace.tsx`,
`EpisodeWorkspaceOffline.test.tsx`.

- [ ] Testes: sem cartão Áudio e Legendas; Qualidade com `sm:hidden`; sem "Repetir vídeo", "Copiar
  URL do stream" e "Baixar vídeo"; bloco de ações some quando vazio; player não recebe
  `onStartOfflineDownload`. Ver falhar.
- [ ] Remover cartão, switch, botão, `loop`, `handleDownloadVideo`, `isHlsStream`,
  `onStartOfflineDownload` do player; verde; commit.

### Task 4: atalhos do computador

**Files:** criar `src/lib/playerShortcuts.ts` + teste vitest; `AnimePlayer.tsx`; criar
`src/components/AnimePlayerShortcuts.test.tsx` se o player montar no happy-dom (senão, testes das
regras bastam e o ledger registra).

**Produces:**
- `resolvePlayerKeyAction(input: { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; repeat: boolean }): PlayerKeyAction | null`,
  com `PlayerKeyAction` = `{ type: 'seek', seconds }` | `{ type: 'frame', dir }` | `{ type: 'volume', delta }` |
  `{ type: 'space-down' }` | `{ type: 'swallow' }` | `{ type: 'fullscreen' }` | `{ type: 'mute' }` |
  `{ type: 'captions' }` | `{ type: 'escape' }`.
- `resolveWheelGesture(input: { rightButtonDown: boolean; ctrlKey: boolean; shiftKey: boolean }): 'volume' | 'speed' | 'seek' | null`.
- `createWheelStepper(options?: { stepPx?: number; idleResetMs?: number }): (e: { deltaX: number; deltaY: number; deltaMode: number }, nowMs: number) => -1 | 0 | 1`
  (para cima = +1).
- `accumulateSeekToast(prev: SeekToastSum | null, kind: 's' | 'f', dir: 1 | -1, moved: number, nominal: number): { sum: SeekToastSum; label: string }`
  ("+5 s", "+1 min 5 s", "−2 quadros").
- `pickCaptionToggle(activeId: string, lastId: string | null, entries: { id: string; isDefault?: boolean }[]): string | 'open-panel'`.
- `HOLD_DELAY_MS = 300`, `CLICK_DELAY_MS = 220`, `SHORTCUT_TOAST_MS = 1400`, `FRAME_STEP_SEC = 1001 / 24000`.

- [ ] Testes das regras com os casos do spec (Cmd ignorado; Ctrl+F do navegador; Ctrl+Alt+→ nada;
  Shift+→ nada; repetição de F não alterna; roda de 100 px = 1 passo; touchpad soma; Firefox em
  linhas; reset por pausa e direção). Ver falhar; implementar; verde.
- [ ] Ligar no player: teclado; ponteiro de mouse (clique atrasado, duplo clique, segurar, Ctrl +
  clique); roda com `{ passive: false }` só na superfície do vídeo; `contextmenu`; aviso no topo.
  Toque continua no caminho atual. Commit.

### Task 5: aviso de gestos e atalhos

**Files:** criar `src/components/PlayerGesturesHint.tsx` + teste; `EpisodeWorkspace.tsx`.

**Produces:** `PlayerGesturesHint({ variant: 'native' | 'touch' | 'desktop' })` e
`resolvePlayerHintVariant(input: { nativeAndroid: boolean; desktopShortcuts: boolean; coarsePointer: boolean }): 'native' | 'touch' | 'desktop'`.

- [ ] Testes das três versões (textos do spec, "Ver todos" abre a lista). Ver falhar; implementar;
  verde; commit.

### Task 6: tela de início no app Android

**Files:** criar `src/components/NativePlayerStartCard.tsx` + teste; `AnimePlayer.tsx`.

**Produces:** `NativePlayerStartCard({ resumeSec, durationSec, canPlay, onPlay, onPlayFromStart })`.

- [ ] Testes: "Continuar de 1:57" e "Assistir do início" com progresso; "Assistir" sem; barra
  com a fração; botões chamam os handlers; o player nativo não renderiza barra, engrenagem nem
  superfície de gestos e não chama `playWithNativeVlc` ao montar. Ver falhar; implementar; verde;
  commit.

### Task 7: engrenagem do Android sem cartões com botão na barra + rótulo

**Files:** criar `PlayerBarButtons.java` + teste; `PlayerMenuSnapshot` (`screenWidthDp`),
`PlayerMenuComposer` (`MainView.showQualityCard/showTracksCard`, `barLabel`, `barTooltip`),
`PlayerMenuRenderer.showMain`, `VlcPlayerActivity` (`adjustResponsiveHud`, `updateTracksButton`).

- [ ] JUnit: limites 540/430/640; cartões por largura; rótulo segurado e "Áudio e legendas".
  Ver falhar; implementar; `./gradlew testDebugUnitTest` verde; commit.

### Task 8: menus do Android compactos acima da barra

**Files:** `PlayerMenuPlacement.java` + teste, `PlayerMenuRenderer.applyPlacement`.

- [ ] JUnit com as medidas do Global Constraints (deitado 800×360, em pé 360×800, tablet). Ver
  falhar; implementar; verde; commit.

### Task 9: sinal de rolagem no Android

**Files:** `activity_vlc_player.xml`, `PlayerMenuRenderer`, `PlayerMenuComposer.scrollHint`,
teste node que lê o layout.

- [ ] Testes: texto singular/plural; layout com `fadeScrollbars="false"` e a frase. Ver falhar;
  implementar; verde; commit.

### Task 10: troca automática quando a troca manual falha

**Files:** `VlcPlayerActivity.switchServerInFullscreen`, `triggerBestServerFailover` (sobrecarga
com o áudio preferido), teste node que lê a Activity.

- [ ] Teste: nova tentativa após 500 ms, marca falho, aviso "X indisponível agora. Procurando outro
  servidor.", chama a troca com o áudio do escolhido. Ver falhar; implementar; verde; commit.

### Final

- [ ] Robolectric temporário (não commitar) para ver os menus; `npm test`; `prepush:check`; push.
- [ ] APK "Anisync (teste)", enviar; revisão da branch inteira por um revisor novo; relatório.
