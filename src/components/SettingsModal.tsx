import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronRight,
  Database,
  Download,
  ExternalLink,
  Film,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  Share2,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch, type ApkDownloadProgressEvent } from '../lib/apiClient';
import { StyledSelect } from './StyledSelect';
import { ToggleSwitch } from './ToggleSwitch';
import {
  CACHED_APK_RETENTION_MS,
  formatBytes,
  formatCachedApkRemaining,
  formatShortSha,
  GITHUB_RELEASES_PAGE_URL,
  isApkUpdateBusy,
  isCachedApkMatchingRelease,
  type AppBuildInfo,
  type AppUpdateCheckResult,
  type CachedUpdateApkInfo,
} from '../lib/appUpdater';
import {
  type AnisyncBackupImportSelection,
  type AnisyncBackupPayload,
  type BackupImportMode,
  type BackupSectionSelection,
} from '../lib/backup';
import { parseReleaseChangelog } from '../lib/changelogParser';
import {
  buildLivePriorityViewModel,
  type LivePriorityServiceTestStatus,
} from '../lib/catalog/metadataPriorities';
import {
  resolveSettingsCategory,
  resolveSettingsMobileBackAction,
  type SettingsCategoryId,
  type SettingsFocusTarget,
} from '../lib/libraryLists';
import type { NotificationPermissionStatus } from '../lib/notifications';
import {
  computeTotalOfflineBytes,
  getDownloadEnginesInfo,
  updateYtDlpEngine,
  type DownloadEnginesInfo,
  type OfflineDownloadRecord,
} from '../lib/offlineDownloads';
import {
  VIDEO_SCALE_OPTIONS,
  type VideoScaleMode,
} from '../lib/playbackProgress';
import {
  APP_UPDATE_INTERVAL_OPTIONS,
  EPISODE_CHECK_INTERVAL_OPTIONS,
  formatRelativeTimestamp,
  MAX_CONCURRENT_DOWNLOADS_OPTIONS,
  type AppSettings,
  type AppSettingsMeta,
  type AppUpdateIntervalHours,
  type DefaultAudioFilter,
  type EpisodeCheckIntervalMinutes,
  type MaxConcurrentDownloads,
} from '../lib/settings';
import type { EpisodeSourceConfig, SourceTestResult } from '../lib/sources/types';
import type { NavSection } from './Header';
import { KeepInPlace } from './KeepInPlace';
import { MetadataPrioritiesPanel } from './MetadataPrioritiesPanel';
import { BackupExportModal } from './releases/BackupExportModal';
import { BackupImportModal } from './releases/BackupImportModal';
import { ReleasesSettingsHub } from './releases/ReleasesSettingsHub';

interface SettingsModalProps {
  open: boolean;
  focusSection?: SettingsFocusTarget;
  openToCategory?: boolean;
  onClose: () => void;
  onMobileDetailStateChange?: (isDetailOpen: boolean, backToIndex: () => void) => void;
  settings: AppSettings;
  settingsMeta: AppSettingsMeta;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetSettings: () => void;
  // News & episode checking
  favoritesCount: number;
  mutedFavoritesCount: number;
  notificationPermission: NotificationPermissionStatus;
  onRequestPushNotifications: () => void;
  onSendTestNotification: () => void;
  onUnmuteAllFavorites: () => void;
  // System & GitHub updates
  buildInfo: AppBuildInfo;
  isNativeAndroid: boolean;
  appUpdateResult: AppUpdateCheckResult | null;
  checkingAppUpdate: boolean;
  appUpdateError: string;
  downloadingAppUpdate: boolean;
  apkDownloadProgress: ApkDownloadProgressEvent | null;
  cachedUpdateApk?: CachedUpdateApkInfo | null;
  sharingCachedUpdateApk?: boolean;
  clearingCachedUpdateApk?: boolean;
  swUpdateAvailable: boolean;
  onCheckAppUpdateNow: () => void;
  onDownloadAppUpdate: () => void;
  onShareCachedUpdateApk?: () => void;
  onClearCachedUpdateApk?: () => void;
  onCancelAppUpdate: () => void;
  onDismissApkProgress: () => void;
  onApplySwUpdate: () => void;
  // Local data actions
  onExportBackup: (
    destination?: 'downloads' | 'share',
    options?: {
      filename?: string;
      content?: string;
      selection?: BackupSectionSelection;
    }
  ) => Promise<void> | void;
  onImportBackup: (
    payload: AnisyncBackupPayload,
    mode: BackupImportMode,
    selection?: Partial<AnisyncBackupImportSelection>
  ) => void;
  // Offline video downloads settings & quick jump
  offlineDownloads?: OfflineDownloadRecord[];
  onOpenDownloadsTab?: () => void;
  onClearOfflineQueue?: () => void;
  onDeleteAllOfflineDownloads?: () => void;
}

const SECTION_LABELS: Record<NavSection, string> = {
  releases: 'Início',
  calendar: 'Calendário',
  catalog: 'Catálogo',
  library: 'Listas',
};

const AUDIO_LABELS: Record<DefaultAudioFilter, string> = {
  ALL: 'Todos',
  DUB: 'Dublados',
  LEG: 'Legendados',
};

/** Por quanto tempo a tela segue o painel de atualizações enquanto o conteúdo dele muda. */
export const UPDATES_PANEL_FOLLOW_MS = 15_000;

/**
 * Rola as Configurações até o painel "Atualizações do aplicativo" e garante que o botão
 * de baixar/instalar atualização fique visível na tela (quem chega pela notificação
 * de nova versão). Quando o resultado da busca chega depois da rolagem, o painel cresce
 * e o botão aparece — acompanhamos o layout até que a pessoa interaja ou termine o prazo.
 */
export function keepUpdatesPanelInView(
  scroller: HTMLElement | null,
  panel: HTMLElement | null
): () => void {
  if (!scroller || !panel) return () => {};
  let stopped = false;
  let raf1 = 0;
  let raf2 = 0;
  let resizeObserver: ResizeObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let timer = 0;

  const computeTargetScrollTop = (): number => {
    const scrollerRect = scroller.getBoundingClientRect();
    const panelTop = panel.getBoundingClientRect().top - scrollerRect.top + scroller.scrollTop;
    const downloadButton = panel.querySelector<HTMLElement>('[data-update-download-button="true"]');
    const viewportHeight = scroller.clientHeight || scrollerRect.height || 0;

    if (downloadButton && viewportHeight > 0) {
      const btnRect = downloadButton.getBoundingClientRect();
      const btnTop = btnRect.top - scrollerRect.top + scroller.scrollTop;
      const btnHeight = btnRect.height || downloadButton.offsetHeight || 40;
      const btnBottom = btnTop + btnHeight;
      const bottomMargin = 28;
      const desiredToRevealButton = btnBottom - viewportHeight + bottomMargin;
      const target = Math.max(panelTop, desiredToRevealButton);
      const maxTopSoButtonTopStaysVisible = Math.max(0, btnTop - 16);
      return Math.max(0, Math.round(Math.min(target, maxTopSoButtonTopStaysVisible)));
    }

    return Math.max(0, Math.round(panelTop));
  };

  const scrollToTarget = (behavior: ScrollBehavior) => {
    if (stopped) return;
    scroller.scrollTo({ top: computeTargetScrollTop(), behavior });
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(raf1);
    if (raf2) window.cancelAnimationFrame(raf2);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    window.clearTimeout(timer);
    scroller.removeEventListener('touchstart', stop);
    scroller.removeEventListener('pointerdown', stop);
    scroller.removeEventListener('wheel', stop);
    scroller.removeEventListener('keydown', stop);
  };

  raf1 = window.requestAnimationFrame(() => {
    raf2 = window.requestAnimationFrame(() => {
      scrollToTarget('smooth');
      if (typeof ResizeObserver !== 'undefined') {
        let firstCallback = true;
        resizeObserver = new ResizeObserver(() => {
          // A primeira chamada só informa o tamanho atual; a rolagem suave já está a caminho.
          if (firstCallback) {
            firstCallback = false;
            return;
          }
          scrollToTarget('auto');
        });
        const content = scroller.firstElementChild;
        if (content) resizeObserver.observe(content);
        resizeObserver.observe(panel);
      }
      if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver(() => {
          if (panel.querySelector('[data-update-download-button="true"]')) {
            scrollToTarget('auto');
          }
        });
        mutationObserver.observe(panel, { childList: true, subtree: true });
      }
    });
  });
  scroller.addEventListener('touchstart', stop, { passive: true });
  scroller.addEventListener('pointerdown', stop, { passive: true });
  scroller.addEventListener('wheel', stop, { passive: true });
  scroller.addEventListener('keydown', stop);
  timer = window.setTimeout(stop, UPDATES_PANEL_FOLLOW_MS);
  return stop;
}

export function SettingsModal({
  open,
  focusSection = 'general',
  openToCategory = false,
  onClose,
  onMobileDetailStateChange,
  settings,
  settingsMeta,
  onUpdateSettings,
  onResetSettings,
  favoritesCount,
  mutedFavoritesCount,
  notificationPermission,
  onRequestPushNotifications,
  onSendTestNotification,
  onUnmuteAllFavorites,
  buildInfo,
  isNativeAndroid,
  appUpdateResult,
  checkingAppUpdate,
  appUpdateError,
  downloadingAppUpdate,
  apkDownloadProgress,
  cachedUpdateApk = null,
  sharingCachedUpdateApk = false,
  clearingCachedUpdateApk = false,
  swUpdateAvailable,
  onCheckAppUpdateNow,
  onDownloadAppUpdate,
  onShareCachedUpdateApk,
  onClearCachedUpdateApk,
  onCancelAppUpdate,
  onDismissApkProgress,
  onApplySwUpdate,
  onExportBackup,
  onImportBackup,
  offlineDownloads = [],
  onOpenDownloadsTab,
  onClearOfflineQueue,
  onDeleteAllOfflineDownloads,
}: SettingsModalProps) {
  const rootScrollRef = useRef<HTMLDivElement>(null);
  const indexScrollRef = useRef<HTMLDivElement>(null);
  const contentScrollRef = useRef<HTMLDivElement>(null);

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(() =>
    resolveSettingsCategory(focusSection)
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState<boolean>(
    openToCategory || focusSection !== 'general'
  );
  const [openedDirectlyToCategory, setOpenedDirectlyToCategory] = useState<boolean>(
    openToCategory || focusSection !== 'general'
  );
  const [navigatedViaIndex, setNavigatedViaIndex] = useState<boolean>(false);
  const [testingSourceIds, setTestingSourceIds] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, SourceTestResult>>({});
  const [catalogTestResults, setCatalogTestResults] = useState<
    Record<string, LivePriorityServiceTestStatus>
  >({});
  const [metadataOverlayOpen, setMetadataOverlayOpen] = useState(false);
  const prevDesktopCategoryRef = useRef<SettingsCategoryId>('general');
  const metadataOverlayRef = useRef<{ isOpen: boolean; close: () => void }>({
    isOpen: false,
    close: () => {},
  });
  const [exportingBackup, setExportingBackup] = useState<'downloads' | 'share' | null>(null);
  const [backupExportModalDest, setBackupExportModalDest] = useState<'downloads' | 'share' | null>(
    null
  );
  const [backupImportModalOpen, setBackupImportModalOpen] = useState(false);
  const [backupStatusMessage, setBackupStatusMessage] = useState('');
  const [confirmClearAllOffline, setConfirmClearAllOffline] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [engineInfo, setEngineInfo] = useState<DownloadEnginesInfo | null>(null);
  const [loadingEngineInfo, setLoadingEngineInfo] = useState(false);
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
  const [ytDlpStatusMsg, setYtDlpStatusMsg] = useState('');

  const updatesPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const resolved = resolveSettingsCategory(focusSection);
    const direct = openToCategory || focusSection !== 'general';
    setActiveCategory(resolved);
    setOpenedDirectlyToCategory(direct);
    setNavigatedViaIndex(false);
    setMobileDetailOpen(direct);
  }, [open, focusSection, openToCategory]);

  useEffect(() => {
    if (!open) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (focusSection === 'updates' && activeCategory === 'system') {
      return keepUpdatesPanelInView(contentScrollRef.current, updatesPanelRef.current);
    }
    rootScrollRef.current?.scrollTo({ top: 0 });
    indexScrollRef.current?.scrollTo({ top: 0 });
    contentScrollRef.current?.scrollTo({ top: 0 });
  }, [open, activeCategory, mobileDetailOpen, focusSection]);

  const backToMobileIndexRef = useRef<() => void>(() => {
    setMobileDetailOpen(false);
  });
  backToMobileIndexRef.current = () => {
    if (metadataOverlayRef.current.isOpen) {
      metadataOverlayRef.current.close();
      return;
    }
    const action = resolveSettingsMobileBackAction({
      openedDirectlyToCategory,
      navigatedViaIndex,
    });
    if (action === 'close') {
      onClose();
      return;
    }
    setMobileDetailOpen(false);
  };

  useEffect(() => {
    if (!onMobileDetailStateChange) return;
    if (!open) {
      onMobileDetailStateChange(false, () => {});
      return;
    }
    onMobileDetailStateChange(mobileDetailOpen || metadataOverlayOpen, () =>
      backToMobileIndexRef.current()
    );
    return () => {
      onMobileDetailStateChange(false, () => {});
    };
  }, [open, mobileDetailOpen, metadataOverlayOpen, onMobileDetailStateChange]);

  const completedOfflineDownloads = useMemo(
    () => offlineDownloads.filter((d) => d.status === 'completed'),
    [offlineDownloads]
  );
  const queuedOfflineDownloads = useMemo(
    () => offlineDownloads.filter((d) => d.status === 'queued'),
    [offlineDownloads]
  );
  const totalOfflineBytes = useMemo(
    () => computeTotalOfflineBytes(offlineDownloads),
    [offlineDownloads]
  );

  const livePriorityVm = useMemo(
    () =>
      buildLivePriorityViewModel({
        enabledProviderNames: settings.episodeSources
          .filter((src) => src.enabled)
          .map((src) => src.name),
        serviceTestResults: catalogTestResults,
        priorityOverrides: settings.metadataPriorities,
        disabledCapabilities: settings.metadataDisabledCapabilities,
        globalDisabledSources: settings.metadataGlobalDisabledSources,
        fieldRules: settings.metadataFieldRules,
      }),
    [
      settings.episodeSources,
      settings.metadataPriorities,
      settings.metadataDisabledCapabilities,
      settings.metadataGlobalDisabledSources,
      settings.metadataFieldRules,
      catalogTestResults,
    ]
  );

  const handleCatalogTestResult = useCallback(
    (serviceId: string, result: LivePriorityServiceTestStatus) => {
      setCatalogTestResults((prev) => ({ ...prev, [serviceId]: result }));
    },
    []
  );

  const handleMetadataOverlayChange = useCallback(
    (isOpen: boolean, closeOverlay: () => void) => {
      metadataOverlayRef.current = { isOpen, close: closeOverlay };
      setMetadataOverlayOpen(isOpen);
    },
    []
  );

  useEffect(() => {
    if (!confirmClearAllOffline) return;
    const timer = window.setTimeout(() => setConfirmClearAllOffline(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClearAllOffline]);

  useEffect(() => {
    if (!confirmResetAll) return;
    const timer = window.setTimeout(() => setConfirmResetAll(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmResetAll]);

  const engineFetchAttemptedRef = useRef(false);

  const refreshDownloadEnginesInfo = async () => {
    engineFetchAttemptedRef.current = true;
    setLoadingEngineInfo(true);
    try {
      const info = await getDownloadEnginesInfo();
      if (info) setEngineInfo(info);
    } finally {
      setLoadingEngineInfo(false);
    }
  };

  useEffect(() => {
    if (!open) {
      engineFetchAttemptedRef.current = false;
      return;
    }
    if (activeCategory !== 'downloads' || engineInfo || engineFetchAttemptedRef.current) {
      return;
    }
    let active = true;
    engineFetchAttemptedRef.current = true;
    setLoadingEngineInfo(true);
    void getDownloadEnginesInfo()
      .then((info) => {
        if (active && info) setEngineInfo(info);
      })
      .finally(() => {
        if (active) setLoadingEngineInfo(false);
      });
    return () => {
      active = false;
    };
  }, [open, activeCategory, engineInfo]);

  const handleUpdateYtDlpClick = async () => {
    if (updatingYtDlp) return;
    setUpdatingYtDlp(true);
    setYtDlpStatusMsg('');
    try {
      const res = await updateYtDlpEngine();
      setYtDlpStatusMsg(res.message);
      const refreshed = await getDownloadEnginesInfo();
      if (refreshed) setEngineInfo(refreshed);
    } catch (err) {
      setYtDlpStatusMsg(
        err instanceof Error && err.message ? err.message : 'Falha ao atualizar yt-dlp.'
      );
    } finally {
      setUpdatingYtDlp(false);
    }
  };

  const parsedChangelogSections = useMemo(
    () => parseReleaseChangelog(appUpdateResult?.latestRelease?.notes),
    [appUpdateResult?.latestRelease?.notes]
  );

  const handleConfirmExportBackup = async (request: {
    destination: 'downloads' | 'share';
    filename?: string;
    content?: string;
    selection?: BackupSectionSelection;
  }) => {
    if (exportingBackup) return;
    setBackupStatusMessage('');
    setExportingBackup(request.destination);
    try {
      await onExportBackup(request.destination, {
        filename: request.filename,
        content: request.content,
        selection: request.selection,
      });
    } finally {
      setExportingBackup(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (metadataOverlayRef.current.isOpen) {
          metadataOverlayRef.current.close();
          return;
        }
        if (mobileDetailOpen && window.innerWidth < 768) {
          backToMobileIndexRef.current();
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, mobileDetailOpen, onClose]);

  if (!open) return null;

  const latestRelease = appUpdateResult?.latestRelease || null;
  const hasUpdate = Boolean(appUpdateResult?.hasUpdate && latestRelease);
  const currentVersionLabel = buildInfo.androidVersionName || `v${buildInfo.version}`;
  const enabledProvidersCount = settings.episodeSources.filter((s) => s.enabled).length;
  const enabledIndexersCount = settings.torrentIndexers.indexers.filter((i) => i.enabled).length;
  const activeEpisodeCheckLabel =
    EPISODE_CHECK_INTERVAL_OPTIONS.find(
      (opt) => opt.value === settings.episodeCheckIntervalMinutes
    )?.shortLabel || `${settings.episodeCheckIntervalMinutes} min`;

  const formatReleaseDate = (iso: string) => {
    if (!iso) return '—';
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '—';
    try {
      return new Intl.DateTimeFormat('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return iso;
    }
  };

  const handleTestSource = async (source: EpisodeSourceConfig) => {
    setTestingSourceIds((prev) => ({ ...prev, [source.id]: true }));
    try {
      const res = await apiFetch('/api/sources/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source }),
      });
      const data = (await res.json()) as SourceTestResult;
      setTestResults((prev) => ({ ...prev, [source.id]: data }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [source.id]: {
          ok: false,
          sourceId: source.id,
          sourceName: source.name,
          message: err instanceof Error ? err.message : 'Falha ao testar fonte.',
          latencyMs: 0,
        },
      }));
    } finally {
      setTestingSourceIds((prev) => {
        const next = { ...prev };
        delete next[source.id];
        return next;
      });
    }
  };

  const categories: Array<{
    id: SettingsCategoryId;
    label: string;
    description: string;
    mobileSubtitle?: string;
    summary: string;
    icon: typeof Film;
    accentNote?: string;
  }> = [
    {
      id: 'general',
      label: 'Geral e Reprodução',
      description: 'Tela inicial, áudio preferido, escala de vídeo e avanço automático.',
      summary: `${SECTION_LABELS[settings.defaultSection]} · Áudio ${AUDIO_LABELS[settings.defaultAudioFilter]}`,
      icon: Film,
    },
    {
      id: 'providers',
      label: 'Provedores de Vídeo',
      description: 'Fontes HTTP consultadas, ordem de prioridade e integração com torrents.',
      summary: `${enabledProvidersCount} ${enabledProvidersCount === 1 ? 'provedor ativo' : 'provedores ativos'} · ${settings.torrentSourcePriority === 'torrent-first' ? 'Torrents 1º' : 'HTTP 1º'}`,
      icon: Server,
    },
    {
      id: 'releases',
      label: 'Torrents e Releases',
      description:
        'Perfis de qualidade, definições de tamanho, formatos personalizados, indexadores e os limites do torrent.',
      mobileSubtitle: 'Perfis, indexadores e limites',
      summary: `${enabledIndexersCount} ${enabledIndexersCount === 1 ? 'indexador' : 'indexadores'} · ${settings.mediaReleases.qualityProfiles.length} ${settings.mediaReleases.qualityProfiles.length === 1 ? 'perfil' : 'perfis'}`,
      icon: Layers,
    },
    {
      id: 'metadata',
      label: 'Metadados e Prioridades',
      description: 'Gerencie fontes, compare latência e personalize a ordem de prioridade e alternativas.',
      mobileSubtitle: 'Fontes, latência e ordem de prioridade',
      summary: livePriorityVm.sidebarSummary,
      icon: Database,
    },
    {
      id: 'downloads',
      label: 'Downloads e Armazenamento',
      description: 'Downloads simultâneos, motor de transferência e uso de espaço offline.',
      summary:
        completedOfflineDownloads.length > 0
          ? `${completedOfflineDownloads.length} ${
              completedOfflineDownloads.length === 1 ? 'vídeo' : 'vídeos'
            } · ${formatBytes(totalOfflineBytes)}`
          : `Fila: ${settings.maxConcurrentDownloads} por vez`,
      icon: HardDrive,
    },
    {
      id: 'notifications',
      label: 'Notificações',
      description: 'Alertas de novos episódios dos favoritos e permissões do aparelho.',
      summary: `${activeEpisodeCheckLabel} · ${favoritesCount} ${
        favoritesCount === 1 ? 'favorito' : 'favoritos'
      }`,
      icon: Bell,
    },
    {
      id: 'system',
      label: 'Backup e Sistema',
      description: 'Backup JSON, restauração de padrões e atualizações do aplicativo.',
      summary: hasUpdate
        ? `${currentVersionLabel} · Atualização disponível`
        : swUpdateAvailable
          ? `${currentVersionLabel} · Atualização web pronta`
          : `${currentVersionLabel} · ${formatShortSha(buildInfo.commitSha)}`,
      icon: Download,
      accentNote: hasUpdate || swUpdateAvailable ? 'Nova versão' : undefined,
    },
  ];

  const activeCategoryMeta =
    categories.find((c) => c.id === activeCategory) || categories[0];

  const handleSelectCategory = (id: SettingsCategoryId, viaMobileIndex = false) => {
    if (activeCategory !== 'metadata' && id === 'metadata') {
      prevDesktopCategoryRef.current = activeCategory;
    } else if (id !== 'metadata') {
      prevDesktopCategoryRef.current = id;
    }
    setActiveCategory(id);
    if (viaMobileIndex) {
      setNavigatedViaIndex(true);
    }
    setMobileDetailOpen(true);
  };

  const mobileBackAction = resolveSettingsMobileBackAction({
    openedDirectlyToCategory,
    navigatedViaIndex,
  });

  const handleMobileBack = () => {
    if (metadataOverlayRef.current.isOpen) {
      metadataOverlayRef.current.close();
      return;
    }
    if (mobileBackAction === 'close') {
      onClose();
      return;
    }
    setMobileDetailOpen(false);
  };

  const handleMetadataWarningBack = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      handleMobileBack();
      return;
    }
    const fallbackCategory =
      prevDesktopCategoryRef.current && prevDesktopCategoryRef.current !== 'metadata'
        ? prevDesktopCategoryRef.current
        : 'general';
    setActiveCategory(fallbackCategory);
  };

  const renderCategoryContent = () => {
    if (activeCategory === 'general') {
      return (
        <div className="space-y-4" data-settings-panel="general">
          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <label htmlFor="default-section-select" className="w-full min-w-0 sm:flex-1">
                <span className="block text-sm font-medium text-slate-100">
                  Aba inicial ao abrir o Anisync
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Escolha qual tela abrir primeiro ao iniciar o aplicativo.
                </span>
              </label>
              <StyledSelect
                id="default-section-select"
                value={settings.defaultSection}
                onChange={(e) =>
                  onUpdateSettings({ defaultSection: e.target.value as NavSection })
                }
                wrapperClassName="w-full shrink-0 sm:w-44"
                surfaceClassName="min-h-[40px] font-medium text-slate-100 md:bg-[#151921]"
                options={[
                  { value: 'releases', label: 'Início' },
                  { value: 'calendar', label: 'Calendário' },
                  { value: 'catalog', label: 'Catálogo' },
                  { value: 'library', label: 'Listas' },
                ]}
              />
            </div>

            <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="w-full min-w-0 sm:flex-1">
                <span className="block text-sm font-medium text-slate-100">
                  Preferência de áudio nos provedores
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Prioriza servidores dublados ou legendados quando disponíveis.
                </span>
              </div>
              <div className="grid w-full shrink-0 grid-cols-3 gap-1 rounded-lg border border-white/10 bg-[#0d0f12] p-1 sm:flex sm:w-auto sm:items-center md:bg-[#151921]">
                {(
                  [
                    { id: 'ALL', label: 'Todos' },
                    { id: 'DUB', label: 'Dublados' },
                    { id: 'LEG', label: 'Legendados' },
                  ] as Array<{ id: DefaultAudioFilter; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ defaultAudioFilter: opt.id })}
                    aria-pressed={settings.defaultAudioFilter === opt.id}
                    className={`min-h-[38px] whitespace-nowrap rounded-md px-3 py-1 text-center text-xs font-medium transition-colors ${
                      settings.defaultAudioFilter === opt.id
                        ? 'bg-[#f97316] text-[#0d0f12]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <label htmlFor="video-scale-select" className="w-full min-w-0 sm:flex-1">
                <span className="block text-sm font-medium text-slate-100">
                  Escala de tela padrão
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Define o modo de ajuste do vídeo ao iniciar a reprodução.
                </span>
              </label>
              <StyledSelect
                id="video-scale-select"
                value={settings.videoScale}
                onChange={(e) =>
                  onUpdateSettings({ videoScale: e.target.value as VideoScaleMode })
                }
                wrapperClassName="w-full shrink-0 sm:w-52"
                surfaceClassName="min-h-[40px] font-medium text-slate-100 md:bg-[#151921]"
                options={VIDEO_SCALE_OPTIONS.map((opt) => ({
                  value: opt.id,
                  label: opt.label,
                }))}
              />
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-4">
              <label htmlFor="toggle-autoplay-next" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Avançar automaticamente para o próximo episódio
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Ao terminar o vídeo atual, abre automaticamente o próximo episódio da série.
                </span>
              </label>
              <ToggleSwitch
                id="toggle-autoplay-next"
                checked={settings.autoPlayNextEpisode}
                onChange={(val) => onUpdateSettings({ autoPlayNextEpisode: val })}
                label="Avançar automaticamente para o próximo episódio"
              />
            </div>
          </div>
        </div>
      );
    }

    if (activeCategory === 'providers') {
      const sortedHttpSources = [...settings.episodeSources].sort(
        (a, b) => a.priority - b.priority
      );

      const moveHttpSource = (sourceId: string, dir: -1 | 1) => {
        const idx = sortedHttpSources.findIndex((s) => s.id === sourceId);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= sortedHttpSources.length) return;
        const reordered = [...sortedHttpSources];
        const [moved] = reordered.splice(idx, 1);
        reordered.splice(target, 0, moved);
        onUpdateSettings({
          episodeSources: reordered.map((s, i) => ({ ...s, priority: i + 1 })),
        });
      };

      const toggleHttpSource = (sourceId: string, enabled: boolean) => {
        onUpdateSettings({
          episodeSources: settings.episodeSources.map((s) =>
            s.id === sourceId ? { ...s, enabled } : s
          ),
        });
      };

      return (
        <div className="space-y-4" data-settings-panel="providers">
          <p className="text-xs leading-relaxed text-slate-400">
            Configure os provedores HTTP de vídeo, ajuste a prioridade entre servidores HTTP e torrents e defina o comportamento em caso de falha.
          </p>

          {/* HTTP vs Torrent Source Priority & Opt-in Failover */}
          <div
            data-source-priority-card="true"
            className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70"
          >
            <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="w-full min-w-0 sm:flex-1">
                <span className="block text-sm font-medium text-slate-100">
                  Prioridade de fontes de vídeo
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Define se servidores HTTP ou lançamentos torrent aparecem e tocam primeiro.
                </span>
              </div>
              <div className="grid w-full shrink-0 grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0d0f12] p-1 sm:flex sm:w-auto sm:items-center md:bg-[#151921]">
                {(
                  [
                    { id: 'http-first', label: 'HTTP primeiro' },
                    { id: 'torrent-first', label: 'Torrents primeiro' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-torrent-priority-option={opt.id}
                    aria-pressed={settings.torrentSourcePriority === opt.id}
                    onClick={() => onUpdateSettings({ torrentSourcePriority: opt.id })}
                    className={`min-h-[38px] whitespace-nowrap rounded-md px-3 py-1 text-center text-xs font-medium transition-colors ${
                      settings.torrentSourcePriority === opt.id
                        ? 'bg-[#f97316] text-[#0d0f12]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-4">
              <label htmlFor="toggle-http-torrent-failover" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Usar torrents automaticamente se todos os servidores HTTP falharem
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Ativado por padrão. Quando nenhum servidor HTTP funcionar, o player tenta automaticamente um lançamento torrent disponível.
                </span>
              </label>
              <ToggleSwitch
                id="toggle-http-torrent-failover"
                checked={settings.allowHttpToTorrentFailover}
                onChange={(val) => onUpdateSettings({ allowHttpToTorrentFailover: val })}
                label="Usar torrents automaticamente se todos os servidores HTTP falharem"
              />
            </div>
          </div>

          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            {sortedHttpSources.map((src, idx) => {
              const testResult = testResults[src.id];
              const mediaLabels = src.supportsMedia
                .map((m) => (m === 'anime' ? 'Animes' : m === 'series' ? 'Séries' : 'Filmes'))
                .join(' · ');

              return (
                <div key={src.id} className="space-y-2 px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                          <Globe className="h-3.5 w-3.5 text-[#f97316]" />
                          {src.name}
                        </span>
                        {src.builtIn && (
                          <span className="text-[11px] font-medium text-[#fb923c]">
                            · Integrado
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate font-mono text-[11px] text-slate-400">
                        {src.baseUrl}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-500">{mediaLabels}</p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label={`Subir prioridade de ${src.name}`}
                        onClick={() => moveHttpSource(src.id, -1)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-[#0d0f12] text-slate-300 hover:border-white/25 disabled:opacity-30 md:bg-[#151921]"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sortedHttpSources.length - 1}
                        aria-label={`Descer prioridade de ${src.name}`}
                        onClick={() => moveHttpSource(src.id, 1)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-[#0d0f12] text-slate-300 hover:border-white/25 disabled:opacity-30 md:bg-[#151921]"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <ToggleSwitch
                        id={`toggle-source-${src.id}`}
                        checked={src.enabled}
                        onChange={(val) => toggleHttpSource(src.id, val)}
                        label={`Ativar provedor ${src.name}`}
                      />
                      <button
                        type="button"
                        data-test-source={src.id}
                        disabled={Boolean(testingSourceIds[src.id])}
                        onClick={() => void handleTestSource(src)}
                        className="inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50 md:bg-[#151921]"
                      >
                        {testingSourceIds[src.id] ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                        ) : (
                          'Testar'
                        )}
                      </button>
                    </div>
                  </div>

                  {testResult && (
                    <p
                      data-source-test-result={src.id}
                      className={`text-xs font-medium leading-relaxed ${
                        testResult.ok ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {testResult.message}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (activeCategory === 'releases') {
      return (
        <ReleasesSettingsHub
          settings={settings}
          isNativeAndroid={isNativeAndroid}
          initialSubTab={focusSection === 'indexers' ? 'indexers' : focusSection === 'torrents' ? 'torrent' : 'profiles'}
          onUpdateSettings={onUpdateSettings}
        />
      );
    }

    if (activeCategory === 'metadata') {
      return (
        <MetadataPrioritiesPanel
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          catalogTestResults={catalogTestResults}
          onCatalogTestResult={handleCatalogTestResult}
          onWarningBack={handleMetadataWarningBack}
          onOverlayOpenChange={handleMetadataOverlayChange}
        />
      );
    }

    if (activeCategory === 'downloads') {
      return (
        <div className="space-y-4" data-settings-panel="downloads" data-offline-downloads-section="true">
          {/* Storage summary & jump to Listas -> Downloads */}
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-white">Vídeos salvos offline</p>
                  {queuedOfflineDownloads.length > 0 && (
                    <span
                      data-offline-queue-badge="true"
                      className="rounded-md border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-amber-200"
                    >
                      {queuedOfflineDownloads.length} na fila
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs tabular-nums text-slate-400">
                  {completedOfflineDownloads.length}{' '}
                  {completedOfflineDownloads.length === 1 ? 'vídeo concluído' : 'vídeos concluídos'}
                  {totalOfflineBytes > 0 ? ` · ${formatBytes(totalOfflineBytes)}` : ''}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Seus animes baixados agora ficam organizados por anime e temporada na aba{' '}
                  <strong className="text-slate-200">Listas → Downloads</strong>.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenDownloadsTab && (
                <button
                  type="button"
                  data-settings-open-downloads-tab="true"
                  onClick={() => {
                    onClose();
                    onOpenDownloadsTab();
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3.5 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
                >
                  <span>Abrir Listas → Downloads</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}

              {onClearOfflineQueue && queuedOfflineDownloads.length > 0 && (
                <button
                  type="button"
                  data-offline-clear-queue-btn="true"
                  onClick={onClearOfflineQueue}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/20"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Limpar fila ({queuedOfflineDownloads.length})</span>
                </button>
              )}

              {onDeleteAllOfflineDownloads && completedOfflineDownloads.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (confirmClearAllOffline) {
                      setConfirmClearAllOffline(false);
                      onDeleteAllOfflineDownloads();
                    } else {
                      setConfirmClearAllOffline(true);
                    }
                  }}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    confirmClearAllOffline
                      ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                      : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-rose-500/45 hover:text-rose-200 md:bg-[#151921]'
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{confirmClearAllOffline ? 'Confirmar exclusão?' : 'Apagar todos os vídeos'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Concurrency & Engine */}
          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            <div
              data-offline-concurrency-selector="true"
              className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <span className="block text-sm font-medium text-slate-100">
                  Downloads simultâneos
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  {settings.maxConcurrentDownloads === 1
                    ? 'Fila sequencial (1 por vez · padrão recomendado)'
                    : `Até ${settings.maxConcurrentDownloads} episódios baixando ao mesmo tempo`}
                </span>
              </div>
              <div
                role="group"
                aria-label="Quantidade de downloads simultâneos"
                className="grid w-full shrink-0 grid-cols-5 gap-1 rounded-lg border border-white/10 bg-[#0d0f12] p-1 sm:flex sm:w-auto sm:items-center md:bg-[#151921]"
              >
                {MAX_CONCURRENT_DOWNLOADS_OPTIONS.map((count: MaxConcurrentDownloads) => {
                  const active = settings.maxConcurrentDownloads === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      data-offline-concurrency-option={count}
                      aria-pressed={active}
                      onClick={() => onUpdateSettings({ maxConcurrentDownloads: count })}
                      className={`min-h-[36px] min-w-[38px] rounded-md px-2.5 py-1 text-center font-mono text-xs font-semibold tabular-nums transition-colors ${
                        active
                          ? 'bg-[#f97316] text-[#0d0f12]'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
            </div>

          </div>

          {/* Download Engines: aria2c & yt-dlp */}
          <div
            data-download-engine-info="true"
            className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70"
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Motores de download</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Programas que o app usa para baixar e abrir os vídeos
                </p>
              </div>
              <button
                type="button"
                data-refresh-download-engines-btn="true"
                disabled={loadingEngineInfo}
                onClick={() => void refreshDownloadEnginesInfo()}
                aria-label="Reverificar status dos motores de download"
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50 md:bg-[#151921]"
              >
                {loadingEngineInfo ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 text-[#f97316]" />
                )}
                <span>Reverificar</span>
              </button>
            </div>

            {/* aria2c info */}
            <div className="space-y-1.5 px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                  <Zap className="h-4 w-4 text-[#f97316]" />
                  <span>aria2c</span>
                </span>
                <span
                  className={`font-mono text-xs font-medium tabular-nums ${
                    engineInfo?.aria2Available
                      ? 'text-emerald-300'
                      : loadingEngineInfo && !engineInfo
                        ? 'text-slate-400'
                        : 'text-amber-300'
                  }`}
                >
                  {loadingEngineInfo && !engineInfo
                    ? 'Verificando...'
                    : engineInfo?.aria2Available
                      ? `Ativo${engineInfo.aria2Version ? ` · v${engineInfo.aria2Version}` : ''}`
                      : isNativeAndroid
                        ? 'Não instalado'
                        : 'Só no app Android'}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                {engineInfo?.aria2Available
                  ? 'Deixa os downloads mais rápidos baixando várias partes do vídeo ao mesmo tempo.'
                  : isNativeAndroid
                    ? 'Não veio nesta versão do app. Os downloads continuam funcionando pelo modo padrão.'
                    : 'Aqui os downloads usam o modo padrão. O aria2c vem junto no app Android.'}
              </p>
            </div>

            {/* yt-dlp info & update option */}
            <div className="space-y-3 px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                  <Download className="h-4 w-4 text-emerald-400" />
                  <span>yt-dlp</span>
                </span>
                <span
                  className={`font-mono text-xs font-medium tabular-nums ${
                    engineInfo?.ytdlpAvailable
                      ? 'text-emerald-300'
                      : loadingEngineInfo && !engineInfo
                        ? 'text-slate-400'
                        : 'text-slate-400'
                  }`}
                >
                  {loadingEngineInfo && !engineInfo
                    ? 'Verificando...'
                    : engineInfo?.ytdlpAvailable
                      ? `Ativo${engineInfo.ytdlpVersion ? ` · ${engineInfo.ytdlpVersion}` : ''}`
                      : isNativeAndroid
                        ? 'Ainda não baixado'
                        : 'Não instalado'}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                Ajuda a abrir e baixar vídeos de servidores que o app não consegue ler sozinho.{' '}
                {!isNativeAndroid
                  ? engineInfo?.ytdlpAvailable
                    ? ''
                    : 'Funciona no app Android.'
                  : engineInfo?.ytdlpAvailable
                    ? 'O app procura uma versão nova uma vez por dia.'
                    : 'Toque em Atualizar yt-dlp para baixá-lo.'}
              </p>
              {isNativeAndroid && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-update-ytdlp-btn="true"
                    disabled={updatingYtDlp}
                    onClick={() => void handleUpdateYtDlpClick()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50 md:bg-[#151921]"
                  >
                    {updatingYtDlp ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 text-[#f97316]" />
                    )}
                    <span>Atualizar yt-dlp</span>
                  </button>
                </div>
              )}
              {ytDlpStatusMsg && (
                <p
                  data-ytdlp-status-msg="true"
                  className="rounded-lg border border-white/8 bg-[#0d0f12]/80 px-3 py-2 text-xs leading-relaxed text-slate-300"
                >
                  {ytDlpStatusMsg}
                </p>
              )}
            </div>

            {/* libtorrent-rasterbar info */}
            <div className="space-y-1.5 px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                  <Layers className="h-4 w-4 text-sky-400" />
                  <span>libtorrent</span>
                </span>
                <span
                  className={`font-mono text-xs font-medium tabular-nums ${
                    engineInfo?.libtorrentAvailable
                      ? 'text-emerald-300'
                      : loadingEngineInfo && !engineInfo
                        ? 'text-slate-400'
                        : 'text-amber-300'
                  }`}
                >
                  {loadingEngineInfo && !engineInfo
                    ? 'Verificando...'
                    : engineInfo?.libtorrentAvailable
                      ? `Ativo${engineInfo.libtorrentVersion ? ` · v${engineInfo.libtorrentVersion}` : ''}`
                      : 'Não instalado'}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                {engineInfo?.libtorrentAvailable
                  ? 'Permite assistir e baixar episódios via torrent com carregamento sob demanda.'
                  : isNativeAndroid
                    ? 'Motor torrent integrado ao app Android para reprodução e download.'
                    : 'Execute npm run engines:build-torrent no computador para ativar o motor torrent local.'}
              </p>
            </div>

            {/* ffmpeg info (Desktop only — Android uses LibVLC natively) */}
            {!isNativeAndroid && (
              <div className="space-y-1.5 px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                    <Film className="h-4 w-4 text-violet-400" />
                    <span>ffmpeg</span>
                  </span>
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${
                      engineInfo?.ffmpegAvailable
                        ? 'text-emerald-300'
                        : loadingEngineInfo && !engineInfo
                          ? 'text-slate-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {loadingEngineInfo && !engineInfo
                      ? 'Verificando...'
                      : engineInfo?.ffmpegAvailable
                        ? `Ativo${engineInfo.ffmpegVersion ? ` · ${engineInfo.ffmpegVersion}` : ''}${
                            engineInfo.ffmpegHwAccel && engineInfo.ffmpegHwAccel !== 'none'
                              ? ` · GPU ${engineInfo.ffmpegHwAccel.toUpperCase()}`
                              : ''
                          }`
                        : 'Não instalado'}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">
                  {engineInfo?.ffmpegAvailable
                    ? 'Prepara vídeos, faixas de áudio e legendas para reprodução direta no navegador.'
                    : 'Execute npm run engines:setup-ffmpeg no computador para ativar reprodução completa de torrents no navegador.'}
                </p>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (activeCategory === 'notifications') {
      return (
        <div className="space-y-4" data-settings-panel="notifications">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-slate-400">
            <span>
              {favoritesCount} {favoritesCount === 1 ? 'favorito acompanhado' : 'favoritos acompanhados'}
            </span>
            <span>Última verificação: {formatRelativeTimestamp(settingsMeta.lastEpisodeCheckAt)}</span>
          </div>

          <div className="space-y-2 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
            <span className="block text-sm font-medium text-slate-100">
              Intervalo de verificação automática de novos episódios
            </span>
            <p className="text-xs text-slate-400">
              Define de quanto em quanto tempo o Anisync consulta seus favoritos (até 30 títulos).
            </p>
            <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
              {EPISODE_CHECK_INTERVAL_OPTIONS.map((opt) => {
                const active = settings.episodeCheckIntervalMinutes === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        episodeCheckIntervalMinutes: opt.value as EpisodeCheckIntervalMinutes,
                      })
                    }
                    aria-pressed={active}
                    className={`min-h-[42px] whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs font-medium tabular-nums transition-colors ${
                      active
                        ? 'border-[#f97316] bg-[#f97316]/15 text-white'
                        : 'border-white/10 bg-[#0d0f12] text-slate-300 hover:border-white/25 hover:text-white md:bg-[#151921]'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            <div className="flex items-center justify-between gap-4 px-4 py-4">
              <label htmlFor="toggle-check-startup" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Verificar novidades ao abrir o app
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Checa automaticamente ao abrir ou ao retornar após o intervalo configurado.
                </span>
              </label>
              <ToggleSwitch
                id="toggle-check-startup"
                checked={settings.checkEpisodesOnStartup}
                onChange={(val) => onUpdateSettings({ checkEpisodesOnStartup: val })}
                label="Verificar novidades ao abrir o app"
              />
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-4">
              <label htmlFor="toggle-device-notifications" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Notificações no dispositivo
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  {notificationPermission === 'granted'
                    ? isNativeAndroid
                      ? 'Permissão ativa no Android — toques abrem o episódio direto no app.'
                      : 'Permissão ativa no navegador — toques abrem o episódio direto.'
                    : notificationPermission === 'denied'
                      ? 'Bloqueada no aparelho/navegador — os avisos continuam na Central de Notificações e em Listas → Pendentes.'
                      : notificationPermission === 'unsupported'
                        ? 'Alertas exibidos na Central de Notificações dentro do aplicativo.'
                        : 'Ative para receber alertas do sistema mesmo em segundo plano.'}
                </span>
              </label>
              <div className="flex items-center gap-2">
                {notificationPermission === 'default' && (
                  <button
                    type="button"
                    onClick={onRequestPushNotifications}
                    className="min-h-[38px] whitespace-nowrap rounded-lg border border-[#f97316]/40 bg-[#f97316]/12 px-3 py-1.5 text-xs font-medium text-[#fb923c] hover:bg-[#f97316]/20"
                  >
                    Permitir
                  </button>
                )}
                <ToggleSwitch
                  id="toggle-device-notifications"
                  checked={settings.notifyNewEpisodes}
                  onChange={(val) => {
                    onUpdateSettings({ notifyNewEpisodes: val });
                    if (val && notificationPermission === 'default') {
                      onRequestPushNotifications();
                    }
                  }}
                  label="Notificações no dispositivo"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-4">
              <label htmlFor="toggle-inapp-toasts" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Avisos flutuantes de novos episódios
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Mostra um cartão com capa e atalho &ldquo;Assistir&rdquo; quando um episódio novo chegar.
                </span>
              </label>
              <ToggleSwitch
                id="toggle-inapp-toasts"
                checked={settings.showInAppEpisodeToasts}
                onChange={(val) => onUpdateSettings({ showInAppEpisodeToasts: val })}
                label="Avisos flutuantes de novos episódios"
              />
            </div>

            <div className="flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="w-full min-w-0 sm:flex-1">
                <span className="block text-sm font-medium text-slate-100">
                  Filtro de áudio para notificações
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Receba avisos apenas de episódios dublados, legendados ou ambos.
                </span>
              </div>
              <div className="grid w-full shrink-0 grid-cols-3 gap-1 rounded-lg border border-white/10 bg-[#0d0f12] p-1 sm:flex sm:w-auto sm:items-center md:bg-[#151921]">
                {(
                  [
                    { id: 'ALL', label: 'Todos' },
                    { id: 'DUB', label: 'Dublados' },
                    { id: 'LEG', label: 'Legendados' },
                  ] as Array<{ id: DefaultAudioFilter; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ notifyAudioFilter: opt.id })}
                    aria-pressed={settings.notifyAudioFilter === opt.id}
                    className={`min-h-[38px] whitespace-nowrap rounded-md px-3 py-1 text-center text-xs font-medium transition-colors ${
                      settings.notifyAudioFilter === opt.id
                        ? 'bg-[#f97316] text-[#0d0f12]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {mutedFavoritesCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                <div className="min-w-0 flex-1">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-100">
                    <BellOff className="h-3.5 w-3.5 text-slate-400" />
                    <span>
                      {mutedFavoritesCount}{' '}
                      {mutedFavoritesCount === 1
                        ? 'anime silenciado'
                        : 'animes silenciados'}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-400">
                    Títulos silenciados em Listas → Favoritos não geram novos avisos.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onUnmuteAllFavorites}
                  className="min-h-[38px] whitespace-nowrap rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]"
                >
                  Reativar todos
                </button>
              </div>
            )}
          </div>

          {/* No "Verificar novos episódios" here: the Central de Notificações has it. */}
          <div className="flex">
            <button
              type="button"
              onClick={onSendTestNotification}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-white/12 bg-[#151921] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white md:bg-[#0d0f12]"
            >
              <Send className="h-3.5 w-3.5 text-[#f97316]" />
              <span>Enviar notificação de teste</span>
            </button>
          </div>
        </div>
      );
    }

    // Category 6: Backup e Sistema
    return (
      <div className="space-y-6" data-settings-panel="system">
        {/* Backup JSON */}
        <div
          data-backup-section="true"
          className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70"
        >
          <div className="space-y-4 p-4">
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-white">Backup de dados locais</h4>
              <p className="text-xs leading-relaxed text-slate-400">
                Exporte ou importe favoritos, histórico, episódios assistidos, preferências e configurações de Torrents e Releases (.json, .zip ou .db) escolhendo o que incluir.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
              <button
                type="button"
                data-backup-export-downloads="true"
                disabled={exportingBackup !== null}
                onClick={() => {
                  setBackupStatusMessage('');
                  setBackupExportModalDest('downloads');
                }}
                className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#f97316] px-2.5 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c] disabled:opacity-50 sm:px-3.5 ${
                  isNativeAndroid ? 'col-span-2 sm:col-span-1' : ''
                }`}
              >
                {exportingBackup === 'downloads' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {isNativeAndroid ? 'Salvar em Downloads' : 'Exportar backup'}
                </span>
              </button>
              {isNativeAndroid && (
                <button
                  type="button"
                  data-backup-export-share="true"
                  disabled={exportingBackup !== null}
                  onClick={() => {
                    setBackupStatusMessage('');
                    setBackupExportModalDest('share');
                  }}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50 sm:px-3.5 md:bg-[#151921]"
                >
                  {exportingBackup === 'share' ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#f97316]" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
                  )}
                  <span className="truncate">Compartilhar</span>
                </button>
              )}
              <button
                type="button"
                data-backup-import="true"
                onClick={() => {
                  setBackupStatusMessage('');
                  setBackupImportModalOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-2.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white sm:px-3.5 md:bg-[#151921]"
              >
                <Upload className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
                <span className="truncate">Importar backup</span>
              </button>
            </div>

            {backupStatusMessage && (
              <div
                role="status"
                data-backup-import-success="true"
                className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200"
              >
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{backupStatusMessage}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setBackupStatusMessage('')}
                  className="text-emerald-300/80 hover:text-white"
                >
                  Fechar
                </button>
              </div>
            )}

            {backupExportModalDest !== null && (
              <BackupExportModal
                settings={settings}
                appVersion={currentVersionLabel}
                isNativeAndroid={isNativeAndroid}
                defaultDestination={backupExportModalDest}
                exporting={exportingBackup !== null}
                onExport={handleConfirmExportBackup}
                onClose={() => setBackupExportModalDest(null)}
              />
            )}

            {backupImportModalOpen && (
              <BackupImportModal
                currentReleaseConfig={settings.mediaReleases}
                currentIndexersSettings={settings.torrentIndexers}
                onApply={(next) => {
                  onUpdateSettings(next);
                  setBackupStatusMessage(
                    `Configurações importadas (${next.mediaReleases.qualityProfiles.length} perfis, ${next.mediaReleases.customFormats.length} formatos personalizados, ${next.torrentIndexers.indexers.length} indexadores).`
                  );
                }}
                onImportAnisyncBackup={(payload, mode, selection) => {
                  onImportBackup(payload, mode, selection);
                  setBackupStatusMessage('Backup do Anisync importado com sucesso.');
                }}
                onClose={() => setBackupImportModalOpen(false)}
              />
            )}
          </div>

          <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-100">Preferências padrão</p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                Restaura todas as configurações do aplicativo para os valores iniciais.
              </p>
            </div>
            <button
              type="button"
              data-settings-reset-defaults="true"
              onClick={() => {
                if (confirmResetAll) {
                  setConfirmResetAll(false);
                  onResetSettings();
                } else {
                  setConfirmResetAll(true);
                }
              }}
              className={`inline-flex min-h-[40px] w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors sm:w-auto ${
                confirmResetAll
                  ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                  : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-white/25 hover:text-white md:bg-[#151921]'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>{confirmResetAll ? 'Confirmar restauração?' : 'Restaurar padrões'}</span>
            </button>
          </div>
        </div>

        {/* Atualizações do aplicativo */}
        <div id="settings-updates-panel" ref={updatesPanelRef} className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-semibold text-white">Atualizações do aplicativo</h4>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {currentVersionLabel} · {formatShortSha(buildInfo.commitSha)}
              {buildInfo.androidVersionCode ? ` (#${buildInfo.androidVersionCode})` : ''}
            </span>
          </div>

          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <label htmlFor="toggle-auto-app-update" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Buscar atualizações automaticamente
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Consulta as releases oficiais no GitHub ({buildInfo.repository}).
                </span>
              </label>
              <ToggleSwitch
                id="toggle-auto-app-update"
                checked={settings.autoCheckAppUpdates}
                onChange={(val) => onUpdateSettings({ autoCheckAppUpdates: val })}
                label="Buscar atualizações automaticamente"
              />
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <label
                htmlFor="toggle-check-app-update-startup"
                className="min-w-0 flex-1 cursor-pointer"
              >
                <span className="block text-sm font-medium text-slate-100">
                  Verificar atualizações ao abrir o app
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Checa automaticamente se há nova versão ao iniciar.
                </span>
              </label>
              <ToggleSwitch
                id="toggle-check-app-update-startup"
                checked={settings.checkAppUpdatesOnStartup}
                onChange={(val) => onUpdateSettings({ checkAppUpdatesOnStartup: val })}
                label="Verificar atualizações ao abrir o app"
              />
            </div>

            <div className="flex flex-col items-start gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <label htmlFor="app-update-interval-select" className="w-full min-w-0 sm:flex-1">
                <span className="block text-sm font-medium text-slate-100">
                  Frequência de verificação do app
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  Periodicidade da checagem automática de novas versões.
                </span>
              </label>
              <StyledSelect
                id="app-update-interval-select"
                disabled={!settings.autoCheckAppUpdates}
                value={settings.appUpdateIntervalHours}
                onChange={(e) =>
                  onUpdateSettings({
                    appUpdateIntervalHours: Number(e.target.value) as AppUpdateIntervalHours,
                  })
                }
                wrapperClassName="w-full shrink-0 sm:w-48"
                surfaceClassName="min-h-[40px] font-medium text-slate-100 md:bg-[#151921]"
                options={APP_UPDATE_INTERVAL_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
              />
            </div>

            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <label htmlFor="toggle-auto-download-update" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-medium text-slate-100">
                  Baixar automaticamente quando houver nova versão
                </span>
                <span className="mt-0.5 block text-xs text-slate-400">
                  {isNativeAndroid
                    ? 'Baixa o Anisync.apk oficial, verifica SHA-256 e assinatura e abre o instalador.'
                    : 'Inicia automaticamente o download do novo Anisync.apk publicado no GitHub.'}
                </span>
              </label>
              <ToggleSwitch
                id="toggle-auto-download-update"
                checked={settings.autoDownloadAppUpdates}
                onChange={(val) => onUpdateSettings({ autoDownloadAppUpdates: val })}
                label="Baixar automaticamente quando houver nova versão"
              />
            </div>
          </div>

          {/* Manual Check & Update Status */}
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-400">
                Última verificação:{' '}
                <span className="font-medium text-slate-200">
                  {formatRelativeTimestamp(settingsMeta.lastAppUpdateCheckAt)}
                </span>
              </div>
              <button
                type="button"
                disabled={checkingAppUpdate}
                onClick={onCheckAppUpdateNow}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c] disabled:opacity-50"
              >
                {checkingAppUpdate ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>
                  {checkingAppUpdate ? 'Verificando GitHub...' : 'Verificar atualizações agora'}
                </span>
              </button>
            </div>

            {appUpdateError && (
              <div className="rounded-lg border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                {appUpdateError}
              </div>
            )}

            {appUpdateResult && !appUpdateError && (
              <div className="border-t border-white/8 pt-3">
                {latestRelease ? (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        {hasUpdate ? (
                          <Download className="h-4 w-4 text-[#f97316]" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        )}
                        <span className="text-sm font-semibold text-white">
                          {hasUpdate
                            ? `Nova versão disponível: ${latestRelease.releaseName}`
                            : 'Você já está na versão mais recente'}
                        </span>
                      </div>
                      <p className="font-mono text-xs tabular-nums text-slate-400">
                        {latestRelease.tagName} · {formatShortSha(latestRelease.commitSha)} ·{' '}
                        {formatReleaseDate(latestRelease.updatedAt)}
                        {latestRelease.apkAsset?.sizeBytes
                          ? ` · ${formatBytes(latestRelease.apkAsset.sizeBytes)}`
                          : ''}
                      </p>
                    </div>

                    {latestRelease.notes && (
                      <div
                        data-release-changelog="true"
                        className="max-h-48 overflow-y-auto rounded-lg border border-white/8 bg-[#0d0f12]/80 px-3 py-2.5 text-xs leading-relaxed text-slate-300 md:bg-[#151921]/80"
                      >
                        {parsedChangelogSections.length > 0 ? (
                          <div className="space-y-2.5">
                            {parsedChangelogSections.map((section) => (
                              <div key={section.title} className="space-y-1">
                                <p className="text-[11px] font-semibold text-[#fb923c]">
                                  {section.title}
                                </p>
                                <ul className="space-y-1">
                                  {section.items.map((item, idx) => (
                                    <li
                                      key={`${section.title}-${idx}`}
                                      className={item.isBullet ? 'flex items-start gap-1.5' : 'text-slate-300'}
                                    >
                                      {item.isBullet && (
                                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-500" />
                                      )}
                                      <span className="min-w-0 break-words">
                                        {item.scope ? (
                                          <>
                                            <span className="font-semibold text-slate-100">
                                              {item.scope}:
                                            </span>{' '}
                                            {item.text}
                                          </>
                                        ) : (
                                          item.text
                                        )}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="whitespace-pre-line break-words">
                            {latestRelease.notes}
                          </div>
                        )}
                      </div>
                    )}

                    {(() => {
                      const isUpdateBusy = isApkUpdateBusy(
                        downloadingAppUpdate,
                        apkDownloadProgress
                      );
                      const hasCachedApkForRelease = isCachedApkMatchingRelease(
                        cachedUpdateApk,
                        latestRelease
                      );
                      const assetName = latestRelease.apkAsset?.name || 'Anisync.apk';
                      const primaryButtonLabel = isUpdateBusy
                        ? apkDownloadProgress?.stage === 'installing'
                          ? hasUpdate
                            ? `Instalando atualização (${assetName})...`
                            : `Instalando ${assetName}...`
                          : apkDownloadProgress?.stage === 'verifying'
                            ? hasUpdate
                              ? `Verificando atualização (${assetName})...`
                              : `Verificando ${assetName}...`
                            : hasUpdate
                              ? `Baixando atualização (${assetName})...`
                              : `Baixando ${assetName}...`
                        : hasCachedApkForRelease
                          ? hasUpdate
                            ? `Instalar atualização salva (${assetName})`
                            : `Instalar ${assetName} salvo`
                          : hasUpdate
                            ? `Baixar atualização (${assetName})`
                            : `Baixar ${assetName}`;

                      return (
                        <>
                          {(isUpdateBusy ||
                            (apkDownloadProgress && apkDownloadProgress.stage !== 'cancelled')) && (
                            <div className="space-y-2 rounded-lg border border-white/8 bg-[#0d0f12] p-3 md:bg-[#151921]">
                              <div className="flex items-center justify-between gap-2.5 text-xs">
                                <span className="min-w-0 flex-1 font-medium leading-snug text-slate-200">
                                  {apkDownloadProgress?.stage === 'verifying'
                                    ? 'Verificando integridade SHA-256 e assinatura...'
                                    : apkDownloadProgress?.stage === 'installing'
                                      ? 'Abrindo instalador do sistema Android...'
                                      : apkDownloadProgress?.stage === 'installed'
                                        ? 'Atualização concluída!'
                                        : apkDownloadProgress?.stage === 'error'
                                          ? apkDownloadProgress.message || 'Falha ao atualizar APK.'
                                          : `Baixando atualização... ${apkDownloadProgress?.percent ?? 0}%`}
                                </span>
                                {apkDownloadProgress?.stage === 'error' ||
                                apkDownloadProgress?.stage === 'installed' ? (
                                  <button
                                    type="button"
                                    onClick={onDismissApkProgress}
                                    aria-label="Fechar aviso de atualização"
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#151921] text-slate-400 transition-colors hover:border-white/25 hover:text-white md:bg-[#0d0f12]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={onCancelAppUpdate}
                                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-md border border-white/12 bg-[#151921] px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-rose-500/45 hover:text-rose-200 md:bg-[#0d0f12]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                    <span>Cancelar</span>
                                  </button>
                                )}
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                                <div
                                  className={`h-full rounded-full transition-all duration-200 ${
                                    apkDownloadProgress?.stage === 'error'
                                      ? 'bg-red-500'
                                      : apkDownloadProgress?.stage === 'installed'
                                        ? 'bg-emerald-400'
                                        : 'bg-[#f97316]'
                                  }`}
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      Math.max(
                                        apkDownloadProgress?.stage === 'verifying' ||
                                          apkDownloadProgress?.stage === 'installing' ||
                                          apkDownloadProgress?.stage === 'installed'
                                          ? 100
                                          : 6,
                                        apkDownloadProgress?.percent ?? 6
                                      )
                                    )}%`,
                                  }}
                                />
                              </div>
                              {apkDownloadProgress &&
                                (apkDownloadProgress.downloadedBytes > 0 ||
                                  (apkDownloadProgress.speedBytesPerSec ?? 0) > 0) && (
                                  <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-400">
                                    <span>
                                      {apkDownloadProgress.stage === 'downloading' &&
                                      (apkDownloadProgress.speedBytesPerSec ?? 0) > 0
                                        ? `${formatBytes(apkDownloadProgress.speedBytesPerSec!)}/s${
                                            apkDownloadProgress.engine
                                              ? ` · ${apkDownloadProgress.engine}`
                                              : ''
                                          }`
                                        : apkDownloadProgress.engine &&
                                            apkDownloadProgress.stage === 'downloading'
                                          ? apkDownloadProgress.engine
                                          : ''}
                                    </span>
                                    <span>
                                      {apkDownloadProgress.downloadedBytes > 0
                                        ? `${formatBytes(apkDownloadProgress.downloadedBytes)}${
                                            apkDownloadProgress.totalBytes > 0
                                              ? ` / ${formatBytes(apkDownloadProgress.totalBytes)}`
                                              : ''
                                          }`
                                        : ''}
                                    </span>
                                  </div>
                                )}
                            </div>
                          )}

                          {hasCachedApkForRelease && cachedUpdateApk && !isUpdateBusy && (
                            <div
                              data-cached-apk-banner="true"
                              className="flex flex-col gap-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3 text-xs text-emerald-200 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                                <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400 sm:mt-0" />
                                <div className="min-w-0 flex-1 leading-snug">
                                  <p className="font-medium text-emerald-100">
                                    APK salvo no app
                                    {cachedUpdateApk.sizeBytes > 0
                                      ? ` (${formatBytes(cachedUpdateApk.sizeBytes)})`
                                      : ''}
                                  </p>
                                  <p className="mt-0.5 text-[11px] text-emerald-200/80">
                                    Disponível por{' '}
                                    {formatCachedApkRemaining(
                                      cachedUpdateApk.savedAt > 0
                                        ? Math.min(
                                            cachedUpdateApk.expiresAt,
                                            cachedUpdateApk.savedAt + CACHED_APK_RETENTION_MS
                                          )
                                        : cachedUpdateApk.expiresAt
                                    )}{' '}
                                    para reinstalar ou compartilhar.
                                  </p>
                                </div>
                              </div>

                              {(onShareCachedUpdateApk || onClearCachedUpdateApk) && (
                                <div
                                  className={`grid shrink-0 gap-2 sm:flex sm:items-center ${
                                    onShareCachedUpdateApk && onClearCachedUpdateApk
                                      ? 'grid-cols-2'
                                      : 'grid-cols-1'
                                  }`}
                                >
                                  {onShareCachedUpdateApk && (
                                    <button
                                      type="button"
                                      data-share-cached-apk-button="true"
                                      disabled={sharingCachedUpdateApk || isUpdateBusy}
                                      onClick={onShareCachedUpdateApk}
                                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-emerald-400/25 bg-[#0d0f12]/75 px-3 py-1.5 text-[11px] font-medium text-emerald-100 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {sharingCachedUpdateApk ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Share2 className="h-3.5 w-3.5" />
                                      )}
                                      <span>
                                        {sharingCachedUpdateApk
                                          ? 'Compartilhando...'
                                          : 'Compartilhar APK'}
                                      </span>
                                    </button>
                                  )}

                                  {onClearCachedUpdateApk && (
                                    <button
                                      type="button"
                                      data-clear-cached-apk-button="true"
                                      disabled={clearingCachedUpdateApk || isUpdateBusy}
                                      onClick={onClearCachedUpdateApk}
                                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-emerald-400/25 bg-[#0d0f12]/75 px-3 py-1.5 text-[11px] font-medium text-emerald-100 transition-colors hover:border-red-400/50 hover:bg-red-500/15 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      {clearingCachedUpdateApk ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-3.5 w-3.5" />
                                      )}
                                      <span>
                                        {clearingCachedUpdateApk ? 'Apagando...' : 'Apagar agora'}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* The progress card above appears, grows and goes away while the
                              APK downloads: keep these buttons still under the finger. */}
                          <KeepInPlace
                            watch={JSON.stringify([isUpdateBusy, apkDownloadProgress])}
                            className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
                          >
                            {latestRelease.apkAsset && (
                              <button
                                type="button"
                                data-update-download-button="true"
                                disabled={isUpdateBusy}
                                aria-busy={isUpdateBusy || undefined}
                                onClick={onDownloadAppUpdate}
                                className={`inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto ${
                                  hasUpdate
                                    ? 'bg-[#f97316] text-[#0d0f12] hover:bg-[#fb923c]'
                                    : 'border border-white/12 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]'
                                }`}
                              >
                                {isUpdateBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                ) : (
                                  <Download className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span className="truncate">{primaryButtonLabel}</span>
                              </button>
                            )}

                            <a
                              href={latestRelease.htmlUrl || GITHUB_RELEASES_PAGE_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/25 hover:text-white sm:w-auto md:bg-[#151921]"
                            >
                              <span>Ver release no GitHub</span>
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                            </a>
                          </KeepInPlace>
                        </>
                      );
                    })()}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Nenhuma release publicada ainda no repositório do GitHub.
                  </p>
                )}
              </div>
            )}

            {swUpdateAvailable && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-3">
                <span className="text-xs text-[#fb923c]">
                  Nova atualização web em cache pronta para aplicar.
                </span>
                <button
                  type="button"
                  onClick={onApplySwUpdate}
                  className="min-h-[38px] rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] hover:bg-[#fb923c]"
                >
                  Recarregar app Web
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={rootScrollRef}
      data-settings-root="true"
      className="fixed inset-0 z-50 overflow-hidden bg-[#0d0f12] md:flex md:items-center md:justify-center md:bg-black/80 md:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col overflow-hidden bg-[#0d0f12] text-[#f1f5f9] md:h-[min(88dvh,820px)] md:min-h-0 md:max-w-[min(94vw,1220px)] md:flex-row md:rounded-2xl md:border md:border-white/12 md:bg-[#151921] md:shadow-2xl"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {/* DESKTOP LEFT SIDEBAR */}
        <aside
          aria-label="Categorias de configurações"
          className="hidden md:flex md:w-60 lg:w-[272px] md:shrink-0 md:flex-col md:border-r md:border-white/10 md:bg-[#0d0f12]/70"
        >
          <div className="border-b border-white/10 px-5 py-4">
            <h2 id="settings-modal-title" className="font-['Outfit'] text-lg font-bold text-white">
              Configurações
            </h2>
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
              Anisync {currentVersionLabel}
            </p>
          </div>

          <nav className="flex-1 space-y-1 overflow-y-auto p-3">
            {categories.map((cat) => {
              const Icon = cat.icon;
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-settings-nav={cat.id}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSelectCategory(cat.id)}
                  className={`flex min-h-[48px] w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-[#f97316]/35 bg-[#f97316]/12 text-white'
                      : 'border-transparent text-slate-300 hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      active ? 'text-[#f97316]' : 'text-slate-400'
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium leading-snug">{cat.label}</span>
                    <span
                      className={`mt-0.5 block truncate text-[11px] tabular-nums ${
                        cat.accentNote ? 'font-medium text-[#fb923c]' : 'text-slate-500'
                      }`}
                    >
                      {cat.accentNote || cat.summary}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* MOBILE TOP BAR (Fixed outside scroll containers so Android scrollbar never crosses header) */}
        <div
          data-settings-mobile-header="true"
          className="z-20 flex shrink-0 items-center gap-3 border-b border-white/10 bg-[#0d0f12] px-4 py-3 md:hidden"
        >
          <button
            type="button"
            data-settings-mobile-back="true"
            data-settings-mobile-back-action={mobileDetailOpen ? mobileBackAction : 'close'}
            onClick={mobileDetailOpen ? handleMobileBack : onClose}
            aria-label={
              !mobileDetailOpen || mobileBackAction === 'close'
                ? 'Voltar para tela anterior'
                : 'Voltar para categorias de configurações'
            }
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#151921] text-slate-200 transition-colors hover:text-white"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-['Outfit'] text-lg font-bold text-white">
              {mobileDetailOpen ? activeCategoryMeta.label : 'Configurações'}
            </h2>
            {!mobileDetailOpen ? (
              <p className="truncate font-mono text-[11px] tabular-nums text-slate-500">
                Anisync {currentVersionLabel}
              </p>
            ) : activeCategoryMeta.mobileSubtitle ? (
              <p className="truncate text-[11px] text-slate-400">
                {activeCategoryMeta.mobileSubtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            data-settings-mobile-close="true"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#151921] text-slate-200 transition-colors hover:border-white/25 hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* MOBILE CATEGORY INDEX (Level 1) */}
        {!mobileDetailOpen && (
          <div
            ref={indexScrollRef}
            data-settings-mobile-index="true"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:hidden"
          >
            <div className="divide-y divide-white/8 overflow-hidden rounded-2xl border border-white/10 bg-[#151921]">
              {categories.map((cat) => {
                const Icon = cat.icon;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    data-settings-mobile-cat={cat.id}
                    onClick={() => handleSelectCategory(cat.id, true)}
                    className="flex min-h-[70px] w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors active:bg-white/[0.04]"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/8 bg-[#0d0f12] text-[#f97316]">
                      <Icon className="h-4.5 w-4.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-white">
                        {cat.label}
                      </span>
                      <span
                        className={`mt-0.5 block truncate text-xs tabular-nums ${
                          cat.accentNote ? 'font-medium text-[#fb923c]' : 'text-slate-400'
                        }`}
                      >
                        {cat.summary}
                      </span>
                    </span>
                    <ChevronRight className="h-4.5 w-4.5 shrink-0 text-slate-500" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* RIGHT CONTENT PANE (Always shown on Desktop; shown on Mobile when mobileDetailOpen) */}
        <div
          className={`${
            mobileDetailOpen ? 'flex' : 'hidden md:flex'
          } min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}
        >
          {/* Desktop Category Header */}
          <div className="hidden shrink-0 items-center justify-between gap-4 border-b border-white/10 px-6 py-4 md:flex">
            <div className="min-w-0">
              <h3 className="font-['Outfit'] text-lg font-bold text-white">
                {activeCategoryMeta.label}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {activeCategoryMeta.description}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar configurações"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0d0f12] text-slate-300 transition-colors hover:border-white/25 hover:text-white"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div
            ref={contentScrollRef}
            data-settings-content-scroll="true"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-4 md:px-6 md:py-5"
          >
            {renderCategoryContent()}
          </div>
        </div>
      </div>
    </div>
  );
}
