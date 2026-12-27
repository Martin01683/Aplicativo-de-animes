import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../lib/settings';
import { QualityId, QualitySource, ReleaseType, Resolution } from '../../lib/releases/types';
import { BackupExportModal } from './BackupExportModal';
import { BackupImportModal } from './BackupImportModal';
import { ReleasesSettingsHub } from './ReleasesSettingsHub';
import { TorrentReleasesModal } from './TorrentReleasesModal';

const mockApiFetch = vi.hoisted(() => vi.fn());

vi.mock('../../lib/apiClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/apiClient')>();
  return {
    ...actual,
    apiFetch: mockApiFetch,
  };
});

function StatefulHub({
  isNativeAndroid = false,
  initialSubTab,
  nyaa,
}: {
  isNativeAndroid?: boolean;
  initialSubTab?: 'profiles' | 'quality' | 'customFormats' | 'indexers';
  nyaa?: object;
}) {
  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...DEFAULT_APP_SETTINGS,
    mediaReleases: {
      ...DEFAULT_APP_SETTINGS.mediaReleases,
      qualityDefinitions: DEFAULT_APP_SETTINGS.mediaReleases.qualityDefinitions.map((d) => ({ ...d })),
      qualityProfiles: DEFAULT_APP_SETTINGS.mediaReleases.qualityProfiles.map((p) => ({
        ...p,
        items: p.items.map((it) => ({ ...it })),
        formatScores: { ...p.formatScores },
      })),
      customFormats: [...DEFAULT_APP_SETTINGS.mediaReleases.customFormats],
      animeOverrides: { ...DEFAULT_APP_SETTINGS.mediaReleases.animeOverrides },
    },
    torrentIndexers: {
      indexers: DEFAULT_APP_SETTINGS.torrentIndexers.indexers.map((i) => ({
        ...i,
        ...nyaa,
        categories: [...i.categories],
        seeding: { ...i.seeding },
      })),
      options: {
        ...DEFAULT_APP_SETTINGS.torrentIndexers.options,
        seeding: { ...DEFAULT_APP_SETTINGS.torrentIndexers.options.seeding },
      },
    },
  }));

  return (
    <ReleasesSettingsHub
      settings={settings}
      isNativeAndroid={isNativeAndroid}
      initialSubTab={initialSubTab}
      onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
    />
  );
}

describe('ReleasesSettingsHub UI', () => {
  afterEach(() => {
    cleanup();
    mockApiFetch.mockReset();
  });

  it('renders the 5 release subtabs without Release Profiles or Tags and allows creating a Quality Profile', () => {
    render(<StatefulHub />);

    expect(screen.getByText('Perfis de Qualidade')).toBeTruthy();
    expect(screen.queryByText('Perfis de Lançamentos')).toBeNull();
    expect(document.querySelector('[data-releases-subtab="tags"]')).toBeNull();
    expect(document.querySelectorAll('[data-releases-subtab]').length).toBe(5);
    // Default 3 anime profiles are pre-loaded with Active/Paused toggle and no "Definir padrão" button
    expect(screen.getByText('Legendado — Prioridade pontuação')).toBeTruthy();
    expect(screen.getByText('Legendado — Prioridade qualidade')).toBeTruthy();
    expect(screen.getAllByText('Dublado').length).toBeGreaterThan(0);
    expect(screen.queryByText('Definir padrão')).toBeNull();

    // Pause / resume toggle works on quality profiles
    const toggleQualBtn = document.querySelector(
      '[data-toggle-quality-profile-btn="qp-legendado-qualidade"]'
    ) as HTMLElement;
    expect(toggleQualBtn.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggleQualBtn);
    expect(toggleQualBtn.getAttribute('aria-checked')).toBe('true');

    // Create a new Quality Profile and verify audio category + 3-mode switcher (Qualidades / Grupos / Tamanhos)
    fireEvent.click(document.querySelector('[data-new-quality-profile-btn="true"]')!);
    fireEvent.change(screen.getByLabelText('Nome do perfil de qualidade'), {
      target: { value: 'Anime 1080p Personalizado' },
    });
    fireEvent.change(screen.getByLabelText('Categoria de áudio no player'), {
      target: { value: 'DUB' },
    });
    fireEvent.click(document.querySelector('[data-qp-mode-btn="groups"]')!);
    expect(document.querySelector('[data-qp-mode-btn="groups"]')?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(document.querySelector('[data-qp-mode-btn="sizes"]')!);
    expect(document.querySelector('[data-qp-mode-btn="sizes"]')?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(document.querySelector('[data-save-quality-profile-btn="true"]')!);
    expect(screen.getByText('Anime 1080p Personalizado')).toBeTruthy();
  });

  it('renders all 22 Quality Definitions and restores defaults cleanly', () => {
    render(<StatefulHub initialSubTab="quality" />);

    const rows = document.querySelectorAll('[data-quality-def-row]');
    expect(rows.length).toBe(22);

    const webdl1080Min = screen.getByLabelText('WEBDL-1080p mínimo MB por minuto') as HTMLInputElement;
    fireEvent.change(webdl1080Min, { target: { value: '12' } });
    expect(webdl1080Min.value).toBe('12');

    fireEvent.click(document.querySelector('[data-reset-quality-defs-btn="true"]')!);
    fireEvent.click(document.querySelector('[data-confirm-reset-quality-all-btn="true"]')!);
    expect(webdl1080Min.value).toBe('4');
  });

  it('preloads the 15 default Custom Formats, omits scattered import/export buttons, and evaluates titles in the live tester', () => {
    render(<StatefulHub initialSubTab="customFormats" />);

    expect(document.querySelectorAll('[data-custom-format-card]').length).toBe(15);
    expect(screen.getByText('Fansubs PT-BR')).toBeTruthy();
    expect(screen.getAllByText('Erai-raws').length).toBeGreaterThan(0);

    // No scattered import/export buttons or Mostrar avançadas inside Torrents e Releases
    expect(document.querySelector('[data-open-import-cf-btn="true"]')).toBeNull();
    expect(document.querySelector('[data-export-all-cf-btn="true"]')).toBeNull();
    expect(document.querySelector('[data-toggle-advanced-releases-btn="true"]')).toBeNull();
    expect(document.querySelector('[data-open-backup-import-btn="true"]')).toBeNull();
    expect(document.querySelector('[data-export-release-bundle-btn="true"]')).toBeNull();

    // Open live tester and test an Erai-raws PT-BR release against Legendado — Prioridade pontuação
    fireEvent.click(document.querySelector('[data-toggle-cf-tester-btn="true"]')!);
    const testerInput = screen.getByLabelText('Título de lançamento para testar');
    fireEvent.change(testerInput, {
      target: { value: '[Erai-raws] Sousou no Frieren - 01 [1080p][Multiple Subtitle][POR-BR].mkv' },
    });
    const tester = document.querySelector('[data-cf-live-tester="true"]') as HTMLElement;
    expect(tester).not.toBeNull();
    expect(tester.textContent).toContain('Erai-raws');
    expect(tester.textContent).toContain('Aprovado');
  });

  it('shows Nyaa additionalParameters and safety filters directly without Mostrar avançadas or Categorias do Nyaa', () => {
    render(<StatefulHub initialSubTab="indexers" />);

    expect(screen.queryByText(/Mostrar avançadas/i)).toBeNull();

    const nyaaCard = document.querySelector('[data-indexer-card="nyaa"]') as HTMLElement;
    const configBtn = nyaaCard.querySelector('button[type="button"]:not([role="switch"])')!;
    fireEvent.click(configBtn);

    // "Categorias do Nyaa" was removed; "Parâmetros adicionais" and safety filters are always visible
    expect(screen.queryByText('Categorias do Nyaa')).toBeNull();
    expect(screen.queryByText(/Mostrar avançadas/i)).toBeNull();

    const extraInput = document.querySelector(
      '[data-additional-params-input="true"]'
    ) as HTMLInputElement;
    expect(extraInput).not.toBeNull();
    expect(extraInput.value).toBe('&cats=1_0&filter=1');

    // Clicking "Apenas confiáveis" syncs additionalParameters to filter=2
    fireEvent.click(document.querySelector('[data-nyaa-filter-option="2"]')!);
    expect(extraInput.value).toBe('&cats=1_0&filter=2');

    // Toggling "Extensões personalizadas" reveals the custom blocked extensions input
    expect(document.querySelector('[data-custom-blocked-ext-input="true"]')).toBeNull();
    fireEvent.click(screen.getByText('Extensões personalizadas'));
    const extInput = document.querySelector(
      '[data-custom-blocked-ext-input="true"]'
    ) as HTMLInputElement;
    expect(extInput).not.toBeNull();
    fireEvent.change(extInput, { target: { value: '.lnk, .scr' } });

    // Individual seeding defaults to "global", explains current global state, and supports 3 explicit modes
    const seedingSelect = screen.getByLabelText('Semeadura após baixar') as HTMLSelectElement;
    expect(seedingSelect.value).toBe('global');
    expect(screen.getByText(/hoje desativada: para em 100%/i)).toBeTruthy();
    expect(screen.queryByLabelText('Proporção de semeadura')).toBeNull();

    // "Não semear neste indexador" keeps fields hidden and explains override over global
    fireEvent.change(seedingSelect, { target: { value: 'disabled' } });
    expect(seedingSelect.value).toBe('disabled');
    expect(screen.getByText(/mesmo com a semeadura global ativada/i)).toBeTruthy();
    expect(screen.queryByLabelText('Proporção de semeadura')).toBeNull();

    // "Usar regras próprias" explains it works even with global disabled and reveals criteria fields
    fireEvent.change(seedingSelect, { target: { value: 'custom' } });
    expect(seedingSelect.value).toBe('custom');
    expect(screen.getByText(/mesmo com a semeadura global desativada/i)).toBeTruthy();
    expect(screen.getByLabelText('Proporção de semeadura')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-save-indexer-btn="true"]')!);
    expect(within(nyaaCard).getByText('Semeadura própria')).toBeTruthy();
  });

  it('centralizes selective Export and Paste/File Import inside BackupExportModal and BackupImportModal', () => {
    const onExport = vi.fn();
    const onCloseExport = vi.fn();

    render(
      <BackupExportModal
        settings={DEFAULT_APP_SETTINGS}
        isNativeAndroid={false}
        onExport={onExport}
        onClose={onCloseExport}
      />
    );

    expect(document.querySelector('[data-backup-export-modal="true"]')).not.toBeNull();
    // Switch to Torrents & Releases only preset -> generates standalone release bundle
    fireEvent.click(document.querySelector('[data-export-preset-releases="true"]')!);
    fireEvent.click(document.querySelector('[data-confirm-backup-export-btn="true"]')!);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onExport.mock.calls[0][0].filename).toBe('anisync-torrents-releases.json');
    expect(typeof onExport.mock.calls[0][0].content).toBe('string');

    cleanup();

    const onApply = vi.fn();
    const onCloseImport = vi.fn();
    render(
      <BackupImportModal
        currentReleaseConfig={DEFAULT_APP_SETTINGS.mediaReleases}
        currentIndexersSettings={DEFAULT_APP_SETTINGS.torrentIndexers}
        onApply={onApply}
        onClose={onCloseImport}
      />
    );

    // Switch to "Colar JSON" and paste a single Custom Format JSON
    fireEvent.click(document.querySelector('[data-backup-import-paste-tab="true"]')!);
    fireEvent.change(document.querySelector('[data-backup-paste-textarea="true"]')!, {
      target: {
        value: JSON.stringify({
          name: 'Grupo Customizado Teste',
          includeCustomFormatWhenRenaming: false,
          specifications: [
            {
              name: 'Grupo Regex',
              implementation: 'ReleaseTitleSpecification',
              negate: false,
              required: true,
              fields: { value: '\\[Erai-raws\\]' },
            },
          ],
        }),
      },
    });
    fireEvent.click(document.querySelector('[data-backup-import-parse-btn="true"]')!);
    expect(document.querySelector('[data-backup-import-preview="true"]')).not.toBeNull();
    expect(screen.getByText('Grupo Customizado Teste')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-confirm-backup-import-btn="true"]')!);
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(
      onApply.mock.calls[0][0].mediaReleases.customFormats.some(
        (cf: { name: string }) => cf.name === 'Grupo Customizado Teste'
      )
    ).toBe(true);
  });

  it('renders Nyaa indexer with capability pills and adds a Torznab indexer', () => {
    render(<StatefulHub initialSubTab="indexers" />);

    const nyaaCard = document.querySelector('[data-indexer-card="nyaa"]') as HTMLElement;
    expect(nyaaCard).not.toBeNull();
    expect(nyaaCard.textContent).toContain('Nyaa');
    expect(nyaaCard.textContent).toContain('RSS');
    expect(nyaaCard.textContent).toContain('Pesquisa automática');
    expect(nyaaCard.textContent).toContain('Pesquisa interativa');

    // Add Torznab indexer via "+" card
    fireEvent.click(document.querySelector('[data-add-indexer-card="true"]')!);
    fireEvent.change(screen.getByLabelText('Nome do indexador'), {
      target: { value: 'Meu Torznab' },
    });
    fireEvent.change(screen.getByLabelText('URL do indexador'), {
      target: { value: 'http://192.168.1.50:9696/1/api' },
    });
    fireEvent.click(document.querySelector('[data-save-indexer-btn="true"]')!);
    expect(screen.getByText('Meu Torznab')).toBeTruthy();
    expect(document.querySelector('[data-releases-subtab="tags"]')).toBeNull();
  });

  it('chooses in one place the files that make a torrent be refused, also from an older setting', () => {
    render(<StatefulHub initialSubTab="indexers" nyaa={{ rejectBlockedExtensions: true }} />);
    const open = () => fireEvent.click(document.querySelector('[data-indexer-card="nyaa"] button[type="button"]:not([role="switch"])')!);
    const refused = () => {
      const group = screen.getByRole('group', { name: 'Recusar torrents que tragam' });
      return within(group).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
    };
    open();
    expect(screen.queryByText(/hashes/)).toBeNull();
    expect(refused()).toEqual(['Executáveis (.exe, .bat, .sh)', 'Arquivos perigosos (.lnk, .scr, .js)']);
    fireEvent.click(screen.getByRole('button', { name: /^Executáveis/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Arquivos perigosos/ }));
    expect(refused()).toEqual([]);
    fireEvent.click(document.querySelector('[data-save-indexer-btn="true"]')!);
    open();
    expect(refused()).toEqual([]);
  });

  it('restores the original Nyaa, leaves its copies alone, says what it did and can undo it', () => {
    render(<StatefulHub initialSubTab="indexers" />);
    const card = (id: string) => document.querySelector<HTMLElement>(`[data-indexer-card="${id}"]`)!;
    const restore = () => fireEvent.click(screen.getByRole('button', { name: 'Restaurar padrão do Nyaa' }));
    const save = () => fireEvent.click(document.querySelector('[data-save-indexer-btn="true"]')!);

    restore();
    expect(screen.getByRole('status').textContent).toContain('O Nyaa já está na configuração padrão');

    fireEvent.click(screen.getByRole('button', { name: 'Clonar indexador Nyaa' }));
    save();
    fireEvent.click(screen.getByRole('switch', { name: 'Ativar indexador Nyaa' }));
    expect(card('nyaa').textContent).not.toContain('Nyaa (Cópia)');
    const ids = () => [...document.querySelectorAll('[data-indexer-card]')].map((c) => c.getAttribute('data-indexer-card'));
    const before = ids();

    restore();
    expect(screen.getByRole('switch', { name: 'Ativar indexador Nyaa' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Nyaa (Cópia)')).toBeInTheDocument();
    expect(ids()).toEqual(before);
    expect(screen.getByRole('status').textContent).toContain('Nyaa restaurado');

    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }));
    expect(screen.getByRole('switch', { name: 'Ativar indexador Nyaa' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('supports drag-and-drop handles, creating groups, moving qualities across groups, and ungrouping in QualityProfileEditorModal', () => {
    render(<StatefulHub />);

    // Open "Dublado" profile editor
    const dubCard = document.querySelector('[data-quality-profile-card="qp-dublado"]') as HTMLElement;
    expect(dubCard).not.toBeNull();
    fireEvent.click(dubCard.querySelector('[data-edit-quality-profile-btn="qp-dublado"]')!);

    // In default Qualidades mode, drag handles exist on top-level qualities & groups
    expect(document.querySelector('[data-qp-items-list="true"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-qp-drag-handle]').length).toBeGreaterThan(5);

    // Switch to Editar grupos mode
    fireEvent.click(document.querySelector('[data-qp-mode-btn="groups"]')!);
    expect(document.querySelectorAll('[data-qp-group-dropzone]').length).toBeGreaterThan(0);

    // Create a new group from standalone Bluray-1080p (id = 7)
    const createGroupBtn = document.querySelector('[data-create-group-btn="7"]') as HTMLElement;
    expect(createGroupBtn).not.toBeNull();
    fireEvent.click(createGroupBtn);

    // Bluray-1080p is now inside a nested group container (not root)
    const blurayRow = document.querySelector('[data-qp-quality-row="7"]') as HTMLElement;
    expect(blurayRow).not.toBeNull();
    expect(blurayRow.getAttribute('data-qp-container')).toMatch(/^g-/);

    // Open quick move menu on Bluray-1080p and pull it back out of the group
    fireEvent.click(screen.getByLabelText('Mover Bluray-1080p'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mover para fora do grupo' }));

    // Ensure no awkward "Corte" pill appears inside the quality editor rows
    expect(screen.queryByText('Corte')).toBeNull();

    const blurayRowAfter = document.querySelector('[data-qp-quality-row="7"]') as HTMLElement;
    expect(blurayRowAfter.getAttribute('data-qp-container')).toBe('root');
  });
});

describe('TorrentReleasesModal UI', () => {
  afterEach(() => {
    cleanup();
    mockApiFetch.mockReset();
  });

  it('lists approved and rejected releases and separates Assistir (stream) from Baixar (download)', async () => {
    const sampleApproved = {
      candidate: {
        id: 'rel-1',
        infoHash: '1'.repeat(40),
        title: '[SubsPlease] Sousou no Frieren - 01 (1080p) [ABC123].mkv',
        indexerId: 'nyaa',
        indexerName: 'Nyaa',
        indexerPriority: 25,
        sizeBytes: 1400 * 1024 * 1024,
        seeders: 120,
        leechers: 15,
        indexerFlags: 0,
        magnetUri: 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      parsed: {
        rawTitle: '[SubsPlease] Sousou no Frieren - 01 (1080p) [ABC123].mkv',
        normalizedTitle: 'subsplease sousou no frieren 01 1080p',
        seriesTitle: 'Sousou no Frieren',
        qualityId: QualityId.WEBDL1080p,
        source: QualitySource.Web,
        resolution: Resolution.R1080p,
        revision: { version: 1, real: 0, isRepack: false, isProper: false },
        releaseGroup: 'SubsPlease',
        seasonNumber: 1,
        episodeNumbers: [1],
        absoluteEpisodeNumbers: [1],
        episodeRange: null,
        isSeasonPack: false,
        releaseType: ReleaseType.SingleEpisode,
        languages: [8],
        isDualAudio: false,
        isMultiAudio: false,
        isSpecial: false,
        isUncensored: false,
        container: 'mkv',
      },
      approved: true,
      rejections: [],
      matchedFormats: [{ id: 'cf-1', name: 'SubsPlease', score: 100 }],
      customFormatScore: 100,
      qualityTierIndex: 10,
      qualitySubIndex: 1,
      meetsCutoff: true,
      isUpgradeOverOffline: false,
      mbPerMin: 58.3,
    };

    const sampleRejected = {
      ...sampleApproved,
      candidate: {
        ...sampleApproved.candidate,
        id: 'rel-2',
        title: '[BadGroup] Sousou no Frieren - 01 (480p).mkv',
        seeders: 2,
      },
      approved: false,
      rejections: [{ code: 'quality_not_allowed', message: 'Qualidade não permitida pelo perfil.' }],
      matchedFormats: [],
      customFormatScore: 0,
    };

    mockApiFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        evaluated: [sampleApproved, sampleRejected],
        profileUsed: { name: 'Anime 1080p' },
      }),
    });

    const onStream = vi.fn();
    const onDownload = vi.fn();
    const onClose = vi.fn();

    render(
      <TorrentReleasesModal
        open={true}
        onClose={onClose}
        query={{
          title: 'Sousou no Frieren',
          mediaType: 'anime',
          seasonNumber: 1,
          episodeNumber: 1,
        }}
        releaseConfig={DEFAULT_APP_SETTINGS.mediaReleases}
        indexersSettings={DEFAULT_APP_SETTINGS.torrentIndexers}
        onStreamRelease={onStream}
        onDownloadRelease={onDownload}
      />
    );

    await screen.findByText(/\[SubsPlease\] Sousou no Frieren - 01/);
    expect(screen.getByText('Qualidade não permitida pelo perfil.')).toBeTruthy();
    expect(document.querySelector('[data-interactive-profile-select="true"]')).not.toBeNull();

    fireEvent.click(document.querySelector('[data-stream-release-btn="rel-1"]')!);
    expect(onStream).toHaveBeenCalledTimes(1);
    expect(onDownload).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector('[data-download-release-btn="rel-1"]')!);
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('uses responsive mobile-friendly layout classes for subtabs, Quality Definitions header, and reset confirmation buttons', () => {
    render(<StatefulHub isNativeAndroid={true} initialSubTab="quality" />);

    // Subtabs use a balanced 2x2 grid on mobile and horizontal flex on sm+
    const tablist = screen.getByRole('tablist', { name: 'Seções de Torrents e Releases' });
    expect(tablist.className).toContain('grid-cols-2');
    expect(tablist.className).toContain('sm:flex');

    const customFormatsTab = screen.getByRole('tab', { name: 'Formatos personalizados' });
    expect(customFormatsTab.getAttribute('data-releases-subtab')).toBe('customFormats');
    expect(customFormatsTab.textContent).toContain('Formatos');

    // Quality Definitions header stacks vertically on mobile so text is never squeezed into a narrow column
    const qualityHeader = document.querySelector('[data-quality-header-toolbar="true"]') as HTMLElement;
    expect(qualityHeader).not.toBeNull();
    expect(qualityHeader.className).toContain('flex-col');
    expect(qualityHeader.className).toContain('sm:flex-row');

    // Opening reset confirmation renders aligned 2-col + full-width Cancel layout on mobile
    fireEvent.click(document.querySelector('[data-reset-quality-defs-btn="true"]')!);
    const resetConfirm = document.querySelector('[data-quality-reset-confirm="true"]') as HTMLElement;
    const resetActions = document.querySelector('[data-quality-reset-actions="true"]') as HTMLElement;
    expect(resetConfirm).not.toBeNull();
    expect(resetConfirm.className).toContain('flex-col');
    expect(resetActions.className).toContain('grid-cols-2');

    const cancelBtn = screen.getByRole('button', { name: 'Cancelar' });
    expect(cancelBtn.className).toContain('col-span-2');
    expect(cancelBtn.className).toContain('sm:col-span-1');
  });

  it('displays the indexer connection test result inside the edit modal itself when clicking Testar', async () => {
    mockApiFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        message: 'Conectado ao Nyaa com sucesso (25 lançamentos).',
        latencyMs: 142,
        itemsCount: 25,
      }),
    });

    render(<StatefulHub initialSubTab="indexers" />);

    const nyaaCard = document.querySelector('[data-indexer-card="nyaa"]') as HTMLElement;
    fireEvent.click(within(nyaaCard).getByRole('button', { name: 'Configurar' }));

    const editorModal = document.querySelector('[data-indexer-editor="true"]') as HTMLElement;
    expect(editorModal).not.toBeNull();

    fireEvent.click(within(editorModal).getByRole('button', { name: 'Testar' }));

    const resultEl = await within(editorModal).findByText(
      /Conectado ao Nyaa com sucesso \(25 lançamentos\)\./
    );
    expect(resultEl).toBeTruthy();
    expect(editorModal.querySelector('[data-indexer-editor-test-result="ok"]')).not.toBeNull();
  });
});
