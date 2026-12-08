# Menus novos no player do Android: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O player nativo do Android passa a mostrar os menus da web (engrenagem em cartões,
Qualidade com selos, painel "Áudio e Legendas" e botão "Áudio e legendas" na barra), com o
conteúdo calculado pelas regras do JavaScript e desenhado em Java.

**Architecture:** O Java publica o estado do player no evento `menuState` do plugin
`NativeVlcPlayer`. O JavaScript monta um modelo JSON com as funções de `episodeServers.ts` e
`playerQualityMenu.ts` e o devolve pelo método `updateMenuModel`. O Java junta o modelo com o que
ele sabe (`PlayerMenuComposer`, código puro testado em JUnit) e desenha (`PlayerMenuRenderer`).
Sem modelo, o mesmo desenho aparece na versão simples. As abas antigas do menu nativo saem.

**Tech Stack:** React 19 + TypeScript (Vitest 5), Capacitor 8.6.3, Java 21, Android Gradle
Plugin 9.5.2, LibVLC 3.7.8, JUnit 4.13.2.

**Spec:** `docs/superpowers/specs/2026-12-08-player-android-menus-design.md`

## Global Constraints

- Nada novo nos extras do Intent de `NativeVlcPlayerPlugin.play`.
- Abrir o player, tocar, trocar servidor ou qualidade e o failover nunca esperam pelo JavaScript.
- Uma interface só: saem de `renderSettingsTab` as abas `servers`, `audio`, `subs`, `quality`,
  `speed` e `scale` e as linhas antigas de `main`. As abas `cast*` ficam como estão.
- Regras só no JavaScript. A única regra copiada para Java é o rótulo do botão Filtrar
  (`formatTrackFilterButtonLabel`, `episodeServers.ts:1458`): nenhum filtro → "Filtrar"; um → o
  rótulo dele; dois → "A + B" se tiver até 18 caracteres; senão "N filtros".
- Cores da web: cartão `#11151E`; cartão ativo `#161B26` com borda `#F97316`; borda branca a 9%
  (`#17FFFFFF`); texto secundário `#94A3B8`; laranjas `#F97316`, `#FB923C` e `#FDBA74`.
- Tons das etiquetas e chips, como em `PlayerTracksPanel.tsx:74-86` (texto; borda e fundo usam a
  segunda cor a 40% e a 12%): emerald `#34D399`/`#10B981`, sky `#38BDF8`/`#0EA5E9`, amber
  `#FCD34D`/`#F59E0B`, rose `#FDA4AF`/`#F43F5E`, violet `#C4B5FD`/`#8B5CF6`; slate com texto
  `#CBD5E1`, borda branca a 15% e fundo branco a 6%. A etiqueta de áudio da engrenagem segue
  `PlayerSettingsMenu.tsx:61`: texto emerald `#6EE7B7`, sky `#7DD3FC` ou amber `#FDE68A`, borda a
  35% e fundo a 15%.
- Arranjo: deitado (largura maior que a altura), painel à direita com a altura toda e margens de
  8 dp, largura `min(420 dp, 60% da largura)`. Em pé, painel por baixo, largura toda menos 12 dp
  de cada lado, altura até 75% da tela. No painel Áudio e Legendas só a primeira linha (voltar,
  abas, fechar) fica fixa.
- Botão da barra: ícone de idiomas; etiqueta curta do áudio com a tela a partir de 640 dp de
  largura; escondido abaixo de 430 dp, como hoje; abre a aba Áudio; ícone e etiqueta `#F97316`
  com legenda ligada; com o painel aberto, fundo `#26F97316`, borda `#99F97316` e texto `#FB923C`.
- Textos visíveis em português do Brasil, iguais aos da web.
- Testes novos de TypeScript em Vitest (`import { describe, expect, it } from 'vitest'`).
  `nativeVlcPlayer.test.ts` e `androidBuildGuard.test.ts` usam `node:test` e são editados no
  estilo deles.
- Comandos Gradle rodam em `android/` com `ANDROID_HOME=/opt/android-sdk` (instalado na
  Tarefa 4).
- Commits em português, no estilo do repositório (`feat(player): ...`), terminando com as linhas
  de atribuição (`Co-Authored-By` e `Claude-Session`) que a sessão pede.
- Branch `claude/awesome-hawking-f3k28f`; push só nela; sem pull request. O hook de pre-push roda
  `npm run prepush:check`: `npm run validate` e, havendo mudança em `android/`, a compilação e os
  testes JUnit (`scripts/check-android-build.mjs`).

## Review Focus

1. Episódio aberto pela gaveta e ainda sem servidores no JavaScript: o modelo sai só com os
   servidores do Java e não quebra. Teste na Tarefa 2.
2. Failover durante uma escolha de áudio pendente: a pendência some e nenhuma faixa é escolhida
   no servidor errado. Testes nas Tarefas 2 e 6.
3. Modelo ilegível ou incompleto: o Java desenha a versão simples, sem travar. Teste na Tarefa 4.
4. Girar com o painel aberto: o arranjo muda e, a 800×360 dp, a área que rola tem pelo menos
   280 dp. Testes nas Tarefas 5 e 7.
5. Episódio com 60 torrents: ordens e filtros completos e JSON do modelo abaixo de 200 KB. Teste
   na Tarefa 2.

---

### Tarefa 1: Regras dos componentes passam para `src/lib`

Nada muda na tela da web; só muda onde as regras moram.

**Files:**
- Create: `src/lib/playerMenuText.ts`, `src/lib/playerMenuText.test.ts`,
  `src/lib/episodeServersShared.test.ts`
- Modify: `src/lib/episodeServers.ts` (`:1370-1385` e funções novas),
  `src/components/PlayerSettingsMenu.tsx:53-72,165-172`,
  `src/components/PlayerTracksPanel.tsx:122-158,327-352`,
  `src/components/AnimePlayer.tsx:2509-2530,2583-2595`,
  `src/components/EpisodeWorkspace.tsx:2092-2112`

**Interfaces:**
- Produces, em `src/lib/playerMenuText.ts`:
  - `VIDEO_SCALE_DESCRIPTIONS: Record<VideoScaleMode, string>`, movido sem mudança de
    `PlayerSettingsMenu.tsx:53`
  - `getAudioLabelTone(audioLabel: string): AudioLanguageTone`, a regra de
    `getAudioPillClasses` (`/^(?:dub|pt)/i` → emerald, `/^(?:leg|jp)/i` → sky, `/^multi/i` →
    amber, resto → slate)
  - `interface AudioSortModeOption { id: AudioServerSortMode; label: string; description: string }`
    e `listAudioSortModes(hasTorrents: boolean): AudioSortModeOption[]`
  - `formatQualityMenuSummary(model: { isSingleQuality: boolean; autoOption: { isActive: boolean } | null }): string`
  - `formatActiveServerLabel(grouped: Pick<GroupedEpisodeServers, 'activeServerName' | 'activeProviderName'>, fallbackLabel?: string): string`,
    a regra de `AnimePlayer.tsx:2583`
- Produces, em `src/lib/episodeServers.ts`:
  - `export type TrackFilterCategory` e `export function getTrackFilterCategory(chipId: string): TrackFilterCategory`
    (já existem; passam a ser exportados)
  - `resolveEpisodeFallbackAudio(params: { episodeAudioType?: AudioType | null; seriesAudioType?: AudioType | null; url: string; title?: string; seriesTitle?: string; seriesUrl?: string }): 'DUB' | 'LEG' | undefined`,
    a regra de `EpisodeWorkspace.tsx:2092`
  - `matchPendingAudioTrack<T extends AudioTrackOption>(tracks: readonly T[], pending: { trackId?: string; languageKey?: string }): T | undefined`,
    a regra do efeito em `AnimePlayer.tsx:2509`

- [ ] **Passo 1: escrever os testes que falham**

```ts
// src/lib/playerMenuText.test.ts
describe('playerMenuText', () => {
  it('maps audio bar labels to the web pill tones', () => {
    expect(['DUB', 'PT-BR', 'LEG', 'JP', 'MULTI', 'Áudio'].map(getAudioLabelTone)).toEqual([
      'emerald', 'emerald', 'sky', 'sky', 'amber', 'slate',
    ]);
  });
  it('lists sort modes with seeds only when there are torrents', () => {
    expect(listAudioSortModes(false).map((m) => m.id)).toEqual(['quality-desc', 'quality-asc']);
    expect(listAudioSortModes(true)).toEqual([
      { id: 'quality-desc', label: 'Maior qualidade', description: 'Maior resolução primeiro (padrão)' },
      { id: 'quality-asc', label: 'Menor qualidade', description: 'Menor resolução primeiro' },
      { id: 'seeds', label: 'Mais seeds', description: 'Torrents mais saudáveis primeiro' },
    ]);
  });
  it('summarizes the quality menu like the web gear card', () => {
    expect(formatQualityMenuSummary({ isSingleQuality: true, autoOption: null })).toBe('Resolução única do servidor');
    expect(formatQualityMenuSummary({ isSingleQuality: false, autoOption: { isActive: true } })).toBe('Ajuste automático ativo');
    expect(formatQualityMenuSummary({ isSingleQuality: false, autoOption: null })).toBe('Resolução manual');
  });
  it('formats the active server label', () => {
    expect(formatActiveServerLabel({ activeServerName: 'Aniplay', activeProviderName: 'TopAnimes' })).toBe('TopAnimes · Aniplay');
    expect(formatActiveServerLabel({ activeServerName: 'Aniplay', activeProviderName: null })).toBe('Aniplay');
    expect(formatActiveServerLabel({ activeServerName: null, activeProviderName: null }, 'Servidor 2')).toBe('Servidor 2');
    expect(formatActiveServerLabel({ activeServerName: null, activeProviderName: null })).toBe('Padrão');
  });
  it('keeps the scale descriptions', () => {
    expect(VIDEO_SCALE_DESCRIPTIONS.fill).toBe('Preenche toda a tela (pode cortar bordas)');
  });
});

// src/lib/episodeServersShared.test.ts
describe('resolveEpisodeFallbackAudio', () => {
  it('prefers the episode audio, then the series audio, then the page metadata', () => {
    expect(resolveEpisodeFallbackAudio({ episodeAudioType: 'LEG', seriesAudioType: 'DUB', url: 'https://topanimes.net/episodio/x-dublado-1' })).toBe('LEG');
    expect(resolveEpisodeFallbackAudio({ seriesAudioType: 'DUB', url: 'https://topanimes.net/episodio/x-1' })).toBe('DUB');
    expect(resolveEpisodeFallbackAudio({ url: 'https://topanimes.net/episodio/x-dublado-1' })).toBe('DUB');
    expect(resolveEpisodeFallbackAudio({ url: 'https://topanimes.net/episodio/x-1' })).toBe('LEG');
  });
});
describe('matchPendingAudioTrack', () => {
  const tracks = [
    { id: '1', label: 'Japonês', language: 'jpn' },
    { id: '2', label: 'Português (Brasil)', language: 'por' },
  ];
  it('matches by id first, then by language key', () => {
    expect(matchPendingAudioTrack(tracks, { trackId: '1' })?.id).toBe('1');
    expect(matchPendingAudioTrack(tracks, { trackId: 'pt-BR', languageKey: 'PT' })?.id).toBe('2');
    expect(matchPendingAudioTrack(tracks, { languageKey: 'EN' })).toBeUndefined();
  });
});
```

- [ ] **Passo 2: rodar e ver falhar**
  `npx vitest run src/lib/playerMenuText.test.ts src/lib/episodeServersShared.test.ts` → FAIL
  (módulo e exports não existem).
- [ ] **Passo 3: criar as funções** movendo o código das linhas citadas, sem mudar
  comportamento.
- [ ] **Passo 4: os componentes passam a usar as funções.** `PlayerSettingsMenu`:
  `getAudioPillClasses(label)` vira um mapa de tom para as classes de hoje sobre
  `getAudioLabelTone(label)`; o resumo da Qualidade usa `formatQualityMenuSummary`; as descrições
  vêm do import. `PlayerTracksPanel`: `sortOptions = listAudioSortModes(panelModel.hasTorrents)`
  e `getSortShortText` usa os mesmos rótulos. `AnimePlayer`: `activeServerLabel` usa
  `formatActiveServerLabel(groupedServers, selectedServerOption?.label)` e o efeito de áudio
  pendente usa `matchPendingAudioTrack`. `EpisodeWorkspace`: `episodeFallbackAudio` usa
  `resolveEpisodeFallbackAudio`.
- [ ] **Passo 5: rodar**
  `npx vitest run src/lib/playerMenuText.test.ts src/lib/episodeServersShared.test.ts && npm run typecheck && npm test`
  → tudo PASS.
- [ ] **Passo 6: commit** `refactor(player): regras dos menus do player em src/lib`.

### Tarefa 2: Modelo do menu do Android em TypeScript

**Files:**
- Create: `src/lib/nativePlayerMenu.ts`, `src/lib/nativePlayerMenu.test.ts`,
  `android/app/src/test/resources/player-menu-model.json` (escrito pelo teste de snapshot)

**Interfaces:**
- Consumes: Tarefa 1; `VIDEO_SCALE_OPTIONS` (`playbackProgress.ts:23`); `groupEpisodeServersByAudio`,
  `buildAudioServerPanelModel`, `buildSubtitlePanelModel`, `buildActiveTrackContextSummary`,
  `formatCompactAudioBarLabel`, `sortAudioServerCards`, `groupTrackFilterChipsByCategory`,
  `canonicalizeServerOptionKey`, `formatLanguageShortCode` (`episodeServers.ts`);
  `buildPlayerQualityMenuModel` (`playerQualityMenu.ts`).
- Produces (este é o contrato com o Java; os nomes não mudam depois):

```ts
export interface NativeMenuStateServer { nume: string; label: string; embedUrl: string; providerKind: string }
export interface NativeMenuStateStream { label: string; url: string }
export interface NativeMenuStateTrack {
  id: number;          // id do LibVLC; a faixa -1 ("Desativar") nunca vem
  label: string;       // o rótulo que o Java mostra hoje (buildTrackLabels)
  language: string;    // IMedia.Track.language ou ''
  sourceLabel: string; // rótulo original da legenda externa (slaveSubtitleLabelsById) ou ''
  isLocal: boolean;
}
export interface NativeMenuPendingSelection { serverNume: string; audioChipId: string; audioLanguageKey: string }
export interface NativeMenuState {
  episodeUrl: string;
  revision: number;
  servers: NativeMenuStateServer[];
  activeServerNume: string;
  failedServerNumes: string[];
  streams: NativeMenuStateStream[];
  activeStreamIndex: number;
  detectedHeight: number;
  audioTracks: NativeMenuStateTrack[];
  activeAudioTrackId: number;    // -1 = nenhuma
  subtitleTracks: NativeMenuStateTrack[];
  activeSubtitleTrackId: number; // -1 = desativadas
  tracksReady: boolean;          // hasPlaybackStartedForStream
  pendingSelection: NativeMenuPendingSelection | null;
}
export type NativeMenuAction =
  | { kind: 'audioTrack'; trackId: number }
  | { kind: 'subtitleTrack'; trackId: number }
  | { kind: 'server'; serverNume: string }
  | { kind: 'serverWithAudio'; serverNume: string; audioChipId: string; audioLanguageKey: string }
  | { kind: 'none' };
export interface NativeMenuChip { id: string; label: string; tone: AudioLanguageTone; action: NativeMenuAction }
export interface NativeMenuAudioCard {
  nume: string; serverName: string; providerName: string;
  isOffline: boolean; isTorrent: boolean; isMultiAudio: boolean;
  unavailable: boolean; unavailableReason: string;
  singleBadge: { label: string; tone: AudioLanguageTone } | null;
  resolution: string; sizeLabel: string; seedHealth: TorrentSeedHealth | null;
  metaLine: string; torrentMetaBeforeSeeds: string[]; torrentMetaAfterSeeds: string[];
  subtitleCount: number; chips: NativeMenuChip[]; filterKeys: string[]; action: NativeMenuAction;
}
export interface NativeMenuFilter {
  id: string; label: string; count: number;
  group: TrackFilterCategoryGroup['id'];  // 'language' | 'quality' | 'source' | 'type'
  matchCategory: TrackFilterCategory;     // getTrackFilterCategory(id)
}
export interface NativeMenuFilterSet { allChip: { label: string; count: number } | null; filters: NativeMenuFilter[] }
export interface NativeMenuSubtitleItem {
  key: string; label: string; languageLabel: string; kind: SubtitleTrackKind; kindBadgeLabel: string;
  formatBadge: string; detailLine: string; isLocal: boolean; filterKeys: string[];
  trackId: number;
}
export interface NativeMenuActiveKey { serverNume: string; audioTrackId: number; subtitleTrackId: number; streamIndex: number }
export interface NativeMenuModel {
  builtFor: NativeMenuActiveKey;
  main: { qualitySummary: string; qualityLabel: string; audioSummary: string; audioLabel: string; audioTone: AudioLanguageTone };
  activeStrip: { serverLabel: string; audioLabel: string; subtitleLabel: string } | null;
  quality: { isSingleQuality: boolean; options: Array<{ streamIndex: number; label: string; tierBadge: string; readOnly: boolean }> };
  audio: {
    totalCount: number;
    cards: NativeMenuAudioCard[];
    order: Record<AudioServerSortMode, string[]>;
    filterSet: NativeMenuFilterSet;
    showFilter: boolean; showSort: boolean; sortIsDropdown: boolean;
    sortModes: AudioSortModeOption[];
    embeddedTracks: Array<{ trackId: number; label: string }>;
  };
  subtitles: {
    totalCount: number;
    priorityItems: NativeMenuSubtitleItem[]; otherItems: NativeMenuSubtitleItem[];
    filterSet: NativeMenuFilterSet; showFilter: boolean;
  };
  scaleModes: Array<{ id: VideoScaleMode; index: number; label: string; description: string }>;
  applySelection: { audioTrackId: number | null } | null;
}
export interface NativeMenuBuildInput { state: NativeMenuState; options: readonly PlayerOption[]; fallbackAudio?: AudioType | null }
export function mergeNativeMenuOptions(jsOptions: readonly PlayerOption[], javaServers: readonly NativeMenuStateServer[], failedServerNumes: readonly string[]): PlayerOption[];
export function buildNativePlayerMenuModel(input: NativeMenuBuildInput): NativeMenuModel;
```

Como montar cada parte (as funções da web fazem o trabalho; esta lista só diz o que entra em
cada uma):

1. `mergeNativeMenuOptions`: opções do JS primeiro; cada servidor do Java cujo `nume` e cuja
   `canonicalizeServerOptionKey` sejam novos entra como `{ nume, label, embedUrl, providerKind }`.
   Servidor em `failedServerNumes` que ainda não esteja `unavailable` ganha
   `unavailable: true` e `unavailableReason: 'Falhou agora — toque para tentar de novo'`.
2. `grouped = groupEpisodeServersByAudio(opções, { fallbackAudio, activeOptionNume: state.activeServerNume, leadAudio: fallbackAudio === 'DUB' ? 'DUB' : 'LEG' })`,
   como em `AnimePlayer.tsx:2446-2452`.
3. Faixas de áudio viram `AudioTrackOption` com `id: String(t.id)` e
   `language: formatLanguageShortCode(t.language) ?? (t.language || undefined)` (o LibVLC manda
   `por`, `jpn`; a web espera códigos curtos). Ativa: `String(activeAudioTrackId)` ou `null`.
4. Legendas viram `{ id: String(t.id), label, language (mesma normalização), isLocal, format, kind }`;
   `format` e `kind` vêm da `directSubtitles` do servidor ativo com o mesmo rótulo
   (`sourceLabel || label`, sem diferenciar maiúsculas), como na web: o LibVLC não informa o
   formato de um jeito confiável, por isso o estado não o traz. `activeSubId` é `'off'` quando o
   id é -1.
5. `quality = buildPlayerQualityMenuModel({ hlsLevels: [], activeHlsLevel: -1, sortedStreams: state.streams, selectedStreamIdx: state.activeStreamIndex, useNativeVlc: true, effectiveDetectedHeight: state.detectedHeight, activeQualityLabel: <rótulo da stream ativa ou 'Auto'> })`.
   `main.qualityLabel` = rótulo da opção ativa ou `'Auto'`.
6. `buildAudioServerPanelModel` e `buildSubtitlePanelModel` com esses dados, como em
   `PlayerTracksPanel.tsx:198-211`. `audioLabel` = `formatCompactAudioBarLabel` com a faixa ativa
   e `grouped.activeAudio`; `activeStrip` = `buildActiveTrackContextSummary`, como em
   `PlayerTracksPanel.tsx:213-220`.
7. Cartões: campos copiados do `AudioServerCardItem`, com `''`, `null` ou `[]` no lugar de
   `undefined`. Ação do cartão: `none` se ativo, senão `server`. Chips como em
   `PlayerTracksPanel.tsx:805-812`: cartão ativo → `audioTrack` com `Number(chip.id)`; os demais →
   `serverWithAudio` com `chip.id` e `chip.languageKey`.
8. `order[modo] = sortAudioServerCards(cards, modo).map((c) => c.nume)` para os três modos.
9. `filterSet` sai de `groupTrackFilterChipsByCategory`, achatado na ordem dos grupos, com `group`
   e `matchCategory`. No áudio, `showFilter`, `showSort` e `sortIsDropdown` são
   `hasCombinableAudioFilters`, `showAudioSortControl` e `hasSortDropdown`
   (`PlayerTracksPanel.tsx:288-291`); nas legendas, `showFilter` é `showSubFilterRow` (`:307`).
10. Itens de legenda: `trackId = Number(item.id)`. A web só lista legendas do servidor ativo.
11. `main.audioSummary = formatActiveServerLabel(grouped, <label do servidor ativo>)`;
    `main.audioTone = getAudioLabelTone(audioLabel)`; `scaleModes` = `VIDEO_SCALE_OPTIONS` com a
    descrição de `VIDEO_SCALE_DESCRIPTIONS`.
12. `applySelection`: `null`, a não ser que haja pendência, `pendingSelection.serverNume` seja o
    servidor ativo e `tracksReady` seja verdadeiro. Nesse caso,
    `{ audioTrackId: Number(matchPendingAudioTrack(faixas, { trackId: audioChipId || undefined, languageKey: audioLanguageKey || undefined })?.id) || null }`.
    Com `null`, o Java só limpa a pendência.
13. `builtFor` copia `activeServerNume`, `activeAudioTrackId`, `activeSubtitleTrackId` e
    `activeStreamIndex` do estado.

- [ ] **Passo 1: escrever os testes que falham.** Fixture compartilhada no topo do teste: as
  opções `topanimes:DUB:1` (Aniplay, 1080p), `topanimes:DUB:2` (KojimaCDN, 720p),
  `topanimes:LEG:1` (com legenda pt-BR vtt), `hinata:LEG:1`, `torrent:judas:1` (multi-áudio
  pt-BR/ja/en/es, 3 legendas ASS sendo uma `kind: 'signs'`, 1080p, 148 seeds),
  `torrent:erai:2` (LEG, 720p, 2 seeds) e `animesonline:LEG:1` (`unavailable`), com
  `fallbackAudio: 'DUB'`; um `state()` que recebe só o que muda em cada teste.

```ts
it('matches the web audio panel for the same inputs', () => {
  const m = buildNativePlayerMenuModel(input({ activeServerNume: 'topanimes:DUB:1' }));
  expect(m.audio.order['quality-desc']).toEqual(['torrent:judas:1', 'topanimes:DUB:1', 'topanimes:LEG:1', 'topanimes:DUB:2', 'hinata:LEG:1', 'torrent:erai:2', 'animesonline:LEG:1']);
  expect(m.audio.order.seeds).toEqual(['torrent:judas:1', 'torrent:erai:2', 'topanimes:DUB:1', 'topanimes:LEG:1', 'topanimes:DUB:2', 'hinata:LEG:1', 'animesonline:LEG:1']);
  expect(m.audio.filterSet.allChip).toEqual({ label: 'Todos', count: 7 });
  expect(m.audio.filterSet.filters.map((f) => [f.id, f.group, f.matchCategory])).toEqual([
    ['PT', 'language', 'language'], ['JP', 'language', 'language'], ['EN', 'language', 'language'],
    ['ES', 'language', 'language'], ['1080P', 'quality', 'resolution'], ['TORRENT', 'source', 'source'],
  ]);
  expect(m.audio.sortIsDropdown).toBe(true);
});
it('turns chips into LibVLC track actions on the active card and into server actions elsewhere', () => {
  const tracks = [track(1, 'Japonês', 'jpn'), track(2, 'Português (Brasil)', 'por')];
  const onJudas = buildNativePlayerMenuModel(input({ activeServerNume: 'torrent:judas:1', audioTracks: tracks, activeAudioTrackId: 2 }));
  expect(card(onJudas, 'torrent:judas:1').chips.map((c) => c.action)).toEqual([{ kind: 'audioTrack', trackId: 1 }, { kind: 'audioTrack', trackId: 2 }]);
  expect(card(onJudas, 'torrent:erai:2').chips[0].action).toEqual({ kind: 'serverWithAudio', serverNume: 'torrent:erai:2', audioChipId: 'torrent:erai:2:jp', audioLanguageKey: 'JP' });
  expect(card(onJudas, 'torrent:judas:1').action).toEqual({ kind: 'none' });
  expect(card(onJudas, 'hinata:LEG:1').action).toEqual({ kind: 'server', serverNume: 'hinata:LEG:1' });
  expect(onJudas.main.audioLabel).toBe('PT');
});
it('lists the playing server subtitles with LibVLC ids, signs first inside Portuguese', () => {
  const m = buildNativePlayerMenuModel(input({
    activeServerNume: 'torrent:judas:1',
    subtitleTracks: [track(3, 'English (Full)', 'eng'), track(4, 'Português (Brasil)', 'por'), track(5, 'Português (Brasil) [Placas]', 'por')],
    activeSubtitleTrackId: 4,
  }));
  expect(m.subtitles.priorityItems.map((s) => [s.trackId, s.kind, s.formatBadge])).toEqual([[5, 'signs', 'ASS'], [4, 'full', 'ASS']]);
  expect(m.subtitles.otherItems.map((s) => s.trackId)).toEqual([3]);
  expect(m.subtitles.showFilter).toBe(true);
});
it('builds cards from Java servers alone and marks failed ones', () => {
  const m = buildNativePlayerMenuModel({
    options: [],
    fallbackAudio: 'DUB',
    state: state({
      servers: [javaServer('topanimes:1', 'TopAnimes [DUB] · Aniplay'), javaServer('topanimes:2', 'TopAnimes [LEG] · Mixdrop')],
      activeServerNume: 'topanimes:1',
      failedServerNumes: ['topanimes:2'],
    }),
  });
  expect(m.audio.cards.map((c) => c.nume).sort()).toEqual(['topanimes:1', 'topanimes:2']);
  expect(card(m, 'topanimes:2')).toMatchObject({ unavailable: true, unavailableReason: 'Falhou agora — toque para tentar de novo' });
});
it('fills the gear summaries, quality options and scale modes', () => {
  const m = buildNativePlayerMenuModel(input({
    activeServerNume: 'topanimes:DUB:1',
    streams: [{ label: '1080p', url: 'https://x/1080.m3u8' }, { label: '720p', url: 'https://x/720.m3u8' }],
    activeStreamIndex: 0,
  }));
  expect(m.main).toMatchObject({ qualitySummary: 'Resolução manual', qualityLabel: '1080p', audioSummary: 'TopAnimes · Aniplay' });
  expect(m.quality.options).toEqual([
    { streamIndex: 0, label: '1080p', tierBadge: 'Full HD', readOnly: false },
    { streamIndex: 1, label: '720p', tierBadge: 'HD', readOnly: false },
  ]);
  expect(m.scaleModes.find((s) => s.id === 'fill')?.description).toBe('Preenche toda a tela (pode cortar bordas)');
});
it('resolves a pending audio choice only on the requested server once tracks are ready', () => {
  const pending = { serverNume: 'torrent:judas:1', audioChipId: 'pt-BR', audioLanguageKey: 'PT' };
  const tracks = [track(1, 'Japonês', 'jpn'), track(2, 'Português (Brasil)', 'por')];
  const base = { audioTracks: tracks, pendingSelection: pending, tracksReady: true };
  expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'torrent:judas:1' })).applySelection).toEqual({ audioTrackId: 2 });
  expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'topanimes:DUB:1' })).applySelection).toBeNull();
  expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'torrent:judas:1', tracksReady: false })).applySelection).toBeNull();
  expect(buildNativePlayerMenuModel(input({ ...base, activeServerNume: 'torrent:judas:1', pendingSelection: { ...pending, audioChipId: 'en', audioLanguageKey: 'EN' } })).applySelection).toEqual({ audioTrackId: null });
});
it('records the active ids it was built for', () => {
  const m = buildNativePlayerMenuModel(input({ activeServerNume: 'hinata:LEG:1', activeAudioTrackId: 7, activeSubtitleTrackId: -1, activeStreamIndex: 1 }));
  expect(m.builtFor).toEqual({ serverNume: 'hinata:LEG:1', audioTrackId: 7, subtitleTrackId: -1, streamIndex: 1 });
});
it('stays plain JSON below 200 KB with 60 torrents', () => {
  const m = buildNativePlayerMenuModel(sixtyTorrentsInput());
  const json = JSON.stringify(m);
  expect(json.length).toBeLessThan(200_000);
  expect(JSON.parse(json)).toStrictEqual(m);
  expect(m.audio.order.seeds).toHaveLength(60);
});
it('writes the Android contract fixture', async () => {
  const m = buildNativePlayerMenuModel(input({ activeServerNume: 'torrent:judas:1', audioTracks: [track(1, 'Japonês', 'jpn'), track(2, 'Português (Brasil)', 'por')], activeAudioTrackId: 2, subtitleTracks: [track(4, 'Português (Brasil)', 'por')], activeSubtitleTrackId: 4, streams: [{ label: '1080p', url: 'https://x/1080.m3u8' }] }));
  await expect(`${JSON.stringify(m, null, 2)}\n`).toMatchFileSnapshot('../../android/app/src/test/resources/player-menu-model.json');
});
```

- [ ] **Passo 2:** `npx vitest run src/lib/nativePlayerMenu.test.ts` → FAIL (módulo não existe).
- [ ] **Passo 3:** implementar `src/lib/nativePlayerMenu.ts` seguindo a lista acima.
- [ ] **Passo 4:** `npx vitest run src/lib/nativePlayerMenu.test.ts` → PASS; o arquivo
  `android/app/src/test/resources/player-menu-model.json` foi criado. `npm run typecheck` → PASS.
- [ ] **Passo 5: commit** `feat(player): modelo dos menus do player nativo`.

### Tarefa 3: Memória do JavaScript e ponte com o plugin

**Files:**
- Create: `src/lib/nativePlayerMenuStore.ts`, `src/lib/nativePlayerMenuStore.test.ts`,
  `src/lib/nativePlayerMenuBridge.test.ts`
- Modify: `src/lib/nativeVlcPlayer.ts`, `src/App.tsx:3166-3260`,
  `src/components/AnimePlayer.tsx` (prop nova e chamada em `:1487`),
  `src/components/EpisodeWorkspace.tsx:2678`

**Interfaces:**
- Consumes: Tarefa 2 (`NativeMenuState`, `NativeMenuModel`, `NativeMenuBuildInput`,
  `buildNativePlayerMenuModel`); Tarefa 1 (`resolveEpisodeFallbackAudio`).
- Produces:

```ts
// src/lib/nativePlayerMenuStore.ts (sem import do plugin; importa de nativeVlcPlayer.ts só tipos)
export interface NativeMenuLaunchContext { fallbackAudio?: AudioType | null; seriesAudioType?: AudioType | null }
export function rememberNativeMenuLaunch(options: Pick<NativeVlcPlayOptions, 'episodeUrl' | 'options' | 'episodes' | 'seriesTitle' | 'seriesUrl'>, ctx: NativeMenuLaunchContext): void;
export function rememberNativeMenuServers(episodeUrl: string, options: readonly PlayerOption[]): void;
export function resolveNativeMenuInput(state: NativeMenuState): NativeMenuBuildInput;
export function resetNativeMenuStore(): void;

// src/lib/nativeVlcPlayer.ts
// NativeVlcPlayerPlugin ganha:
//   updateMenuModel(options: { episodeUrl: string; revision: number; model: NativeMenuModel }): Promise<{ accepted: boolean }>;
//   addListener(eventName: 'menuState', listenerFunc: (state: NativeMenuState) => void): Promise<{ remove: () => Promise<void> }>;
export async function playWithNativeVlc(options: NativeVlcPlayOptions, menuContext?: NativeMenuLaunchContext): Promise<NativeVlcPlayResult>;
export async function startNativePlayerMenuBridge(): Promise<() => Promise<void>>;
```

Regras da memória: servidores guardados por episódio com a chave `canonicalEpisodeKey`
(`src/lib/favoriteAlerts.ts:36`); ao lembrar, entra só opção com
`canonicalizeServerOptionKey` nova. `playWithNativeVlc` chama
`rememberNativeMenuLaunch` antes de `NativeVlcPlayer.play`; `updateNativeVlcServerOptions` chama
`rememberNativeMenuServers` antes de mandar. `resolveNativeMenuInput` usa `ctx.fallbackAudio` no
episódio aberto e, nos outros, `resolveEpisodeFallbackAudio` com o `audioType` e o `title` do
episódio na lista `episodes`, `ctx.seriesAudioType`, `seriesTitle` e `seriesUrl`. A ponte, a cada
`menuState`, monta o modelo e chama `updateMenuModel` com o mesmo `episodeUrl` e `revision`; se a
montagem lançar erro, só registra `console.warn('[nativePlayerMenu]', erro)` e não responde.

- [ ] **Passo 1: escrever os testes que falham**

```ts
// nativePlayerMenuStore.test.ts
it('remembers launch and later servers for the same episode without duplicates', () => {
  rememberNativeMenuLaunch({ episodeUrl: EP1, options: [aniplay, mixdrop] }, { fallbackAudio: 'DUB' });
  rememberNativeMenuServers(EP1, [mixdrop, hinata]);
  expect(resolveNativeMenuInput(stateFor(EP1)).options.map((o) => o.nume)).toEqual(['a', 'm', 'h']);
});
it('uses the launch fallback for the opened episode and the series rule for drawer episodes', () => {
  rememberNativeMenuLaunch({ episodeUrl: EP1, options: [], episodes: [ep(EP1, 'DUB'), ep(EP2, 'LEG'), ep(EP3)] }, { fallbackAudio: 'DUB', seriesAudioType: 'DUB' });
  expect(resolveNativeMenuInput(stateFor(EP1)).fallbackAudio).toBe('DUB');
  expect(resolveNativeMenuInput(stateFor(EP2)).fallbackAudio).toBe('LEG');
  expect(resolveNativeMenuInput(stateFor(EP3)).fallbackAudio).toBe('DUB');
});
it('returns no JavaScript options for an episode it never saw', () => {
  expect(resolveNativeMenuInput(stateFor('https://topanimes.net/episodio/desconhecido')).options).toEqual([]);
});

// nativePlayerMenuBridge.test.ts: vi.mock('@capacitor/core') com Capacitor.isNativePlatform() → true,
// getPlatform() → 'android' e registerPlugin() → plugin falso que guarda o listener e as chamadas.
it('answers each menuState event with updateMenuModel for the same episode and revision', async () => {
  await startNativePlayerMenuBridge();
  await fakePlugin.emit('menuState', stateFor(EP1, { revision: 9 }));
  expect(fakePlugin.updateMenuModel).toHaveBeenCalledWith(expect.objectContaining({ episodeUrl: EP1, revision: 9 }));
});
```

- [ ] **Passo 2:** `npx vitest run src/lib/nativePlayerMenuStore.test.ts src/lib/nativePlayerMenuBridge.test.ts` → FAIL.
- [ ] **Passo 3:** implementar a memória e a ponte; `App.tsx` chama `startNativePlayerMenuBridge()`
  no mesmo `useEffect` que registra `addNativeVlcEpisodeChangedListener` (`App.tsx:3171`) e a
  desliga na limpeza;
  `AnimePlayer` ganha a prop `seriesAudioType?: AudioType | null` e passa
  `{ fallbackAudio, seriesAudioType }` como segundo argumento de `playWithNativeVlc`;
  `EpisodeWorkspace` passa `seriesAudioType={effectiveSeriesAudioType}`.
- [ ] **Passo 4:** os dois testes → PASS; `npm run typecheck && npm test` → PASS.
- [ ] **Passo 5: commit** `feat(player): ponte do modelo dos menus com o player nativo`.

### Tarefa 4: Ambiente Android, modelo e estado em Java

**Files:**
- Setup (fora do repositório): Android SDK em `/opt/android-sdk`.
- Modify: `android/app/build.gradle` (`testImplementation "org.json:json:20250517"`)
- Create: `android/app/src/main/java/com/topanimes/player/PlayerMenuModel.java`,
  `.../PlayerMenuSnapshot.java`,
  `android/app/src/test/java/com/topanimes/player/PlayerMenuModelTest.java`,
  `.../PlayerMenuSnapshotTest.java`

**Interfaces:**
- Consumes: Tarefa 2 (tipos e `player-menu-model.json`).
- Produces (pacote `com.topanimes.player`):
  - `PlayerMenuModel`: classe final com campos `final` e classes internas `Action` (`kind`, `trackId`, `serverNume`, `audioChipId`,
    `audioLanguageKey`), `Badge`, `Chip`, `Card`, `Filter`, `FilterSet`, `SubtitleItem`,
    `QualityOption`, `ScaleMode`, `ActiveKey`, `Main`, `Strip`, `Quality`, `Audio`, `Subtitles`,
    com os mesmos nomes de campo dos tipos da Tarefa 2 (`order` vira
    `Map<String, List<String>>`; texto opcional vira `""`; objeto opcional vira `null`; número
    ausente vira `-1`). Campos de topo: `episodeUrl`, `revision`, `builtFor`, `main`,
    `activeStrip`, `quality`, `audio`, `subtitles`, `scaleModes`, `applySelection`
    (`Integer audioTrackId`, `null` quando o JSON traz `null`).
  - `static PlayerMenuModel parse(String episodeUrl, long revision, String modelJson)`: devolve
    `null` se o JSON não abrir ou faltar `builtFor`, `main`, `quality`, `audio` ou `subtitles`.
  - `PlayerMenuSnapshot`: classe final com campos de pacote sem `final`, que o Activity e os
    testes preenchem direto, com os nomes de `NativeMenuState` (menos `revision`) e mais os que
    só o Java usa: `float speed = 1f`, `int scaleIndex`, `long positionMs`,
    `String audioOutputMode = ""`. Listas começam vazias, ids ativos em -1, textos em `""` e
    `pendingSelection` em `null`. Classes internas com construtor de todos os campos:
    `Server(String nume, String label, String embedUrl, String providerKind)`,
    `Stream(String label, String url)`,
    `Track(int id, String label, String language, String sourceLabel, boolean isLocal)` e
    `Pending(String serverNume, String audioChipId, String audioLanguageKey)`.
  - `JSONObject toStateJson(long revision)`: as chaves de `NativeMenuState`, pulando faixas com
    id -1.

- [ ] **Passo 1: instalar o SDK e compilar o projeto como está** (antes de qualquer mudança em
  `android/`):

```bash
mkdir -p /opt/android-sdk/cmdline-tools && curl -fsSLo /tmp/cmdline-tools.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip && unzip -q -o /tmp/cmdline-tools.zip -d /opt/android-sdk/cmdline-tools && rm -rf /opt/android-sdk/cmdline-tools/latest && mv /opt/android-sdk/cmdline-tools/cmdline-tools /opt/android-sdk/cmdline-tools/latest
```

```bash
yes | /opt/android-sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=/opt/android-sdk --licenses > /dev/null && /opt/android-sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=/opt/android-sdk "platform-tools" "platforms;android-36"
```

```bash
npm run apk:sync && cd android && ANDROID_HOME=/opt/android-sdk ./gradlew :app:testDebugUnitTest --no-daemon
```

  Esperado: `BUILD SUCCESSFUL`. `git status` não mostra arquivo rastreado alterado pelo sync; se
  mostrar, `git checkout -- android/` (ainda não há mudança nossa ali).
- [ ] **Passo 2: escrever os testes que falham**

```java
// PlayerMenuModelTest.java
@Test public void parsesTheFixtureWrittenByTheJavaScriptBuilder() throws Exception {
    PlayerMenuModel m = PlayerMenuModel.parse("https://topanimes.net/episodio/frieren-28", 7L, readResource("player-menu-model.json"));
    assertNotNull(m);
    assertEquals(7L, m.revision);
    assertEquals("torrent:judas:1", m.builtFor.serverNume);
    assertEquals(7, m.audio.cards.size());
    assertEquals("audioTrack", findCard(m, "torrent:judas:1").chips.get(0).action.kind);
    assertEquals("serverWithAudio", findCard(m, "torrent:erai:2").chips.get(0).action.kind);
    assertEquals(7, m.audio.order.get("seeds").size());
    assertEquals("PT", m.main.audioLabel);
}
@Test public void returnsNullForBrokenOrIncompleteJson() {
    assertNull(PlayerMenuModel.parse("u", 1L, "{"));
    assertNull(PlayerMenuModel.parse("u", 1L, "{}"));
}
@Test public void toleratesMissingOptionalFields() throws Exception {
    PlayerMenuModel m = PlayerMenuModel.parse("u", 1L, readResource("player-menu-model.json").replace("\"activeStrip\": {", "\"activeStripX\": {"));
    assertNotNull(m);
    assertNull(m.activeStrip);
}

// PlayerMenuSnapshotTest.java
@Test public void stateJsonUsesContractKeysAndSkipsTheDisableTrack() throws Exception {
    PlayerMenuSnapshot s = new PlayerMenuSnapshot();
    s.episodeUrl = "https://topanimes.net/episodio/frieren-28";
    s.audioTracks.add(new PlayerMenuSnapshot.Track(-1, "Desativado (Mudo)", "", "", false));
    s.audioTracks.add(new PlayerMenuSnapshot.Track(1, "Japonês", "jpn", "", false));
    JSONObject json = s.toStateJson(3L);
    assertEquals(3L, json.getLong("revision"));
    assertEquals(1, json.getJSONArray("audioTracks").length());
    assertEquals(1, json.getJSONArray("audioTracks").getJSONObject(0).getInt("id"));
    assertTrue(json.isNull("pendingSelection"));
}
```

- [ ] **Passo 3:** `cd android && ANDROID_HOME=/opt/android-sdk ./gradlew :app:testDebugUnitTest --tests 'com.topanimes.player.PlayerMenu*' --no-daemon`
  → FAIL (classes não existem).
- [ ] **Passo 4:** implementar `PlayerMenuModel` e `PlayerMenuSnapshot` e a dependência de teste.
- [ ] **Passo 5:** o mesmo comando → PASS.
- [ ] **Passo 6: commit** `feat(player): modelo e estado dos menus em Java`.

### Tarefa 5: Junção do modelo com o player e arranjo da tela (Java puro)

**Files:**
- Create: `PlayerMenuUiState.java`, `PlayerMenuComposer.java`, `PlayerMenuPlacement.java` (em
  `android/app/src/main/java/com/topanimes/player/`); `PlayerMenuComposerTest.java`,
  `PlayerMenuPlacementTest.java` (em `android/app/src/test/java/com/topanimes/player/`)

**Interfaces:**
- Consumes: Tarefa 4 (`PlayerMenuModel`, `PlayerMenuSnapshot`).
- Produces:

```java
final class PlayerMenuUiState {
    String tab = "audio";                 // "audio" | "subs"
    final List<String> audioFilters = new ArrayList<>();
    boolean audioCombine;
    final List<String> subFilters = new ArrayList<>();
    boolean subCombine;
    String sortMode = "quality-desc";
    final Set<String> expandedCards = new HashSet<>();
    String openMenu;                      // null | "audio-filter" | "audio-sort" | "sub-filter"
    void reset();                         // volta tudo ao padrão (ao fechar o painel)
}
final class PlayerMenuComposer {
    static final class ChipView { final String label; final String tone; final boolean active; final PlayerMenuModel.Action action; }
    static final class CardView { final String nume; final String title; final boolean active; final boolean simple; final PlayerMenuModel.Card card; final List<ChipView> chips; final PlayerMenuModel.Action action; }
    static final class SubtitleView { final int trackId; final String title; final boolean active; final boolean simple; final PlayerMenuModel.SubtitleItem item; }
    static final class StripView { final String server; final String audio; final String subtitle; }
    static final class MainView { final String qualitySummary; final String qualityLabel; final String audioSummary; final String audioLabel; final String audioTone; final String speedLabel; final boolean speedChanged; final String scaleLabel; final boolean scaleChanged; final boolean showRestart; final boolean landscape; }
    static final class QualityView { final boolean single; final List<PlayerMenuModel.QualityOption> options; final int activeStreamIndex; }
    static final class AudioTabView { final int totalCount; final List<CardView> cards; final List<ChipView> embeddedTracks; final boolean showFilter; final boolean showSort; final boolean sortIsDropdown; final String sortMode; final String filterButtonLabel; final PlayerMenuModel.FilterSet filterSet; }
    static final class SubtitleTabView { final int totalCount; final List<SubtitleView> priority; final List<SubtitleView> others; final boolean offActive; final boolean showFilter; final String filterButtonLabel; final PlayerMenuModel.FilterSet filterSet; }

    static boolean acceptsModel(boolean sameEpisode, long lastAcceptedRevision, long incomingRevision);
    static boolean isCurrent(PlayerMenuModel m, PlayerMenuSnapshot s); // builtFor igual aos ids ativos
    static MainView main(PlayerMenuModel m, PlayerMenuSnapshot s);
    static QualityView quality(PlayerMenuModel m, PlayerMenuSnapshot s);
    static StripView strip(PlayerMenuModel m, PlayerMenuSnapshot s);
    static String barLabel(PlayerMenuModel m, PlayerMenuSnapshot s);
    static AudioTabView audioTab(PlayerMenuModel m, PlayerMenuSnapshot s, PlayerMenuUiState ui);
    static SubtitleTabView subtitleTab(PlayerMenuModel m, PlayerMenuSnapshot s, PlayerMenuUiState ui);
    static boolean matchesFilters(List<String> itemKeys, List<String> selected, Map<String, String> matchCategoryById);
    static String formatFilterButtonLabel(List<String> selected, List<PlayerMenuModel.Filter> available);
}
final class PlayerMenuPlacement {
    final boolean sidePanel; final int widthDp; final int maxHeightDp; final int marginDp;
    static PlayerMenuPlacement compute(int screenWidthDp, int screenHeightDp);
    int tracksScrollAreaDp(); // maxHeightDp - 44 (primeira linha) - 12 (respiros)
}
```

Regras da junção (`m` pode ser `null`; a versão simples é o caso `m == null`):
- `acceptsModel`: só `sameEpisode && incomingRevision > lastAcceptedRevision`.
- Sem modelo: cartões simples com os servidores de `s` na ordem do Java, chips simples no cartão
  ativo, legendas todas em "demais" na ordem do Java, sem filtro nem ordenação (`showFilter` e
  `showSort` falsos).
- O que existe e o que está ativo vem de `s`: cartão ativo é o de `s.activeServerNume`; chip ativo
  é o `audioTrack` com o id de `s.activeAudioTrackId`; legenda ativa pelo id;
  `offActive = s.activeSubtitleTrackId == -1`.
- Cartões do modelo na ordem de `order[ui.sortMode]` (`seeds` vira `quality-desc` se não houver
  `sortIsDropdown`), filtrados por `ui.audioFilters`. Antes, `audioTab` e `subtitleTab` tiram de
  `ui` os filtros que não existem no modelo, como `sanitizeActiveTrackFilters` faz na web
  (`PlayerTracksPanel.tsx:254`). Cartão de servidor que o Java não tem some. Servidor do Java que
  o modelo não conhece entra no fim como cartão simples (título = `label`), só sem filtro ativo.
- Ações `audioTrack` e itens de legenda do modelo só aparecem se `m.builtFor.serverNume` for
  `s.activeServerNume` e a faixa existir em `s`. Se o servidor ativo mudou, o cartão que deixou de
  ser o ativo fica sem chips, o cartão ativo mostra chips simples (rótulo do Java, tom slate) com
  as faixas de áudio de `s` (quando houver duas ou mais) e as legendas de `s` aparecem simples,
  todas em "demais", na ordem do Java.
- Faixa de `s` que o modelo não traz entra simples no fim: áudio no fim dos chips do cartão
  ativo; legenda (por exemplo, legenda local recém-carregada) no fim de "demais".
- Qualidade: opções de `s.streams` na ordem do Java; o selo vem do modelo só quando a opção do
  modelo com o mesmo `streamIndex` tem o mesmo rótulo; `single` quando há uma stream ou nenhuma.
- Textos que dependem do ativo (`strip`, `main.qualitySummary`, `main.audioSummary`,
  `main.audioLabel`, `barLabel`) vêm do modelo só se `isCurrent`; senão versão simples: faixa
  "servidor · áudio · Leg: legenda" com os rótulos de `s` ("Sem legenda" quando -1), resumo da
  Qualidade vazio, etiqueta de Qualidade = rótulo da stream ativa ou "Auto", resumo do áudio = label
  do servidor ativo, etiqueta de áudio "Áudio" em tom slate.
- `speedLabel`: "Normal" em 1.0, senão `velocidade + "×"`; `speedChanged` quando ≠ 1.0;
  `scaleLabel` = rótulo do modo ativo (do modelo, ou `SCALE_LABELS` do Java sem modelo);
  `scaleChanged` quando o índice ≠ 0; `showRestart` quando `s.positionMs > 3000`.
- `matchesFilters`: E entre `matchCategory` diferentes, OU dentro da mesma (como
  `matchesTrackFilterSelection`).

- [ ] **Passo 1: escrever os testes que falham**

```java
// PlayerMenuComposerTest.java
@Test public void acceptsOnlyNewerModelsOfTheSameEpisode() {
    assertTrue(PlayerMenuComposer.acceptsModel(true, 4L, 5L));
    assertFalse(PlayerMenuComposer.acceptsModel(true, 5L, 5L));
    assertFalse(PlayerMenuComposer.acceptsModel(false, 0L, 9L));
}
// m(): PlayerMenuModel.parse(EP, 7L, <player-menu-model.json>), montado para judas, áudio 2 e legenda 4.
// judas(): snapshot com os 7 servidores do fixture em SERVER_NUMES (label = nume), judas ativo,
// áudio 1 "Japonês" (jpn) e 2 "Português (Brasil)" (por) com o 2 ativo, legenda 4
// "Português (Brasil)" (por) ativa e a stream "1080p" ativa: o mesmo estado do fixture.
// numes(), labels(), card() e filterLabel() são ajudantes do teste.
@Test public void simpleVersionListsJavaServersTracksAndOff() {
    PlayerMenuSnapshot s = judas();
    s.activeSubtitleTrackId = -1;
    PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(null, s, new PlayerMenuUiState());
    assertEquals(Arrays.asList(SERVER_NUMES), numes(audio.cards));
    assertTrue(audio.cards.get(0).simple);
    assertEquals(Arrays.asList("Japonês", "Português (Brasil)"), labels(card(audio, "torrent:judas:1").chips));
    assertTrue(card(audio, "torrent:judas:1").chips.get(1).active);
    assertFalse(audio.showFilter || audio.showSort);
    PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(null, s, new PlayerMenuUiState());
    assertTrue(subs.priority.isEmpty());
    assertEquals(4, subs.others.get(0).trackId);
    assertTrue(subs.offActive);
    assertEquals("Áudio", PlayerMenuComposer.barLabel(null, s));
}
@Test public void modelCardsFollowSortModeAndFilters() {
    PlayerMenuUiState ui = new PlayerMenuUiState();
    ui.sortMode = "seeds";
    ui.audioFilters.addAll(Arrays.asList("TORRENT", "XX"));
    PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m(), judas(), ui);
    assertEquals(Arrays.asList("torrent:judas:1", "torrent:erai:2"), numes(audio.cards));
    assertEquals(Collections.singletonList("TORRENT"), ui.audioFilters);
    assertEquals(filterLabel(m(), "TORRENT"), audio.filterButtonLabel);
}
@Test public void javaServersMissingFromModelAreAppendedAsSimpleCards() {
    PlayerMenuSnapshot s = judas();
    s.servers.add(new PlayerMenuSnapshot.Server("novo:1", "Servidor novo", "https://x/novo", "other"));
    List<PlayerMenuComposer.CardView> cards = PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()).cards;
    PlayerMenuComposer.CardView last = cards.get(cards.size() - 1);
    assertEquals("novo:1", last.nume);
    assertTrue(last.simple);
    assertEquals("Servidor novo", last.title);
    PlayerMenuUiState filtered = new PlayerMenuUiState();
    filtered.audioFilters.add("TORRENT");
    assertFalse(numes(PlayerMenuComposer.audioTab(m(), s, filtered).cards).contains("novo:1"));
}
@Test public void cardsForServersJavaNoLongerHasAreHidden() {
    PlayerMenuSnapshot s = judas();
    s.servers.removeIf(x -> x.nume.equals("hinata:LEG:1"));
    assertFalse(numes(PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()).cards).contains("hinata:LEG:1"));
}
@Test public void trackActionsFromAModelBuiltForAnotherServerAreHidden() {
    PlayerMenuSnapshot s = judas();
    s.activeServerNume = "hinata:LEG:1";
    PlayerMenuComposer.AudioTabView audio = PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState());
    assertTrue(card(audio, "torrent:judas:1").chips.isEmpty());
    assertTrue(card(audio, "hinata:LEG:1").active);
    assertEquals(Arrays.asList("Japonês", "Português (Brasil)"), labels(card(audio, "hinata:LEG:1").chips));
    PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(m(), s, new PlayerMenuUiState());
    assertTrue(subs.priority.isEmpty());
    assertTrue(subs.others.get(0).simple);
}
@Test public void activeMarksComeFromJavaState() {
    PlayerMenuSnapshot s = judas();
    s.activeAudioTrackId = 1;
    s.activeSubtitleTrackId = -1;
    PlayerMenuComposer.CardView judas = card(PlayerMenuComposer.audioTab(m(), s, new PlayerMenuUiState()), "torrent:judas:1");
    assertTrue(judas.active);
    assertEquals("audioTrack", judas.chips.get(0).action.kind);
    assertTrue(judas.chips.get(0).active);
    assertFalse(judas.chips.get(1).active);
    PlayerMenuComposer.SubtitleTabView subs = PlayerMenuComposer.subtitleTab(m(), s, new PlayerMenuUiState());
    assertTrue(subs.offActive);
    assertFalse(subs.priority.get(0).active);
}
@Test public void activeTextsFallBackToSimpleWhenActiveIdsChanged() {
    PlayerMenuSnapshot s = judas();
    assertEquals("PT", PlayerMenuComposer.barLabel(m(), s));
    assertEquals(m().activeStrip.serverLabel, PlayerMenuComposer.strip(m(), s).server);
    s.activeSubtitleTrackId = -1;
    assertEquals("Áudio", PlayerMenuComposer.barLabel(m(), s));
    PlayerMenuComposer.StripView simple = PlayerMenuComposer.strip(m(), s);
    assertEquals("torrent:judas:1", simple.server);
    assertEquals("Português (Brasil)", simple.audio);
    assertEquals("Sem legenda", simple.subtitle);
}
@Test public void filterButtonLabelMatchesWebRule() {
    assertEquals("Filtrar", PlayerMenuComposer.formatFilterButtonLabel(list(), filters("PT", "Português")));
    assertEquals("Português", PlayerMenuComposer.formatFilterButtonLabel(list("PT"), filters("PT", "Português")));
    assertEquals("PT-BR + 1080p", PlayerMenuComposer.formatFilterButtonLabel(list("PT", "1080P"), filters("PT", "PT-BR", "1080P", "1080p")));
    assertEquals("2 filtros", PlayerMenuComposer.formatFilterButtonLabel(list("PT", "JP"), filters("PT", "Português (Brasil)", "JP", "Japonês")));
    assertEquals("3 filtros", PlayerMenuComposer.formatFilterButtonLabel(list("PT", "JP", "EN"), filters("PT", "PT", "JP", "JP", "EN", "EN")));
}
@Test public void filtersUseAndAcrossCategoriesAndOrWithin() {
    Map<String, String> cat = map("PT", "language", "JP", "language", "1080P", "resolution");
    assertTrue(PlayerMenuComposer.matchesFilters(list("JP", "1080P"), list("PT", "JP", "1080P"), cat));
    assertFalse(PlayerMenuComposer.matchesFilters(list("JP"), list("PT", "1080P"), cat));
}

// PlayerMenuPlacementTest.java
@Test public void landscapePhoneGetsFullHeightSidePanel() {
    PlayerMenuPlacement p = PlayerMenuPlacement.compute(800, 360);
    assertTrue(p.sidePanel);
    assertEquals(420, p.widthDp);
    assertEquals(344, p.maxHeightDp);
    assertTrue(p.tracksScrollAreaDp() >= 280);
}
@Test public void narrowLandscapePhoneCapsWidthAtSixtyPercent() { assertEquals(384, PlayerMenuPlacement.compute(640, 360).widthDp); }
@Test public void portraitPhoneGetsBottomSheet() {
    PlayerMenuPlacement p = PlayerMenuPlacement.compute(360, 800);
    assertFalse(p.sidePanel);
    assertEquals(336, p.widthDp);
    assertEquals(600, p.maxHeightDp);
}
```

- [ ] **Passo 2:** `./gradlew :app:testDebugUnitTest --tests 'com.topanimes.player.PlayerMenu*' --no-daemon` → FAIL.
- [ ] **Passo 3:** implementar as três classes.
- [ ] **Passo 4:** o mesmo comando → PASS.
- [ ] **Passo 5: commit** `feat(player): junção do modelo com o estado do player nativo`.

### Tarefa 6: Java e JavaScript conversando

**Files:**
- Modify: `android/app/src/main/java/com/topanimes/player/NativeVlcPlayerPlugin.java`,
  `android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java`
- Create: `src/lib/nativePlayerMenuContract.test.ts`

**Interfaces:**
- Consumes: Tarefas 3, 4 e 5.
- Produces:
  - `NativeVlcPlayerPlugin.notifyMenuState(JSONObject state)` (estático, como
    `notifyEpisodeChanged`): `notifyListeners("menuState", new JSObject(state.toString()))`.
  - `@PluginMethod updateMenuModel(PluginCall call)`: lê `episodeUrl`, `revision`
    (`readLongParam`) e `model` (`call.getObject`); responde `{ accepted }` com
    `VlcPlayerActivity.applyExternalMenuModel(episodeUrl, revision, model.toString())`.
  - Em `VlcPlayerActivity`:
    - `private PlayerMenuSnapshot buildMenuSnapshot()`: servidores, ativo e falhos dos campos de
      hoje; streams e `currentStreamIdx`; `detectedHeight` de
      `mediaPlayer.getCurrentVideoTrack()` (0 se nulo ou em erro); faixas de
      `getAudioTracks()`/`getSpuTracks()` com os rótulos de `buildTrackLabels` e o idioma de
      `IMedia.Track.language` (a leitura das faixas do `IMedia` vira
      `private Map<Integer, IMedia.Track> readMediaTracks()`, usada também por
      `buildTrackLabels`); `sourceLabel` de `slaveSubtitleLabelsById`; `isLocal` quando esse
      rótulo é `LOCAL_SUBTITLE_LABEL = "Legenda local"` (constante que substitui o texto em
      `:575`); `tracksReady = hasPlaybackStartedForStream`; pendência; velocidade, escala,
      posição e saída de áudio.
    - `private void requestMenuStatePublish()`: junta pedidos em 150 ms no `uiHandler`; só envia
      se o JSON (sem `revision`) mudou desde o último envio; cada envio aumenta
      `menuStateRevision`.
    - `public static boolean applyExternalMenuModel(String episodeUrl, long revision, String modelJson)`:
      como `mergeExternalServerOptions` (`:1024`), sem instância ativa devolve `false`; na thread
      da tela: `parse`, `acceptsModel` (mesmo episódio por `isSameEpisodeUrl`), guarda
      `menuModel` e `menuModelRevision`, aplica `applySelection` se a pendência ainda for do
      servidor ativo e o modelo tiver sido montado para ele (`builtFor.serverNume`): seleciona a
      faixa quando `audioTrackId != null` e limpa a pendência sempre. As Tarefas 7 e 9 acrescentam
      aqui o redesenho do menu aberto e a atualização do botão da barra.
    - `private void clearMenuPendingSelection()`: chamado no início de
      `triggerBestServerFailover(` e de `loadEpisodeInFullscreen(String rawTargetUrl, boolean saveOutgoingProgress)`;
      esse último também zera `menuModel` e `menuModelRevision`.
    - `requestMenuStatePublish()` é chamado em: `prepareAndPlayCurrentStream(boolean)`,
      `markPlaybackStartedForStream()`, o caso `MediaPlayer.Event.ESAdded` do `setEventListener`
      (`:1331`, depois de guardar o rótulo), casos novos `ESDeleted` e `ESSelected` no mesmo
      `switch`, depois de `subtitlesAttached = true` (`:1428`), no fim de
      `onServerOptionsUpdated()` (`:973`) e depois de cada ação do menu.

- [ ] **Passo 1: escrever a guarda do contrato (falha)**

```ts
// src/lib/nativePlayerMenuContract.test.ts (lê os arquivos com readFileSync)
it('uses the same event and method names on both sides', () => {
  expect(pluginJava).toContain('notifyListeners("menuState"');
  expect(pluginJava).toMatch(/@PluginMethod\s+public void updateMenuModel\(PluginCall call\)/);
  expect(bridgeTs).toContain("'menuState'");
  expect(bridgeTs).toContain('updateMenuModel(');
});
it('every state key written by Java exists in NativeMenuState', () => {
  for (const key of keysWritten(snapshotJava)) expect(typesTs).toMatch(new RegExp(`\\b${key}\\??:`));
});
it('every model key read by Java exists in the model types', () => {
  for (const key of keysRead(modelJava)) expect(typesTs).toMatch(new RegExp(`\\b${key}\\??:|'${key}'`));
});
it('clears the pending menu selection on failover and on episode change', () => {
  expect(methodBody(activityJava, 'triggerBestServerFailover(')).toContain('clearMenuPendingSelection();');
  expect(methodBody(activityJava, 'loadEpisodeInFullscreen(String rawTargetUrl, boolean saveOutgoingProgress)')).toContain('clearMenuPendingSelection();');
});
it('starts the menu bridge in App', () => {
  expect(appTsx).toContain('startNativePlayerMenuBridge(');
});
```

  `keysWritten` junta os textos de `put("...")`; `keysRead` junta os de
  `opt*("...")`/`getJSON*("...")`/`get*("...")`; `methodBody` devolve o texto entre a assinatura
  e a chave que fecha o método.
- [ ] **Passo 2:** `npx vitest run src/lib/nativePlayerMenuContract.test.ts` → FAIL.
- [ ] **Passo 3:** implementar o plugin e as partes da `VlcPlayerActivity` listadas.
- [ ] **Passo 4:** `npx vitest run src/lib/nativePlayerMenuContract.test.ts && npm test` → PASS;
  `cd android && ANDROID_HOME=/opt/android-sdk ./gradlew :app:compileDebugJavaWithJavac :app:testDebugUnitTest --no-daemon` → `BUILD SUCCESSFUL`.
- [ ] **Passo 5: commit** `feat(player): player nativo publica o estado e recebe o modelo do menu`.

### Tarefa 7: Desenho do arranjo, da engrenagem, da Qualidade, da Velocidade e da Escala

O visual copia `PlayerSettingsMenu.tsx`: cabeçalho `:95-145`, cartões `:150-270`, ações
`:270-340`, Qualidade `:343-445`, Velocidade `:446-476`, Escala `:477-508`.

**Files:**
- Create: `android/app/src/main/java/com/topanimes/player/PlayerMenuActions.java`,
  `.../PlayerMenuRenderer.java`; ícones em `android/app/src/main/res/drawable/`, convertidos dos
  ícones lucide que a web usa (traço 2, pontas redondas; desenho em
  `node_modules/lucide-react/dist/esm/icons/<nome>.mjs`): `ic_menu_sliders.xml`
  (`sliders-horizontal`), `ic_menu_languages.xml` (`languages`), `ic_menu_gauge.xml` (`gauge`),
  `ic_menu_maximize.xml` (`maximize-2`), `ic_menu_rotate_ccw.xml` (`rotate-ccw`),
  `ic_menu_screen_rotation.xml` (`rotate-cw`, para "Girar tela"), `ic_menu_chevron_right.xml`
  (`chevron-right`) e `ic_menu_check.xml` (`check`). Voltar e fechar usam os já existentes
  `ic_player_arrow_left` e `ic_player_close`.
- Modify: `android/app/src/main/res/layout/activity_vlc_player.xml:538-610` (o cabeçalho ganha
  `vlc_settings_header_tabs` e `vlc_settings_close`; o `ScrollView` ganha o id
  `vlc_settings_scroll`), `VlcPlayerActivity.java` (`openSettingsMenu`, `renderSettingsTab`,
  `onConfigurationChanged`), `src/lib/nativeVlcPlayer.test.ts:395-409`

**Interfaces:**
- Consumes: Tarefa 5 (`MainView`, `QualityView`, `PlayerMenuPlacement`), Tarefa 6
  (`buildMenuSnapshot`, `menuModel`).
- Produces:

```java
interface PlayerMenuActions {
    void openScreen(String screen);   // "main" | "quality" | "speed" | "scale" | "tracks:audio" | "tracks:subs"
    void closeMenu();
    void selectStream(int index);
    void selectSpeed(float speed);
    void selectScale(int index);
    void restartFromBeginning();      // seekByMs(-captureCurrentPositionMs(), "Início")
    void toggleOrientation();
    void selectServer(String nume);
    void selectServerWithAudio(String nume, String audioChipId, String audioLanguageKey); // guarda a pendência e troca
    void selectAudioTrack(int trackId);
    void selectSubtitleTrack(int trackId); // -1 = desativadas
    void pickLocalSubtitle();
    void selectAudioOutput(String modeId, String modeLabel);
    void onMenuUiChanged();           // redesenha a tela aberta
}
final class PlayerMenuRenderer {
    PlayerMenuRenderer(Activity activity, View card, View header, ImageView back, TextView title,
                       LinearLayout headerTabs, ImageButton close, ScrollView scroll, LinearLayout items,
                       PlayerMenuActions actions);
    void applyPlacement(PlayerMenuPlacement placement, boolean tracksPanel);
    void showMain(PlayerMenuComposer.MainView view);
    void showQuality(PlayerMenuComposer.QualityView view, boolean canGoBack);
    void showSpeed(float[] options, float current, boolean canGoBack);
    void showScale(List<PlayerMenuModel.ScaleMode> modes, int currentIndex, boolean canGoBack); // sem modelo: rótulos de SCALE_LABELS, sem descrição
}
```

  No Activity, o campo `private PlayerMenuRenderer menuRenderer` é criado em `onCreate`, depois
  dos `findViewById` do menu (`:671`), com o próprio Activity como `PlayerMenuActions`.
  `openSettingsMenu(String tab)` passa a: guardar a tela em `settingsTab` (o campo que
  `renderSettingsTab` já usa), calcular `PlayerMenuPlacement.compute` pela `Configuration`, chamar
  `applyPlacement` e desenhar a tela pedida; `cast*` continua em `renderSettingsTab`. Tocar fora
  continua fechando, como hoje. A ação da Velocidade, da Escala e da Qualidade reaproveita o
  código das abas antigas (`:4336-4405`) em métodos `selectStream`, `selectSpeed` e
  `selectScale`. `private void refreshOpenSettingsMenu()` reaplica o arranjo e redesenha
  `settingsTab` se o menu estiver aberto; é chamado no fim de `onConfigurationChanged` e de
  `applyExternalMenuModel`. A Qualidade com qualidade única mostra a linha sem toque "Qualidade
  única disponível neste servidor". Os quatro cartões da engrenagem cabem sem rolar a 800×360 dp:
  até 64 dp de altura cada e 6 dp entre eles, abaixo do cabeçalho de 44 dp
  (44 + 4 × 64 + 3 × 6 = 318 dp, dentro dos 344 dp do painel).

  Nesta tarefa saem o ramo `main` de `renderSettingsTab` (`:3894`) e as abas `quality`, `speed`
  e `scale`. As abas `servers`, `audio` e `subs` ficam até a Tarefa 8; até lá,
  `openScreen("tracks:audio")` abre `renderSettingsTab("servers")` e `openScreen("tracks:subs")`
  abre `renderSettingsTab("subs")`.

- [ ] **Passo 1: reescrever o teste da linha 395 (falha)**

```ts
it('draws the gear, quality, speed and scale screens with PlayerMenuRenderer', () => {
  assert.match(activityJava, /btnQuality\.setOnClickListener\(v -> openSettingsMenu\("quality"\)\)/);
  assert.doesNotMatch(activityJava, /"(main|speed|scale|quality)"\.equals\(tab\)/);
  assert.doesNotMatch(activityJava, /addSettingsRow\("(Servidor|Velocidade|Áudio|Escala de Tela)"/);
  assert.match(activityJava, /menuRenderer\.showMain\(/);
  assert.match(activityJava, /menuRenderer\.showQuality\(/);
  assert.match(activityJava, /menuRenderer\.applyPlacement\(PlayerMenuPlacement\.compute\(/);
  assert.match(
    activityJava,
    /public void onConfigurationChanged\(Configuration newConfig\) \{(?:(?!\n {4}\})[\s\S])*refreshOpenSettingsMenu\(\);/
  );
});
```

- [ ] **Passo 2:** `npm run test:node` → FAIL nesse teste.
- [ ] **Passo 3:** implementar o desenhista, os ícones, o layout e a troca no `VlcPlayerActivity`.
- [ ] **Passo 4:** `npm run test:node` → PASS;
  `./gradlew :app:compileDebugJavaWithJavac :app:testDebugUnitTest --no-daemon` → `BUILD SUCCESSFUL`.
- [ ] **Passo 5: commit** `feat(player): engrenagem e Qualidade do player nativo no visual da web`.

### Tarefa 8: Desenho do painel "Áudio e Legendas"

O visual copia `PlayerTracksPanel.tsx`: faixa "Ativo" `:1390-1400`, abas `:1402-1430`, filtro e
ordenação do áudio `:400-700`, cartões `:712-920`, filtro das legendas `:980-1170`, lista de
legendas e "Desativadas" `:1175-1245`. Fora: estilo da legenda (`:1250` em diante).

**Files:**
- Modify: `PlayerMenuRenderer.java`, `VlcPlayerActivity.java`, `src/lib/nativeVlcPlayer.test.ts`
- Create: ícones, do mesmo jeito da Tarefa 7: `ic_menu_filter.xml` (`filter`),
  `ic_menu_arrow_up_down.xml` (`arrow-up-down`, ordenação em lista), `ic_menu_sort_asc.xml`
  (`arrow-up-narrow-wide`) e `ic_menu_sort_desc.xml` (`arrow-down-wide-narrow`) para a
  alternância de ordem (`PlayerTracksPanel.tsx:648-652`), `ic_menu_chevron_down.xml`
  (`chevron-down`), `ic_menu_upload.xml` (`upload`) e `ic_menu_play.xml` (`play`, na faixa
  "Ativo")

**Interfaces:**
- Consumes: Tarefa 5 (`AudioTabView`, `SubtitleTabView`, `StripView`, `PlayerMenuUiState`),
  Tarefa 7 (`PlayerMenuActions`, `applyPlacement`).
- Produces: `void showTracks(PlayerMenuComposer.AudioTabView audio, PlayerMenuComposer.SubtitleTabView subs, PlayerMenuComposer.StripView strip, PlayerMenuUiState ui, boolean canGoBack)`
  em `PlayerMenuRenderer`; no Activity, `private final PlayerMenuUiState menuUiState = new PlayerMenuUiState();`,
  passado a `showTracks` e zerado com `menuUiState.reset()` em `closeSettingsMenu()`.

  Primeira linha fixa (em `header`): voltar só quando `canGoBack`, abas "Áudio (N)" e
  "Legendas (M)" (só "Áudio"/"Legendas" quando o número é 0) e fechar. Dentro do `scroll`, nesta
  ordem: faixa "Ativo", linha de filtro e ordenação, a lista e, no fim, "SAÍDA DE ÁUDIO" com os
  modos (`AUDIO_OUTPUT_IDS`/`AUDIO_OUTPUT_LABELS`) na aba Áudio ou "Carregar legenda local
  (.srt / .vtt / .ass)" na aba Legendas. Os menus de filtro e de ordenação abrem dentro do painel,
  logo abaixo da linha deles, com "Todos (N)" no topo e "Combinar filtros" no fim, como na web;
  tocar fora deles fecha o menu. Chips: até 3 visíveis e "+N áudios"/"Menos", guardando o cartão
  aberto em `ui.expandedCards`. Sem cartões e com faixas, a aba Áudio mostra a lista simples das
  faixas. Abrir pela engrenagem passa `canGoBack = true`; pelos botões da barra, `false`.
  `ui.reset()` ao fechar o painel. Cartão indisponível continua tocável, como na web (tocar tenta
  aquele servidor).

  Nesta tarefa saem as abas antigas `servers`, `audio` e `subs` e o desvio da Tarefa 7, e o botão
  `btnTracks` passa a abrir `openSettingsMenu("tracks:audio")`, como o da web.

- [ ] **Passo 1: teste que falha** (em `nativeVlcPlayer.test.ts`)

```ts
// Os testes novos ficam no describe da linha 295, que já lê activityJava; rendererJava,
// layoutXml e gradle são lidos do mesmo jeito, com readFileSync.
it('draws the Áudio e Legendas panel with only the first row fixed', () => {
  assert.match(rendererJava, /void showTracks\(/);
  assert.match(rendererJava, /headerTabs\.setVisibility\(View\.VISIBLE\)/);
  assert.match(rendererJava, /"Escolha o áudio \(1 clique\)/);
  assert.match(rendererJava, /"SAÍDA DE ÁUDIO"/);
  assert.match(rendererJava, /"Carregar legenda local \(\.srt \/ \.vtt \/ \.ass\)"/);
  assert.match(rendererJava, /"Combinar filtros"/);
  assert.match(activityJava, /menuUiState\.reset\(\)/);
  assert.match(activityJava, /btnTracks\.setOnClickListener\(v -> openSettingsMenu\("tracks:audio"\)\)/);
  assert.doesNotMatch(activityJava, /"(servers|subs|audio)"\.equals\(tab\)/);
});
```

- [ ] **Passo 2:** `npm run test:node` → FAIL.
- [ ] **Passo 3:** implementar `showTracks` e ligar `openScreen("tracks:audio" | "tracks:subs")`.
- [ ] **Passo 4:** `npm run test:node` → PASS; Gradle compila e os testes JUnit passam.
- [ ] **Passo 5: commit** `feat(player): painel Áudio e Legendas do player nativo`.

### Tarefa 9: Botão "Áudio e legendas" na barra

**Files:**
- Create: `android/app/src/main/res/drawable/ic_player_languages.xml` (lucide `languages`)
- Modify: `activity_vlc_player.xml:484-493` (o `ImageButton` `vlc_btn_tracks` vira um
  `LinearLayout` horizontal com o mesmo id, `contentDescription="Áudio e legendas"`, altura
  34 dp, com `ImageView` `vlc_btn_tracks_icon` de 20 dp e `TextView` `vlc_btn_tracks_label`
  monoespaçado, 11 sp, negrito), `VlcPlayerActivity.java` (campos, clique, `adjustResponsiveHud`,
  `updateTracksButton()`), `src/lib/nativeVlcPlayer.test.ts`

**Interfaces:**
- Consumes: Tarefa 5 (`PlayerMenuComposer.barLabel`), Tarefa 8 (o clique já abre
  `openSettingsMenu("tracks:audio")`).
- Produces: `private void updateTracksButton()`, chamado depois de aplicar um modelo, de
  publicar o estado e de abrir ou fechar o menu.

- [ ] **Passo 1: teste que falha**

```ts
it('turns the subtitles button into the web Áudio e legendas button', () => {
  assert.match(layoutXml, /android:id="@\+id\/vlc_btn_tracks"[\s\S]*?android:contentDescription="Áudio e legendas"/);
  assert.match(layoutXml, /@drawable\/ic_player_languages/);
  assert.match(activityJava, /screenWidthDp >= 640/);
  assert.match(activityJava, /btnTracks\.setVisibility\(ultraNarrow \? View\.GONE : View\.VISIBLE\)/);
});
```

- [ ] **Passo 2:** `npm run test:node` → FAIL.
- [ ] **Passo 3:** implementar o layout, o ícone e `updateTracksButton()` com as cores das
  Global Constraints.
- [ ] **Passo 4:** `npm run test:node` → PASS; Gradle compila.
- [ ] **Passo 5: commit** `feat(player): botão Áudio e legendas na barra do player nativo`.

### Tarefa 10: APK de teste, menu simples para conferência e verificação final

O APK de debug instala ao lado do app que já está no celular (pacote com `.debug` no fim e nome
"Anisync (teste)"), sem apagar os dados do app de verdade.

**Files:**
- Modify: `android/app/build.gradle` (`buildTypes { debug { applicationIdSuffix ".debug" } }`),
  `VlcPlayerActivity.java`, `src/lib/nativeVlcPlayer.test.ts`
- Create: `android/app/src/debug/res/values/strings.xml` (`app_name` e `title_activity_main` =
  "Anisync (teste)")

**Interfaces:**
- Consumes: Tarefas 6 a 9.
- Produces: `private boolean ignoreMenuModelForDebug`. Só quando
  `(getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0`, um toque longo na
  engrenagem alterna esse campo e mostra o Toast "Menu simples (teste): ligado" ou
  "...: desligado". Ligado, o `PlayerMenuComposer` recebe `null` no lugar do modelo.

- [ ] **Passo 1: teste que falha**

```ts
it('offers the simple-menu switch only in debuggable builds', () => {
  assert.match(activityJava, /FLAG_DEBUGGABLE[\s\S]{0,400}ignoreMenuModelForDebug/);
  assert.match(gradle, /applicationIdSuffix "\.debug"/);
});
```

- [ ] **Passo 2:** `npm run test:node` → FAIL.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4: verificação completa**
  `npm run validate` → PASS;
  `cd android && ANDROID_HOME=/opt/android-sdk ./gradlew :app:checkReleaseAarMetadata :app:compileReleaseJavaWithJavac :app:testDebugUnitTest --no-daemon` → `BUILD SUCCESSFUL`;
  `npm run apk:build` → `android/app/build/outputs/apk/debug/app-debug.apk` existe.
- [ ] **Passo 5: commit** `feat(player): APK de teste ao lado do app e menu simples para conferência`
  e push para `claude/awesome-hawking-f3k28f`.
- [ ] **Passo 6: entregar o APK ao usuário** com `SendUserFile` (`display: 'attach'`) e a lista
  de conferência no celular da spec ("Como saber que funcionou"), mais: ligar o menu simples
  (toque longo na engrenagem) e ver os mesmos menus sem selos nem filtros.
