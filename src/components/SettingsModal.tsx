import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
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
  GripVertical,
  HardDrive,
  KeyRound,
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
import {
  formatBytes,
  formatShortSha,
  GITHUB_RELEASES_PAGE_URL,
  type AppBuildInfo,
  type AppUpdateCheckResult,
} from '../lib/appUpdater';
import {
  parseAnisyncBackupJson,
  type AnisyncBackupPayload,
  type BackupImportMode,
  type BackupImportSummary,
} from '../lib/backup';
import { parseReleaseChangelog } from '../lib/changelogParser';
import {
  buildLivePriorityViewModel,
  reorderPriorityChain,
  toggleSourceCapability,
  type MetadataPriorityDomainId,
  type MetadataSourceId,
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
import type { CatalogSourceCredentials } from '../lib/types';
import type { NavSection } from './Header';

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
  checkingEpisodes: boolean;
  notificationPermission: NotificationPermissionStatus;
  onCheckEpisodesNow: () => void;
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
  swUpdateAvailable: boolean;
  onCheckAppUpdateNow: () => void;
  onDownloadAppUpdate: () => void;
  onCancelAppUpdate: () => void;
  onDismissApkProgress: () => void;
  onApplySwUpdate: () => void;
  // Local data actions
  historyCount: number;
  alertsCount: number;
  onClearHistory: () => void;
  onClearAlerts: () => void;
  onExportBackup: (destination?: 'downloads' | 'share') => Promise<void> | void;
  onImportBackup: (payload: AnisyncBackupPayload, mode: BackupImportMode) => void;
  // Offline video downloads settings & quick jump
  offlineDownloads?: OfflineDownloadRecord[];
  onOpenDownloadsTab?: () => void;
  onClearOfflineQueue?: () => void;
  onDeleteAllOfflineDownloads?: () => void;
}

interface ToggleSwitchProps {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}

function ToggleSwitch({ id, checked, onChange, disabled = false, label }: ToggleSwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f97316] disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? 'border-[#f97316] bg-[#f97316]'
          : 'border-white/15 bg-[#0d0f12]'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full transition-transform ${
          checked ? 'translate-x-6 bg-[#0d0f12]' : 'translate-x-1 bg-slate-400'
        }`}
      />
    </button>
  );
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
  checkingEpisodes,
  notificationPermission,
  onCheckEpisodesNow,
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
  swUpdateAvailable,
  onCheckAppUpdateNow,
  onDownloadAppUpdate,
  onCancelAppUpdate,
  onDismissApkProgress,
  onApplySwUpdate,
  historyCount,
  alertsCount,
  onClearHistory,
  onClearAlerts,
  onExportBackup,
  onImportBackup,
  offlineDownloads = [],
  onOpenDownloadsTab,
  onClearOfflineQueue,
  onDeleteAllOfflineDownloads,
}: SettingsModalProps) {
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const rootScrollRef = useRef<HTMLDivElement>(null);
  const indexScrollRef = useRef<HTMLDivElement>(null);
  const contentScrollRef = useRef<HTMLDivElement>(null);

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(() =>
    resolveSettingsCategory(focusSection)
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState<boolean>(openToCategory);
  const [openedDirectlyToCategory, setOpenedDirectlyToCategory] = useState<boolean>(
    openToCategory || focusSection !== 'general'
  );
  const [navigatedViaIndex, setNavigatedViaIndex] = useState<boolean>(false);
  const [showCredsPanel, setShowCredsPanel] = useState(false);
  const [testingSourceIds, setTestingSourceIds] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, SourceTestResult>>({});
  const [testingCatalogId, setTestingCatalogId] = useState<string | null>(null);
  const [catalogTestResults, setCatalogTestResults] = useState<Record<string, SourceTestResult>>({});
  const [highlightedPrioritySource, setHighlightedPrioritySource] =
    useState<MetadataSourceId | null>(null);
  const [draggingPriorityStep, setDraggingPriorityStep] = useState<{
    chainId: MetadataPriorityDomainId;
    sourceId: MetadataSourceId;
  } | null>(null);
  const priorityListRefs = useRef<
    Partial<Record<MetadataPriorityDomainId, HTMLOListElement | null>>
  >({});
  const metadataPrioritiesRef = useRef(settings.metadataPriorities);
  metadataPrioritiesRef.current = settings.metadataPriorities;
  const metadataDisabledCapabilitiesRef = useRef(settings.metadataDisabledCapabilities);
  metadataDisabledCapabilitiesRef.current = settings.metadataDisabledCapabilities;
  const suppressPriorityClickRef = useRef(false);
  const cleanupPriorityDragRef = useRef<(() => void) | null>(null);
  const [exportingBackup, setExportingBackup] = useState<'downloads' | 'share' | null>(null);
  const [backupError, setBackupError] = useState('');
  const [confirmClearAllOffline, setConfirmClearAllOffline] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [engineInfo, setEngineInfo] = useState<DownloadEnginesInfo | null>(null);
  const [loadingEngineInfo, setLoadingEngineInfo] = useState(false);
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
  const [ytDlpStatusMsg, setYtDlpStatusMsg] = useState('');
  const [pendingBackupImport, setPendingBackupImport] = useState<{
    filename: string;
    payload: AnisyncBackupPayload;
    summary: BackupImportSummary;
  } | null>(null);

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
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          updatesPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }
    rootScrollRef.current?.scrollTo({ top: 0 });
    indexScrollRef.current?.scrollTo({ top: 0 });
    contentScrollRef.current?.scrollTo({ top: 0 });
  }, [open, activeCategory, mobileDetailOpen, focusSection]);

  const backToMobileIndexRef = useRef<() => void>(() => {
    setMobileDetailOpen(false);
  });
  backToMobileIndexRef.current = () => {
    setMobileDetailOpen(false);
  };

  useEffect(() => {
    if (!onMobileDetailStateChange) return;
    if (!open) {
      onMobileDetailStateChange(false, () => {});
      return;
    }
    onMobileDetailStateChange(mobileDetailOpen, () => backToMobileIndexRef.current());
    return () => {
      onMobileDetailStateChange(false, () => {});
    };
  }, [open, mobileDetailOpen, onMobileDetailStateChange]);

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
        hasCustomTvdbKey: Boolean(settings.catalogCredentials.tvdbApiKey?.trim()),
        serviceTestResults: catalogTestResults,
        priorityOverrides: settings.metadataPriorities,
        disabledCapabilities: settings.metadataDisabledCapabilities,
      }),
    [
      settings.episodeSources,
      settings.catalogCredentials.tvdbApiKey,
      settings.metadataPriorities,
      settings.metadataDisabledCapabilities,
      catalogTestResults,
    ]
  );

  useEffect(() => {
    return () => {
      cleanupPriorityDragRef.current?.();
      cleanupPriorityDragRef.current = null;
    };
  }, []);

  const commitPriorityReorder = (
    chainId: MetadataPriorityDomainId,
    fromIndex: number,
    toIndex: number
  ) => {
    const nextOverrides = reorderPriorityChain(
      metadataPrioritiesRef.current,
      chainId,
      fromIndex,
      toIndex,
      metadataDisabledCapabilitiesRef.current
    );
    metadataPrioritiesRef.current = nextOverrides;
    onUpdateSettings({ metadataPriorities: nextOverrides });
  };

  const handleToggleServiceCapability = (
    sourceId: MetadataSourceId,
    domainId: MetadataPriorityDomainId
  ) => {
    const nextDisabled = toggleSourceCapability(
      metadataDisabledCapabilitiesRef.current,
      sourceId,
      domainId
    );
    metadataDisabledCapabilitiesRef.current = nextDisabled;
    onUpdateSettings({ metadataDisabledCapabilities: nextDisabled });
  };

  const handlePriorityStepPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    chainId: MetadataPriorityDomainId,
    sourceId: MetadataSourceId,
    isReorderable: boolean
  ) => {
    if (!isReorderable || event.button !== 0) return;

    cleanupPriorityDragRef.current?.();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let hasDragged = false;

    const handlePointerMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      if (!hasDragged) {
        if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 6) {
          return;
        }
        hasDragged = true;
        suppressPriorityClickRef.current = true;
        setDraggingPriorityStep({ chainId, sourceId });
      }

      moveEv.preventDefault();
      const listEl = priorityListRefs.current[chainId];
      if (!listEl) return;

      const stepEls = Array.from(
        listEl.querySelectorAll<HTMLButtonElement>('[data-priority-step]')
      );
      const fromIdx = stepEls.findIndex(
        (el) => el.getAttribute('data-priority-source') === sourceId
      );
      if (fromIdx < 0) return;

      let targetIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < stepEls.length; i += 1) {
        const rect = stepEls[i].getBoundingClientRect();
        if (
          moveEv.clientX >= rect.left &&
          moveEv.clientX <= rect.right &&
          moveEv.clientY >= rect.top &&
          moveEv.clientY <= rect.bottom
        ) {
          targetIdx = i;
          break;
        }
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.hypot(moveEv.clientX - cx, moveEv.clientY - cy);
        if (dist < bestDist) {
          bestDist = dist;
          targetIdx = i;
        }
      }

      if (targetIdx >= 0 && targetIdx !== fromIdx) {
        commitPriorityReorder(chainId, fromIdx, targetIdx);
      }
    };

    const stopDrag = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDrag);
      window.removeEventListener('pointercancel', stopDrag);
      cleanupPriorityDragRef.current = null;
      setDraggingPriorityStep(null);
      if (hasDragged) {
        window.setTimeout(() => {
          suppressPriorityClickRef.current = false;
        }, 0);
      }
    };

    cleanupPriorityDragRef.current = stopDrag;
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
  };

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

  const handleBackupFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupError('');
    try {
      const text = await file.text();
      const parsed = parseAnisyncBackupJson(text);
      if (!parsed.ok) {
        setPendingBackupImport(null);
        setBackupError(parsed.error);
        return;
      }
      setPendingBackupImport({
        filename: file.name,
        payload: parsed.payload,
        summary: parsed.summary,
      });
    } catch {
      setPendingBackupImport(null);
      setBackupError('Não foi possível ler o arquivo selecionado.');
    }
  };

  const handleExportBackupClick = async (destination: 'downloads' | 'share') => {
    if (exportingBackup) return;
    setBackupError('');
    setExportingBackup(destination);
    try {
      await onExportBackup(destination);
    } finally {
      setExportingBackup(null);
    }
  };

  const handleConfirmBackupImport = (mode: BackupImportMode) => {
    if (!pendingBackupImport) return;
    onImportBackup(pendingBackupImport.payload, mode);
    setPendingBackupImport(null);
    setBackupError('');
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mobileDetailOpen && window.innerWidth < 768) {
          setMobileDetailOpen(false);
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

  const handleTestCatalogService = async (serviceId: string, serviceName: string) => {
    setTestingCatalogId(serviceId);
    try {
      const res = await apiFetch('/api/catalog/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId,
          credentials: serviceId === 'thetvdb' ? settings.catalogCredentials : undefined,
        }),
      });
      const data = (await res.json()) as SourceTestResult;
      setCatalogTestResults((prev) => ({ ...prev, [serviceId]: data }));
    } catch (err) {
      setCatalogTestResults((prev) => ({
        ...prev,
        [serviceId]: {
          ok: false,
          sourceId: serviceId,
          sourceName: serviceName,
          message: err instanceof Error ? err.message : 'Falha ao testar serviço.',
          latencyMs: 0,
        },
      }));
    } finally {
      setTestingCatalogId(null);
    }
  };

  const updateCredentialField = (key: keyof CatalogSourceCredentials, value: string) => {
    onUpdateSettings({
      catalogCredentials: {
        ...settings.catalogCredentials,
        [key]: value.trim() || undefined,
      },
    });
  };

  const categories: Array<{
    id: SettingsCategoryId;
    label: string;
    description: string;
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
      description: 'Fontes consultadas para localizar episódios e servidores de reprodução.',
      summary: `${enabledProvidersCount} ${enabledProvidersCount === 1 ? 'provedor ativo' : 'provedores ativos'}`,
      icon: Server,
    },
    {
      id: 'metadata',
      label: 'Metadados e Prioridades',
      description: 'Defina a ordem de prioridade e os recursos ativos de cada fonte de metadados.',
      summary: livePriorityVm.hasCustomPriorities
        ? 'Configuração personalizada ativa'
        : `Ordem padrão · ${livePriorityVm.activeServicesCount} ${
            livePriorityVm.activeServicesCount === 1 ? 'fonte ativa' : 'fontes ativas'
          }`,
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
      description: 'Backup JSON, atualizações do aplicativo e limpeza de dados locais.',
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
    if (mobileBackAction === 'close') {
      onClose();
      return;
    }
    setMobileDetailOpen(false);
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
              <select
                id="default-section-select"
                value={settings.defaultSection}
                onChange={(e) =>
                  onUpdateSettings({ defaultSection: e.target.value as NavSection })
                }
                className="min-h-[42px] w-full shrink-0 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-medium text-slate-100 focus:border-[#f97316] focus:outline-none sm:w-auto md:bg-[#151921]"
              >
                <option value="releases">Início</option>
                <option value="calendar">Calendário</option>
                <option value="catalog">Catálogo</option>
                <option value="library">Listas</option>
              </select>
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
              <select
                id="video-scale-select"
                value={settings.videoScale}
                onChange={(e) =>
                  onUpdateSettings({ videoScale: e.target.value as VideoScaleMode })
                }
                className="min-h-[42px] w-full shrink-0 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-medium text-slate-100 focus:border-[#f97316] focus:outline-none sm:w-auto md:bg-[#151921]"
              >
                {VIDEO_SCALE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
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
      return (
        <div className="space-y-4" data-settings-panel="providers">
          <p className="text-xs leading-relaxed text-slate-400">
            O Início, o Catálogo, a Busca e os Episódios consultam os provedores abaixo para localizar os servidores de vídeo.
          </p>

          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            {settings.episodeSources.map((src) => {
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

    if (activeCategory === 'metadata') {
      return (
        <div className="space-y-4" data-settings-panel="metadata">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs leading-relaxed text-slate-400">
              Arraste as fontes para reorganizar a prioridade ou ative e desative cada recurso individualmente abaixo.
            </p>
            <button
              type="button"
              onClick={() => setShowCredsPanel((prev) => !prev)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#151921] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white md:bg-[#0d0f12]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#f97316]" />
              <span>{showCredsPanel ? 'Ocultar chave TheTVDB' : 'Chave TheTVDB (opcional)'}</span>
            </button>
          </div>

          {showCredsPanel && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/80">
              <p className="text-xs leading-relaxed text-slate-400">
                O TheTVDB já funciona automaticamente sem chave. Caso possua uma chave pessoal da API v4 do TheTVDB, informe abaixo:
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="cred-tvdb-key" className="mb-1 block text-xs font-medium text-slate-300">
                    TheTVDB v4 API Key
                  </label>
                  <input
                    id="cred-tvdb-key"
                    type="password"
                    value={settings.catalogCredentials.tvdbApiKey || ''}
                    onChange={(e) => updateCredentialField('tvdbApiKey', e.target.value)}
                    placeholder="Opcional"
                    className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                  />
                </div>
                <div>
                  <label htmlFor="cred-tvdb-pin" className="mb-1 block text-xs font-medium text-slate-300">
                    TheTVDB Subscriber PIN
                  </label>
                  <input
                    id="cred-tvdb-pin"
                    type="password"
                    value={settings.catalogCredentials.tvdbPin || ''}
                    onChange={(e) => updateCredentialField('tvdbPin', e.target.value)}
                    placeholder="Opcional"
                    className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs text-white focus:border-[#f97316] focus:outline-none md:bg-[#151921]"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">
            {/* Live Priority Flow */}
            <div
              data-testid="live-priority-matrix"
              className="space-y-3 bg-white/[0.015] px-2.5 py-3.5 sm:px-4 sm:py-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="block text-xs font-semibold text-slate-100">
                    Ordem de prioridade atual
                  </span>
                  <span className="block text-[11px] text-slate-400">
                    Segure e arraste para reorganizar · clique em uma fonte para destacar
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {livePriorityVm.hasCustomPriorities && (
                    <button
                      type="button"
                      data-testid="reset-priority-order"
                      onClick={() =>
                        onUpdateSettings({
                          metadataPriorities: {},
                          metadataDisabledCapabilities: {},
                        })
                      }
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#f97316]/35 bg-[#f97316]/10 px-2.5 py-1 text-[11px] font-medium text-[#fdba74] transition-colors hover:border-[#f97316]/65 hover:bg-[#f97316]/20 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restaurar padrão</span>
                    </button>
                  )}
                  {highlightedPrioritySource && (
                    <button
                      type="button"
                      onClick={() => setHighlightedPrioritySource(null)}
                      className="min-h-[32px] rounded-md border border-white/10 bg-[#0d0f12] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-[#f97316]/50 hover:text-white md:bg-[#151921]"
                    >
                      Limpar destaque
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {livePriorityVm.chains.map((chain) => {
                  const isCompactInline = chain.steps.length <= 2;
                  const isDenseRow = chain.steps.length >= 4;
                  const expandMobileItems = chain.steps.length > 1;
                  return (
                    <div
                      key={chain.id}
                      data-priority-chain={chain.id}
                      className={`flex flex-col gap-1.5 rounded-lg border border-white/6 bg-[#0d0f12]/80 px-2.5 py-2.5 sm:px-3 ${
                        isCompactInline
                          ? 'sm:flex-row sm:items-center sm:justify-between sm:gap-3'
                          : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-100">
                          <span>{chain.label}</span>
                          {chain.isCustomized && (
                            <span
                              data-priority-customized={chain.id}
                              className="text-[10.5px] font-medium text-[#fb923c]"
                            >
                              · Personalizado
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] leading-snug text-slate-500">
                          {chain.fieldsSummary}
                        </span>
                      </div>

                      {chain.steps.length === 0 ? (
                        <p
                          data-priority-empty={chain.id}
                          className="text-[11px] font-medium text-slate-500 sm:shrink-0"
                        >
                          Nenhuma fonte ativa
                        </p>
                      ) : (
                        <ol
                          ref={(el) => {
                            priorityListRefs.current[chain.id] = el;
                          }}
                          aria-label={`Ordem de prioridade para ${chain.label}`}
                          className={`flex w-full flex-wrap items-center ${
                            isCompactInline
                              ? 'gap-1.5 sm:w-auto sm:shrink-0 sm:justify-end sm:gap-1'
                              : isDenseRow
                                ? 'gap-1 sm:flex-nowrap sm:gap-x-0.5 sm:gap-y-1.5'
                                : 'gap-1.5 sm:gap-1'
                          }`}
                        >
                        {chain.steps.map((step, idx) => {
                          const isPrimary = step.rank === 1;
                          const isDragging =
                            draggingPriorityStep?.chainId === chain.id &&
                            draggingPriorityStep?.sourceId === step.sourceId;
                          const isHighlighted = highlightedPrioritySource === step.sourceId;
                          const isDimmed =
                            highlightedPrioritySource !== null && !isHighlighted && !isDragging;
                          return (
                            <li
                              key={`${chain.id}-${step.sourceId}`}
                              className={`inline-flex min-w-0 items-center ${
                                expandMobileItems ? 'flex-auto sm:flex-none' : 'flex-none'
                              } ${isDenseRow ? 'sm:gap-0.5' : 'sm:gap-1'}`}
                            >
                              {idx > 0 && (
                                <ChevronRight
                                  aria-hidden="true"
                                  className="hidden h-2.5 w-2.5 shrink-0 text-slate-600 sm:block"
                                />
                              )}
                              <button
                                type="button"
                                data-priority-step={`${chain.id}:${step.sourceId}`}
                                data-priority-source={step.sourceId}
                                data-priority-dragging={isDragging ? 'true' : undefined}
                                aria-pressed={isHighlighted}
                                title={
                                  chain.isReorderable
                                    ? `${step.rank}º (${step.roleLabel}): ${step.label}${step.detail ? ` (${step.detail})` : ''} · Arraste ou use ←/→ para reordenar`
                                    : `${step.rank}º (${step.roleLabel}): ${step.label}`
                                }
                                onPointerDown={(e) =>
                                  handlePriorityStepPointerDown(
                                    e,
                                    chain.id,
                                    step.sourceId,
                                    chain.isReorderable
                                  )
                                }
                                onKeyDown={(e) => {
                                  if (!chain.isReorderable) return;
                                  if (e.key === 'ArrowLeft' && idx > 0) {
                                    e.preventDefault();
                                    commitPriorityReorder(chain.id, idx, idx - 1);
                                  } else if (
                                    e.key === 'ArrowRight' &&
                                    idx < chain.steps.length - 1
                                  ) {
                                    e.preventDefault();
                                    commitPriorityReorder(chain.id, idx, idx + 1);
                                  }
                                }}
                                onClick={() => {
                                  if (suppressPriorityClickRef.current) return;
                                  setHighlightedPrioritySource((prev) =>
                                    prev === step.sourceId ? null : step.sourceId
                                  );
                                }}
                                className={`inline-flex min-h-[34px] w-full min-w-0 select-none items-center justify-center whitespace-nowrap rounded-md border py-1.5 font-medium transition-all sm:min-h-0 sm:w-auto ${
                                  isDenseRow
                                    ? 'gap-0.5 px-1.5 text-[10.5px] sm:gap-1 sm:px-2 sm:text-[11px]'
                                    : 'gap-1 px-2 text-[11px] sm:px-2.5'
                                } ${
                                  chain.isReorderable
                                    ? 'touch-none cursor-grab active:cursor-grabbing'
                                    : 'cursor-pointer'
                                } ${
                                  isDragging
                                    ? 'z-10 scale-[1.03] border-[#f97316] bg-[#f97316]/25 text-white shadow-lg shadow-[#f97316]/20 ring-2 ring-[#f97316]/50'
                                    : isHighlighted
                                      ? 'border-[#f97316] bg-[#f97316]/20 text-white ring-1 ring-[#f97316]/40'
                                      : step.inactive
                                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                                        : isPrimary
                                          ? 'border-[#f97316]/35 bg-[#f97316]/12 text-[#fdba74] hover:border-[#f97316]/60'
                                          : 'border-white/10 bg-[#151921] text-slate-300 hover:border-white/25 hover:text-white'
                                } ${isDimmed ? 'opacity-40' : ''}`}
                              >
                                {chain.isReorderable && (
                                  <GripVertical
                                    aria-hidden="true"
                                    className="h-2.5 w-2.5 shrink-0 opacity-45"
                                  />
                                )}
                                <span className="shrink-0 font-mono text-[10px] opacity-75">
                                  {step.rank}º
                                </span>
                                <span className="truncate">{step.label}</span>
                                {step.detail && (
                                  <span className="shrink-0 text-[10px] opacity-75">
                                    ({step.detail})
                                  </span>
                                )}
                                {step.testStatus && (
                                  <span
                                    aria-label={
                                      step.testStatus === 'ok'
                                        ? 'Serviço testado com sucesso'
                                        : 'Falha no último teste'
                                    }
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                      step.testStatus === 'ok'
                                        ? 'bg-emerald-400'
                                        : 'bg-amber-400'
                                    }`}
                                  />
                                )}
                              </button>
                            </li>
                          );
                        })}
                        </ol>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Integrated Metadata Services (dynamic registry with per-capability switches) */}
            {livePriorityVm.services.map((svc) => {
              const testResult = catalogTestResults[svc.id];
              const isTesting = testingCatalogId === svc.id;
              const isHighlighted = highlightedPrioritySource === svc.id;
              const allDisabled = svc.activeCapabilitiesCount === 0;
              const partiallyDisabled =
                svc.activeCapabilitiesCount > 0 &&
                svc.activeCapabilitiesCount < svc.totalCapabilitiesCount;
              return (
                <div
                  key={svc.id}
                  data-catalog-service-row={svc.id}
                  className={`space-y-2.5 px-3.5 py-3.5 transition-colors sm:px-4 ${
                    isHighlighted ? 'bg-[#f97316]/[0.06]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setHighlightedPrioritySource((prev) =>
                          prev === svc.id ? null : svc.id
                        )
                      }
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm font-medium text-slate-100">
                        <span className={allDisabled ? 'text-slate-400' : 'text-slate-100'}>
                          {svc.name}
                        </span>
                        {allDisabled ? (
                          <span className="text-[11px] font-medium text-slate-500">
                            · Desativado
                          </span>
                        ) : partiallyDisabled ? (
                          <span className="text-[11px] font-medium tabular-nums text-[#fb923c]">
                            · {svc.activeCapabilitiesCount}/{svc.totalCapabilitiesCount} ativos
                          </span>
                        ) : null}
                        {svc.extraStatus && (
                          <span className="text-[11px] font-medium text-emerald-300">
                            · {svc.extraStatus}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-400">
                        Ative ou desative os recursos fornecidos por {svc.shortName}
                      </span>
                    </button>
                    {svc.supportsTest && (
                      <button
                        type="button"
                        data-test-catalog-service={svc.id}
                        disabled={isTesting}
                        onClick={() => void handleTestCatalogService(svc.id, svc.name)}
                        className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50 md:bg-[#151921]"
                      >
                        {isTesting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                        ) : (
                          'Testar'
                        )}
                      </button>
                    )}
                  </div>

                  <div
                    role="group"
                    aria-label={`Recursos de ${svc.name}`}
                    className="flex flex-wrap gap-2"
                  >
                    {svc.capabilities.map((cap) => (
                      <button
                        key={`${svc.id}-${cap.domainId}`}
                        type="button"
                        role="switch"
                        aria-checked={cap.enabled}
                        aria-label={`${svc.name}: ${cap.domainLabel}`}
                        data-capability-toggle={`${svc.id}:${cap.domainId}`}
                        onClick={() => handleToggleServiceCapability(svc.id, cap.domainId)}
                        title={
                          cap.enabled && cap.rank !== null
                            ? `${cap.domainLabel} ativo (${cap.rank}º na fila) · Clique para desativar`
                            : `${cap.domainLabel} desativado · Clique para ativar`
                        }
                        className={`inline-flex min-h-[40px] max-w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f97316] sm:min-h-[36px] sm:px-3 ${
                          cap.enabled
                            ? 'border-[#f97316]/35 bg-[#f97316]/[0.08] text-slate-100 hover:border-[#f97316]/60 hover:bg-[#f97316]/[0.14]'
                            : 'border-white/10 bg-[#0d0f12]/70 text-slate-400 hover:border-white/20 hover:text-slate-200'
                        }`}
                      >
                        <span className="truncate">{cap.domainLabel}</span>
                        {cap.enabled && cap.rank !== null && (
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#fdba74]/85">
                            {cap.rank}º
                          </span>
                        )}
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors ${
                            cap.enabled
                              ? 'border-[#f97316] bg-[#f97316]'
                              : 'border-white/15 bg-[#151921]'
                          }`}
                        >
                          <span
                            className={`inline-block h-2.5 w-2.5 transform rounded-full transition-transform ${
                              cap.enabled
                                ? 'translate-x-3.5 bg-[#0d0f12]'
                                : 'translate-x-0.5 bg-slate-500'
                            }`}
                          />
                        </span>
                      </button>
                    ))}
                  </div>

                  {testResult && (
                    <p
                      data-catalog-test-result={svc.id}
                      className={`text-xs font-medium ${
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
                  Status do aria2c (aceleração paralela) e yt-dlp (extração de streams)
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
                      : 'Acelerador paralelo (fallback)'}
                </span>
              </div>
              <p className="font-mono text-xs tabular-nums text-slate-300">
                {engineInfo?.maxConnectionsPerServer ?? 16} conexões por servidor ·{' '}
                {engineInfo?.maxSplits ?? 32} partes ·{' '}
                {engineInfo?.maxConcurrentSegments ?? 16} segmentos HLS
              </p>
              <p className="text-xs leading-relaxed text-slate-400">
                {engineInfo?.aria2Available
                  ? 'Motor nativo aria2c em uso para baixar arquivos MP4 e segmentos HLS em velocidade máxima.'
                  : isNativeAndroid
                    ? 'Binário nativo aria2c indisponível nesta compilação; usando acelerador paralelo interno.'
                    : 'Sem binário aria2c neste ambiente web — usando acelerador paralelo padrão (o binário nativo vai embutido no app Android).'}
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
                        ? 'Aguardando atualização'
                        : 'Não instalado no servidor web'}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                {engineInfo?.ytdlpAvailable
                  ? 'Usado automaticamente como fallback para extrair players externos (embeds) e manter compatibilidade com novos servidores.'
                  : isNativeAndroid
                    ? 'Extrai streams de players externos quando o resolvedor padrão não encontra o vídeo. Toque abaixo para baixar/atualizar a versão estável.'
                    : 'Extração via yt-dlp e atualização direta dentro do app ficam ativas no app Android (ou em servidores web com yt-dlp instalado).'}
              </p>
              {(isNativeAndroid || Boolean(engineInfo?.ytdlpAvailable)) && (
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

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onSendTestNotification}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-white/12 bg-[#151921] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white md:bg-[#0d0f12]"
            >
              <Send className="h-3.5 w-3.5 text-[#f97316]" />
              <span>Enviar notificação de teste</span>
            </button>

            <button
              type="button"
              disabled={checkingEpisodes}
              onClick={onCheckEpisodesNow}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#f97316] px-4 py-2 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c] disabled:opacity-50"
            >
              {checkingEpisodes ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{checkingEpisodes ? 'Verificando...' : 'Verificar novos episódios'}</span>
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
          className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70"
        >
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-white">Backup de dados locais</h4>
            <p className="text-xs leading-relaxed text-slate-400">
              Exporte ou restaure favoritos, histórico, episódios assistidos e configurações em JSON.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-backup-export-downloads="true"
              disabled={exportingBackup !== null}
              onClick={() => void handleExportBackupClick('downloads')}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-[#f97316]/45 bg-[#f97316]/12 px-3.5 py-2 text-xs font-semibold text-[#fb923c] transition-colors hover:bg-[#f97316]/20 hover:text-white disabled:opacity-50"
            >
              {exportingBackup === 'downloads' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
              ) : (
                <Download className="h-3.5 w-3.5 text-[#f97316]" />
              )}
              <span>{isNativeAndroid ? 'Salvar em Downloads' : 'Exportar backup'}</span>
            </button>
            {isNativeAndroid && (
              <button
                type="button"
                data-backup-export-share="true"
                disabled={exportingBackup !== null}
                onClick={() => void handleExportBackupClick('share')}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white disabled:opacity-50 md:bg-[#151921]"
              >
                {exportingBackup === 'share' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                ) : (
                  <Share2 className="h-3.5 w-3.5 text-[#f97316]" />
                )}
                <span>Compartilhar</span>
              </button>
            )}
            <button
              type="button"
              data-backup-import="true"
              onClick={() => backupFileInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]"
            >
              <Upload className="h-3.5 w-3.5 text-[#f97316]" />
              <span>Importar backup</span>
            </button>
            <input
              ref={backupFileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleBackupFileSelected(e)}
              className="hidden"
              aria-label="Selecionar arquivo de backup JSON"
            />
          </div>

          {backupError && (
            <div className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {backupError}
            </div>
          )}

          {pendingBackupImport && (
            <div className="space-y-2.5 rounded-lg border border-[#f97316]/30 bg-[#0d0f12] p-3 md:bg-[#151921]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-white">
                    Restaurar {pendingBackupImport.filename}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {pendingBackupImport.summary.favoritesCount} favoritos ·{' '}
                    {pendingBackupImport.summary.historyCount} no histórico ·{' '}
                    {pendingBackupImport.summary.progressCount} episódios com progresso
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingBackupImport(null)}
                  aria-label="Cancelar importação"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#151921] text-slate-400 hover:text-white md:bg-[#0d0f12]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleConfirmBackupImport('merge')}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#0d0f12] transition-colors hover:bg-[#fb923c]"
                >
                  Mesclar com dados atuais
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmBackupImport('replace')}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:border-rose-400 hover:text-white"
                >
                  Substituir tudo
                </button>
              </div>
            </div>
          )}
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
              <select
                id="app-update-interval-select"
                disabled={!settings.autoCheckAppUpdates}
                value={settings.appUpdateIntervalHours}
                onChange={(e) =>
                  onUpdateSettings({
                    appUpdateIntervalHours: Number(e.target.value) as AppUpdateIntervalHours,
                  })
                }
                className="min-h-[40px] w-full shrink-0 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-medium text-slate-100 focus:border-[#f97316] focus:outline-none disabled:opacity-50 sm:w-auto md:bg-[#151921]"
              >
                {APP_UPDATE_INTERVAL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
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

                    {(downloadingAppUpdate ||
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
                        {apkDownloadProgress && apkDownloadProgress.downloadedBytes > 0 && (
                          <div className="flex justify-end font-mono text-[11px] tabular-nums text-slate-400">
                            {formatBytes(apkDownloadProgress.downloadedBytes)}
                            {apkDownloadProgress.totalBytes > 0
                              ? ` / ${formatBytes(apkDownloadProgress.totalBytes)}`
                              : ''}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {latestRelease.apkAsset && (
                        <button
                          type="button"
                          disabled={downloadingAppUpdate}
                          onClick={onDownloadAppUpdate}
                          className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                            hasUpdate
                              ? 'bg-[#f97316] text-[#0d0f12] hover:bg-[#fb923c]'
                              : 'border border-white/12 bg-[#0d0f12] text-slate-200 hover:border-[#f97316]/60 hover:text-white md:bg-[#151921]'
                          }`}
                        >
                          {downloadingAppUpdate ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {hasUpdate
                              ? `Baixar atualização (${latestRelease.apkAsset.name})`
                              : `Baixar ${latestRelease.apkAsset.name}`}
                          </span>
                        </button>
                      )}

                      <a
                        href={latestRelease.htmlUrl || GITHUB_RELEASES_PAGE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/25 hover:text-white md:bg-[#151921]"
                      >
                        <span>Ver release no GitHub</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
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

        {/* Manutenção */}
        <div className="space-y-3 rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
          <div>
            <h4 className="text-sm font-semibold text-white">Manutenção local</h4>
            <p className="mt-0.5 text-xs text-slate-400">
              Ações de limpeza do histórico, avisos e restauração das preferências padrão.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={historyCount === 0}
              onClick={onClearHistory}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/45 hover:text-rose-200 disabled:opacity-40 md:bg-[#151921]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpar histórico ({historyCount})</span>
            </button>
            <button
              type="button"
              disabled={alertsCount === 0}
              onClick={onClearAlerts}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d0f12] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/45 hover:text-rose-200 disabled:opacity-40 md:bg-[#151921]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpar avisos ({alertsCount})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirmResetAll) {
                  setConfirmResetAll(false);
                  onResetSettings();
                } else {
                  setConfirmResetAll(true);
                }
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                confirmResetAll
                  ? 'border-rose-500/60 bg-rose-500/20 text-rose-100'
                  : 'border-white/12 bg-[#0d0f12] text-slate-300 hover:border-white/25 hover:text-white md:bg-[#151921]'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{confirmResetAll ? 'Confirmar restauração?' : 'Restaurar padrões'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={rootScrollRef}
      data-settings-root="true"
      className="fixed inset-0 z-50 overflow-hidden bg-[#0d0f12] md:flex md:items-center md:justify-center md:bg-black/75 md:p-6 md:backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full flex-col overflow-hidden bg-[#0d0f12] text-[#f1f5f9] md:h-[min(86dvh,780px)] md:min-h-0 md:max-w-5xl md:flex-row md:rounded-2xl md:border md:border-white/12 md:bg-[#151921] md:shadow-2xl"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {/* DESKTOP LEFT SIDEBAR */}
        <aside
          aria-label="Categorias de configurações"
          className="hidden md:flex md:w-72 md:shrink-0 md:flex-col md:border-r md:border-white/10 md:bg-[#0d0f12]/70"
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
                    <span className="block truncate text-sm font-medium">{cat.label}</span>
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
              !mobileDetailOpen
                ? 'Fechar configurações'
                : mobileBackAction === 'close'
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
            {!mobileDetailOpen && (
              <p className="truncate font-mono text-[11px] tabular-nums text-slate-500">
                Anisync {currentVersionLabel}
              </p>
            )}
          </div>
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
