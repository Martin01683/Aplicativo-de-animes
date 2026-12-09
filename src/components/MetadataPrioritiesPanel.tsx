import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  GripVertical,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import {
  buildLivePriorityViewModel,
  clearAllCustomFieldRules,
  createCustomFieldRule,
  removeCustomFieldRule,
  reorderCustomFieldRule,
  reorderPriorityChain,
  toggleCustomFieldRuleSource,
  toggleGlobalMetadataSource,
  toggleSourceCapability,
  type CatalogServiceId,
  type LiveCatalogServiceView,
  type LiveCustomFieldRuleView,
  type LivePriorityChainView,
  type LivePriorityServiceTestStatus,
  type LivePriorityStepView,
  type MetadataFieldRuleId,
  type MetadataPriorityConfig,
  type MetadataPriorityDomainId,
  type MetadataSourceId,
} from '../lib/catalog/metadataPriorities';
import type { AppSettings } from '../lib/settings';
import type { SourceTestResult } from '../lib/sources/types';

export interface MetadataPrioritiesPanelProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  catalogTestResults: Record<string, LivePriorityServiceTestStatus>;
  onCatalogTestResult: (serviceId: string, result: LivePriorityServiceTestStatus) => void;
  onWarningBack: () => void;
  onOverlayOpenChange?: (isOpen: boolean, closeOverlay: () => void) => void;
}

const TEST_TIMEOUT_MS = 9000;
const CONFIRM_RESET_MS = 4000;
const TOUCH_HOLD_DRAG_MS = 260;
const TOUCH_HOLD_CANCEL_PX = 8;
const MOUSE_DRAG_THRESHOLD_PX = 5;

function formatHttpStatusShort(svc: LiveCatalogServiceView): string {
  const code = svc.statusCode ?? 200;
  return `OK · HTTP ${code}`;
}

function formatMobileSuccessLine(svc: LiveCatalogServiceView): string {
  const code = svc.statusCode ?? 200;
  const ms = typeof svc.latencyMs === 'number' ? `${svc.latencyMs} ms` : '—';
  return `OK (HTTP ${code} · ${ms})`;
}

function normalizeTestErrorMessage(raw: string | undefined, statusCode?: number): string {
  const trimmed = (raw || '').trim();
  if (trimmed) {
    if (/^erro/i.test(trimmed)) return trimmed;
    return `Erro · ${trimmed}`;
  }
  if (statusCode === 504 || statusCode === 408) {
    return `Erro · Tempo esgotado (${statusCode})`;
  }
  if (statusCode) {
    return `Erro · HTTP ${statusCode}`;
  }
  return 'Erro de conexão';
}

export function MetadataPrioritiesPanel({
  settings,
  onUpdateSettings,
  catalogTestResults,
  onCatalogTestResult,
  onWarningBack,
  onOverlayOpenChange,
}: MetadataPrioritiesPanelProps) {
  const [testingServiceIds, setTestingServiceIds] = useState<Record<string, boolean>>({});
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [confirmRestoreDefaults, setConfirmRestoreDefaults] = useState(false);
  const [confirmDeleteAllRules, setConfirmDeleteAllRules] = useState(false);
  const [addRuleMenuOpen, setAddRuleMenuOpen] = useState(false);
  const [desktopPopoverStyle, setDesktopPopoverStyle] = useState<React.CSSProperties | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [newlyCreatedFieldId, setNewlyCreatedFieldId] = useState<MetadataFieldRuleId | null>(null);
  const [draggingTarget, setDraggingTarget] = useState<{
    rowKey: string;
    sourceId: MetadataSourceId;
  } | null>(null);

  const restoreBtnRef = useRef<HTMLButtonElement | null>(null);
  const deleteAllBtnRef = useRef<HTMLButtonElement | null>(null);
  const addRuleContainerRef = useRef<HTMLDivElement | null>(null);
  const rowListRefs = useRef<Record<string, HTMLOListElement | null>>({});
  const customRuleCardRefs = useRef<Partial<Record<MetadataFieldRuleId, HTMLDivElement | null>>>({});
  const activeControllersRef = useRef<Set<AbortController>>(new Set());
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const configRef = useRef<MetadataPriorityConfig>({
    metadataPriorities: settings.metadataPriorities,
    metadataDisabledCapabilities: settings.metadataDisabledCapabilities,
    metadataGlobalDisabledSources: settings.metadataGlobalDisabledSources,
    metadataFieldRules: settings.metadataFieldRules,
  });
  configRef.current = {
    metadataPriorities: settings.metadataPriorities,
    metadataDisabledCapabilities: settings.metadataDisabledCapabilities,
    metadataGlobalDisabledSources: settings.metadataGlobalDisabledSources,
    metadataFieldRules: settings.metadataFieldRules,
  };

  const vm = buildLivePriorityViewModel({
    enabledProviderNames: settings.episodeSources
      .filter((src) => src.enabled)
      .map((src) => src.name),
    serviceTestResults: catalogTestResults,
    priorityOverrides: settings.metadataPriorities,
    disabledCapabilities: settings.metadataDisabledCapabilities,
    globalDisabledSources: settings.metadataGlobalDisabledSources,
    fieldRules: settings.metadataFieldRules,
  });

  const closeAddRuleMenu = useCallback(() => {
    setAddRuleMenuOpen(false);
  }, []);

  // Notify parent modal about popover/bottom-sheet overlay state for Esc & Android Back hierarchy
  useEffect(() => {
    if (!onOverlayOpenChange) return;
    onOverlayOpenChange(addRuleMenuOpen, closeAddRuleMenu);
    return () => {
      onOverlayOpenChange(false, closeAddRuleMenu);
    };
  }, [addRuleMenuOpen, closeAddRuleMenu, onOverlayOpenChange]);

  // Abort pending tests and drag listeners on unmount
  useEffect(() => {
    const controllers = activeControllersRef.current;
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
      for (const ctrl of controllers) {
        ctrl.abort();
      }
      controllers.clear();
    };
  }, []);

  // Auto-disarm 2-step confirmation for "Restaurar padrão" (~4s or outside click)
  useEffect(() => {
    if (!confirmRestoreDefaults) return;
    const timer = window.setTimeout(() => setConfirmRestoreDefaults(false), CONFIRM_RESET_MS);
    const onOutsidePointer = (ev: PointerEvent) => {
      if (restoreBtnRef.current && !restoreBtnRef.current.contains(ev.target as Node)) {
        setConfirmRestoreDefaults(false);
      }
    };
    window.addEventListener('pointerdown', onOutsidePointer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onOutsidePointer);
    };
  }, [confirmRestoreDefaults]);

  // Auto-disarm 2-step confirmation for "Apagar todas" (~4s or outside click)
  useEffect(() => {
    if (!confirmDeleteAllRules) return;
    const timer = window.setTimeout(() => setConfirmDeleteAllRules(false), CONFIRM_RESET_MS);
    const onOutsidePointer = (ev: PointerEvent) => {
      if (deleteAllBtnRef.current && !deleteAllBtnRef.current.contains(ev.target as Node)) {
        setConfirmDeleteAllRules(false);
      }
    };
    window.addEventListener('pointerdown', onOutsidePointer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onOutsidePointer);
    };
  }, [confirmDeleteAllRules]);

  // Track Desktop vs Mobile viewport so only one menu surface (popover OR bottom sheet) mounts
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncViewport = () => setIsMobileViewport(window.innerWidth < 768);
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  // Position Desktop popover with fixed viewport coordinates so scroll containers never clip it
  useEffect(() => {
    if (!addRuleMenuOpen || isMobileViewport) {
      setDesktopPopoverStyle(null);
      return;
    }
    const updatePosition = () => {
      const anchor = addRuleContainerRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popoverWidth = Math.min(320, vw - 32);
      const rightOffset = Math.max(16, Math.min(vw - rect.right, vw - popoverWidth - 16));
      const spaceAbove = rect.top - 20;
      const spaceBelow = vh - rect.bottom - 20;
      if (spaceAbove >= 260 || spaceAbove >= spaceBelow) {
        setDesktopPopoverStyle({
          position: 'fixed',
          right: `${rightOffset}px`,
          bottom: `${Math.max(16, vh - rect.top + 8)}px`,
          width: `${popoverWidth}px`,
          maxHeight: `${Math.max(180, Math.min(460, spaceAbove - 8))}px`,
        });
      } else {
        setDesktopPopoverStyle({
          position: 'fixed',
          right: `${rightOffset}px`,
          top: `${Math.min(vh - 200, rect.bottom + 8)}px`,
          width: `${popoverWidth}px`,
          maxHeight: `${Math.max(180, Math.min(460, spaceBelow - 8))}px`,
        });
      }
    };
    updatePosition();
    const onOutsidePointer = (ev: PointerEvent) => {
      if (addRuleContainerRef.current && !addRuleContainerRef.current.contains(ev.target as Node)) {
        setAddRuleMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutsidePointer);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('pointerdown', onOutsidePointer);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [addRuleMenuOpen, isMobileViewport]);

  // Clear highlight animation on newly created custom rule
  useEffect(() => {
    if (!newlyCreatedFieldId) return;
    const timer = window.setTimeout(() => setNewlyCreatedFieldId(null), 2200);
    return () => window.clearTimeout(timer);
  }, [newlyCreatedFieldId]);

  const runSingleServiceTest = useCallback(
    async (serviceId: CatalogServiceId) => {
      setTestingServiceIds((prev) => ({ ...prev, [serviceId]: true }));
      const controller = new AbortController();
      activeControllersRef.current.add(controller);
      const startedAt = Date.now();
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TEST_TIMEOUT_MS);

      try {
        const res = await apiFetch('/api/catalog/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serviceId }),
          signal: controller.signal,
        });
        const elapsed = Math.max(1, Date.now() - startedAt);
        let data: SourceTestResult | null = null;
        try {
          data = (await res.json()) as SourceTestResult;
        } catch {
          data = null;
        }
        if (data && typeof data.ok === 'boolean') {
          onCatalogTestResult(serviceId, {
            ok: data.ok,
            statusCode: data.statusCode ?? (res.ok ? 200 : res.status),
            latencyMs: typeof data.latencyMs === 'number' && data.latencyMs > 0 ? data.latencyMs : elapsed,
            message: data.ok
              ? data.message || `OK · HTTP ${data.statusCode ?? 200}`
              : normalizeTestErrorMessage(data.message, data.statusCode ?? res.status),
          });
        } else {
          onCatalogTestResult(serviceId, {
            ok: res.ok,
            statusCode: res.status,
            latencyMs: elapsed,
            message: res.ok
              ? `OK · HTTP ${res.status}`
              : normalizeTestErrorMessage(undefined, res.status),
          });
        }
      } catch (err) {
        const elapsed = Math.max(1, Date.now() - startedAt);
        const isAbort =
          timedOut || (err instanceof DOMException && err.name === 'AbortError');
        if (!timedOut && controller.signal.aborted) {
          // Component unmounted mid-flight — do not mutate state
          return;
        }
        onCatalogTestResult(serviceId, {
          ok: false,
          statusCode: isAbort ? 504 : undefined,
          latencyMs: elapsed,
          message: isAbort
            ? 'Erro · Tempo esgotado (504)'
            : normalizeTestErrorMessage(
                err instanceof Error && err.message && !/failed to fetch|network/i.test(err.message)
                  ? err.message
                  : 'Erro de conexão'
              ),
        });
      } finally {
        window.clearTimeout(timeoutId);
        activeControllersRef.current.delete(controller);
        setTestingServiceIds((prev) => {
          const next = { ...prev };
          delete next[serviceId];
          return next;
        });
      }
    },
    [onCatalogTestResult]
  );

  const handleTestAllActive = useCallback(async () => {
    if (isTestingAll) return;
    const targets = vm.services.filter((s) => s.globallyEnabled && s.supportsTest);
    if (targets.length === 0) return;
    setIsTestingAll(true);
    try {
      await Promise.allSettled(targets.map((svc) => runSingleServiceTest(svc.id)));
    } finally {
      setIsTestingAll(false);
    }
  }, [isTestingAll, runSingleServiceTest, vm.services]);

  const handleToggleGlobalSource = (serviceId: CatalogServiceId) => {
    const nextGlobalDisabled = toggleGlobalMetadataSource(configRef.current, serviceId);
    configRef.current = {
      ...configRef.current,
      metadataGlobalDisabledSources: nextGlobalDisabled,
    };
    onUpdateSettings({ metadataGlobalDisabledSources: nextGlobalDisabled });
  };

  const handleToggleChainSource = (
    domainId: MetadataPriorityDomainId,
    sourceId: MetadataSourceId
  ) => {
    const nextDisabled = toggleSourceCapability(
      configRef.current.metadataDisabledCapabilities,
      sourceId,
      domainId,
      undefined,
      { metadataGlobalDisabledSources: configRef.current.metadataGlobalDisabledSources }
    );
    configRef.current = {
      ...configRef.current,
      metadataDisabledCapabilities: nextDisabled,
    };
    onUpdateSettings({ metadataDisabledCapabilities: nextDisabled });
  };

  const handleReorderChain = useCallback(
    (domainId: MetadataPriorityDomainId, fromIndex: number, toIndex: number) => {
      const nextOverrides = reorderPriorityChain(
        configRef.current.metadataPriorities ?? undefined,
        domainId,
        fromIndex,
        toIndex,
        configRef.current.metadataDisabledCapabilities
      );
      configRef.current = {
        ...configRef.current,
        metadataPriorities: nextOverrides,
      };
      onUpdateSettings({ metadataPriorities: nextOverrides });
    },
    [onUpdateSettings]
  );

  const handleToggleCustomRuleSource = (
    fieldId: MetadataFieldRuleId,
    sourceId: MetadataSourceId
  ) => {
    const nextFieldRules = toggleCustomFieldRuleSource(configRef.current, fieldId, sourceId);
    configRef.current = {
      ...configRef.current,
      metadataFieldRules: nextFieldRules,
    };
    onUpdateSettings({ metadataFieldRules: nextFieldRules });
  };

  const handleReorderCustomRule = useCallback(
    (fieldId: MetadataFieldRuleId, fromIndex: number, toIndex: number) => {
      const nextFieldRules = reorderCustomFieldRule(
        configRef.current,
        fieldId,
        fromIndex,
        toIndex
      );
      configRef.current = {
        ...configRef.current,
        metadataFieldRules: nextFieldRules,
      };
      onUpdateSettings({ metadataFieldRules: nextFieldRules });
    },
    [onUpdateSettings]
  );

  const handleCreateCustomRule = (fieldId: MetadataFieldRuleId) => {
    const nextFieldRules = createCustomFieldRule(configRef.current, fieldId);
    configRef.current = {
      ...configRef.current,
      metadataFieldRules: nextFieldRules,
    };
    onUpdateSettings({ metadataFieldRules: nextFieldRules });
    setAddRuleMenuOpen(false);
    setNewlyCreatedFieldId(fieldId);
    window.requestAnimationFrame(() => {
      const el = customRuleCardRefs.current[fieldId];
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  };

  const handleRemoveCustomRule = (fieldId: MetadataFieldRuleId) => {
    const nextFieldRules = removeCustomFieldRule(configRef.current.metadataFieldRules, fieldId);
    configRef.current = {
      ...configRef.current,
      metadataFieldRules: nextFieldRules,
    };
    onUpdateSettings({ metadataFieldRules: nextFieldRules });
  };

  const handleConfirmDeleteAllRules = () => {
    if (!confirmDeleteAllRules) {
      setConfirmDeleteAllRules(true);
      return;
    }
    setConfirmDeleteAllRules(false);
    const cleared = clearAllCustomFieldRules();
    configRef.current = {
      ...configRef.current,
      metadataFieldRules: cleared,
    };
    onUpdateSettings({ metadataFieldRules: cleared });
  };

  const handleConfirmRestoreDefaults = () => {
    if (!vm.hasCustomPriorities) return;
    if (!confirmRestoreDefaults) {
      setConfirmRestoreDefaults(true);
      return;
    }
    setConfirmRestoreDefaults(false);
    configRef.current = {
      metadataPriorities: {},
      metadataDisabledCapabilities: {},
      metadataGlobalDisabledSources: [],
      metadataFieldRules: {},
    };
    onUpdateSettings({
      metadataPriorities: {},
      metadataDisabledCapabilities: {},
      metadataGlobalDisabledSources: [],
      metadataFieldRules: {},
    });
  };

  /**
   * Drag handler attached to the entire priority pill (`[data-priority-pill]`).
   * - On touch / pen (Android / Mobile): requires holding still (~260ms) before drag activates so
   *   vertical scrolling never moves pills by accident. Moving > 8px or scrolling before the hold
   *   completes cancels the hold immediately and preserves native scrolling.
   * - On desktop mouse: starts dragging smoothly as soon as the pointer moves >= 5px.
   * - Clicking/tapping the inline remove (`×`) button is always excluded.
   */
  const startPillPointerDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    rowKey: string,
    sourceId: MetadataSourceId,
    isReorderable: boolean,
    onCommitReorder: (fromIdx: number, toIdx: number) => void
  ) => {
    if (!isReorderable) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const targetEl = event.target as HTMLElement | null;
    if (targetEl?.closest('[data-remove-from-line]')) return;

    cleanupDragRef.current?.();
    const pointerId = event.pointerId;
    const isTouchLike = event.pointerType === 'touch' || event.pointerType === 'pen';
    const startX = event.clientX;
    const startY = event.clientY;
    let dragArmed = !isTouchLike;
    let hasDragged = false;
    let holdTimer: number | null = null;
    // Ordem que a linha já tem depois das trocas feitas neste arrasto. O React pode ainda
    // não ter redesenhado a lista quando chega o próximo movimento; ler a posição da pílula
    // no DOM nessa hora repetia a troca e a desfazia (no Android isso acontecia sempre).
    let currentOrder: string[] | null = null;

    const updateDragPosition = (clientX: number, clientY: number) => {
      const listEl = rowListRefs.current[rowKey];
      if (!listEl) return;

      const stepEls = Array.from(listEl.querySelectorAll<HTMLElement>('[data-priority-pill]'));
      if (!currentOrder || currentOrder.length !== stepEls.length) {
        currentOrder = stepEls.map((el) => el.getAttribute('data-priority-source') || '');
      }
      const fromIdx = currentOrder.indexOf(sourceId);
      if (fromIdx < 0) return;

      let targetIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < stepEls.length; i += 1) {
        const rect = stepEls[i].getBoundingClientRect();
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          targetIdx = i;
          break;
        }
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dist = Math.hypot(clientX - cx, clientY - cy);
        if (dist < bestDist) {
          bestDist = dist;
          targetIdx = i;
        }
      }

      if (targetIdx >= 0 && targetIdx !== fromIdx) {
        const nextOrder = [...currentOrder];
        const [moved] = nextOrder.splice(fromIdx, 1);
        nextOrder.splice(targetIdx, 0, moved);
        currentOrder = nextOrder;
        onCommitReorder(fromIdx, targetIdx);
      }
    };

    const stopDrag = () => {
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', stopDrag);
      window.removeEventListener('touchcancel', stopDrag);
      window.removeEventListener('scroll', handleWindowScroll, true);
      cleanupDragRef.current = null;
      setDraggingTarget(null);
    };

    const handleWindowScroll = () => {
      if (!dragArmed) {
        stopDrag();
      }
    };

    const handlePointerEnd = (endEv: PointerEvent) => {
      if (endEv.pointerId !== pointerId) return;
      stopDrag();
    };

    const handlePointerMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      const dist = Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY);

      if (!dragArmed) {
        if (dist >= TOUCH_HOLD_CANCEL_PX) {
          stopDrag();
        }
        return;
      }

      if (!hasDragged) {
        if (dist < MOUSE_DRAG_THRESHOLD_PX) {
          return;
        }
        hasDragged = true;
        setDraggingTarget({ rowKey, sourceId });
      }

      if (moveEv.cancelable) {
        moveEv.preventDefault();
      }
      updateDragPosition(moveEv.clientX, moveEv.clientY);
    };

    // No toque só impede a rolagem da tela: quem move a pílula é o pointermove, que o
    // Android também dispara. Mover aqui de novo aplicava cada troca duas vezes.
    const handleTouchMove = (touchEv: TouchEvent) => {
      const touch = touchEv.touches[0];
      if (!touch) return;
      if (!dragArmed) {
        if (Math.hypot(touch.clientX - startX, touch.clientY - startY) >= TOUCH_HOLD_CANCEL_PX) {
          stopDrag();
        }
        return;
      }
      if (touchEv.cancelable) {
        touchEv.preventDefault();
      }
    };

    if (isTouchLike) {
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        dragArmed = true;
        hasDragged = true;
        setDraggingTarget({ rowKey, sourceId });
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(15);
          }
        } catch {
          // ignore vibration errors on unsupported environments
        }
      }, TOUCH_HOLD_DRAG_MS);
    }

    cleanupDragRef.current = stopDrag;
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    if (isTouchLike) {
      window.addEventListener('touchmove', handleTouchMove, { passive: false });
      window.addEventListener('touchend', stopDrag);
      window.addEventListener('touchcancel', stopDrag);
      window.addEventListener('scroll', handleWindowScroll, true);
    }
  };

  // ============================================================================
  // 1ST-ACCESS WARNING GATE (Identical texts on Desktop & Mobile)
  // ============================================================================
  if (!settings.metadataWarningAccepted) {
    return (
      <div
        data-settings-panel="metadata"
        data-metadata-warning="true"
        className="flex min-h-[min(520px,calc(100dvh-140px))] items-center justify-center py-4 md:py-8"
      >
        <div className="w-full max-w-[460px] rounded-2xl border border-white/10 bg-[#12151c] p-5 shadow-xl md:p-7">
          {/* Icon + Title (Centered on Mobile, Horizontal on Desktop — matches mockups) */}
          <div className="flex flex-col items-center text-center md:flex-row md:items-start md:gap-3.5 md:text-left">
            <span
              aria-hidden="true"
              className="mb-3 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#723a15] bg-[#2a1c14] text-[#fdba74] md:mb-0"
            >
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h4 className="font-['Outfit'] text-base font-bold text-white md:text-[17px]">
                Atenção: configurações avançadas
              </h4>
              <p className="mt-0.5 text-xs font-medium text-[#fb923c]">
                Confirme antes de alterar fontes e prioridades
              </p>
            </div>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-slate-300 md:text-[13px]">
            Alterar fontes, prioridades ou regras personalizadas muda de onde o Anisync busca
            títulos, sinopses, capas, notas e temporadas, podendo afetar o idioma ou o tempo de
            carregamento das informações.
          </p>

          <div className="mt-4 rounded-xl border border-white/8 bg-[#0b0e13] p-3.5 md:p-4">
            <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />
                <span>Continue apenas se souber o que está fazendo.</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />
                <span>Fontes essenciais e Provedores permanecem protegidos.</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />
                <span>Você pode desfazer tudo a qualquer momento em &ldquo;Restaurar padrão&rdquo;.</span>
              </li>
            </ul>
          </div>

          {/* Actions: Mobile stacked (Accept top, Voltar bottom), Desktop side-by-side (Voltar left, Accept right) */}
          <div className="mt-5 flex flex-col gap-2.5 md:flex-row-reverse md:justify-end md:gap-3">
            <button
              type="button"
              data-metadata-warning-accept="true"
              onClick={() => onUpdateSettings({ metadataWarningAccepted: true })}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#723a15] bg-[#2a1c14] px-5 py-2.5 text-xs font-semibold text-[#fdba74] transition-colors hover:border-[#f97316]/75 hover:bg-[#3a2518] hover:text-white md:w-auto"
            >
              Entendi, quero continuar
            </button>
            <button
              type="button"
              data-metadata-warning-back="true"
              onClick={onWarningBack}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/12 bg-[#161b24] px-5 py-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-white/25 hover:text-white md:w-auto"
            >
              Voltar
            </button>
          </div>

          <p className="mt-4 text-center text-[11px] text-slate-500 md:text-left">
            Este aviso aparece apenas no primeiro acesso a esta aba.
          </p>
        </div>
      </div>
    );
  }

  // Shared pill renderer for both Default Groups and Custom Field Rules
  const renderPriorityRow = (opts: {
    rowKey: string;
    rowLabel: string;
    isReorderable: boolean;
    steps: LivePriorityStepView[];
    lineDisabledSources: Array<{ sourceId: CatalogServiceId; label: string }>;
    onReorder: (fromIdx: number, toIdx: number) => void;
    onToggleLineSource: (sourceId: MetadataSourceId) => void;
  }) => {
    const {
      rowKey,
      rowLabel,
      isReorderable,
      steps,
      lineDisabledSources,
      onReorder,
      onToggleLineSource,
    } = opts;

    return (
      <ol
        ref={(el) => {
          rowListRefs.current[rowKey] = el;
        }}
        aria-label={`Ordem de prioridade para ${rowLabel}`}
        className="grid grid-cols-2 gap-1.5 md:flex md:flex-wrap md:items-center md:gap-y-1.5 md:gap-x-1"
      >
        {steps.map((step, idx) => {
          const isDragging =
            draggingTarget?.rowKey === rowKey && draggingTarget?.sourceId === step.sourceId;
          const statusDotClass =
            step.testStatus === 'ok'
              ? 'bg-emerald-400'
              : step.testStatus === 'slow'
                ? 'bg-amber-400'
                : step.testStatus === 'error'
                  ? 'bg-rose-400'
                  : '';

          return (
            <li
              key={`${rowKey}-${step.sourceId}`}
              className="flex min-w-0 items-center md:inline-flex md:gap-1"
            >
              {idx > 0 && (
                <ChevronRight
                  aria-hidden="true"
                  className="hidden h-3 w-3 shrink-0 text-slate-600 md:block"
                />
              )}
              <div
                data-priority-pill={`${rowKey}:${step.sourceId}`}
                data-priority-source={step.sourceId}
                data-priority-dragging={isDragging ? 'true' : undefined}
                onPointerDown={(ev) =>
                  startPillPointerDrag(ev, rowKey, step.sourceId, isReorderable, onReorder)
                }
                onContextMenu={(ev) => {
                  if (isReorderable) ev.preventDefault();
                }}
                title={
                  step.isGloballyDisabled
                    ? `${step.label} · Desativada globalmente em Fontes e Latência`
                    : `${step.rank}º (${step.roleLabel}): ${step.label}${
                        step.detail ? ` (${step.detail})` : ''
                      }`
                }
                className={`flex min-h-[36px] w-full min-w-0 select-none items-center justify-between gap-0.5 rounded-lg border px-1.5 py-1 text-[10.5px] font-medium transition-all sm:text-[11px] md:min-h-[32px] md:w-auto md:justify-start md:gap-1.5 md:px-2.5 md:text-[11px] ${
                  isReorderable
                    ? isDragging
                      ? 'touch-none cursor-grabbing'
                      : 'touch-pan-y cursor-grab active:cursor-grabbing'
                    : ''
                } ${
                  isDragging
                    ? 'z-10 scale-[1.02] border-[#f97316] bg-[#3a2518] text-white shadow-lg shadow-[#f97316]/20 ring-1 ring-[#f97316]/60'
                    : step.isGloballyDisabled
                      ? 'border-dashed border-white/10 bg-[#0c0e13]/70 text-slate-500 opacity-50'
                      : step.isPrimaryActive
                        ? 'border-[#723a15] bg-[#2a1c14] text-[#fdba74]'
                        : 'border-white/10 bg-[#151921] text-slate-200 hover:border-white/20'
                }`}
              >
                <div className="flex min-w-0 items-center gap-0.5 md:gap-1.5">
                  {isReorderable && (
                    <button
                      type="button"
                      data-drag-handle={`${rowKey}:${step.sourceId}`}
                      aria-label={`Reordenar ${step.label} em ${rowLabel}. Use setas esquerda e direita ou segure e arraste.`}
                      onKeyDown={(ev) => {
                        if (ev.key === 'ArrowLeft' && idx > 0) {
                          ev.preventDefault();
                          onReorder(idx, idx - 1);
                        } else if (ev.key === 'ArrowRight' && idx < steps.length - 1) {
                          ev.preventDefault();
                          onReorder(idx, idx + 1);
                        }
                      }}
                      className="-ml-0.5 inline-flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded text-current opacity-55 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[#f97316] active:cursor-grabbing md:w-5"
                    >
                      <GripVertical aria-hidden="true" className="h-3 w-3" />
                    </button>
                  )}

                  {step.rank !== null && (
                    <span className="shrink-0 font-mono text-[9.5px] tabular-nums opacity-75 md:text-[10px]">
                      {step.rank}º
                    </span>
                  )}

                  <span className="truncate">{step.label}</span>
                </div>

                <div className="flex shrink-0 items-center gap-0.5 md:gap-1">
                  {statusDotClass && (
                    <span
                      aria-label={
                        step.testStatus === 'ok'
                          ? 'Fonte respondeu normalmente'
                          : step.testStatus === 'slow'
                            ? 'Fonte respondeu com lentidão'
                            : 'Falha no último teste'
                      }
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass}`}
                    />
                  )}

                  {step.canRemoveFromLine && (
                    <button
                      type="button"
                      data-remove-from-line={`${rowKey}:${step.sourceId}`}
                      aria-label={`Ignorar ${step.label} apenas em ${rowLabel}`}
                      title={`Ignorar ${step.label} só nesta linha`}
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={() => onToggleLineSource(step.sourceId)}
                      className="-mr-0.5 inline-flex h-5 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-current opacity-55 transition-colors hover:bg-white/10 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[#f97316] md:w-5"
                    >
                      <X aria-hidden="true" className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}

        {lineDisabledSources.map((src, idx) => (
          <li
            key={`${rowKey}-disabled-${src.sourceId}`}
            className="flex min-w-0 items-center gap-1.5 md:inline-flex md:ml-1"
          >
            <button
              type="button"
              data-reenable-in-line={`${rowKey}:${src.sourceId}`}
              onClick={() => onToggleLineSource(src.sourceId)}
              aria-label={`Reativar ${src.label} em ${rowLabel}`}
              className="inline-flex min-h-[36px] w-full items-center justify-center gap-1 rounded-lg border border-dashed border-white/12 bg-transparent px-2.5 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:border-white/30 hover:text-slate-200 md:min-h-[32px] md:w-auto"
            >
              <Plus aria-hidden="true" className="h-3 w-3 shrink-0" />
              <span className="truncate">{src.label}</span>
            </button>
            {idx === lineDisabledSources.length - 1 && (
              <span className="hidden text-[11px] text-slate-500 md:inline">
                (desativado só aqui)
              </span>
            )}
          </li>
        ))}
      </ol>
    );
  };

  const renderAddRuleMenuItems = (isMobileSheet: boolean) => (
    <>
      {vm.availableCustomFields.length === 0 ? (
        <p className="px-2 py-3 text-xs text-slate-400">
          Todos os campos suportados já possuem regra própria.
        </p>
      ) : (
        <div className="space-y-1.5">
          {vm.availableCustomFields.map((opt) => (
            <button
              key={opt.fieldId}
              type="button"
              data-create-custom-rule={opt.fieldId}
              onClick={() => handleCreateCustomRule(opt.fieldId)}
              className={`group flex w-full items-center justify-between gap-3 rounded-xl border border-transparent px-2.5 text-left transition-colors hover:border-[#723a15] hover:bg-[#2a1c14] focus-visible:border-[#723a15] focus-visible:bg-[#2a1c14] focus-visible:outline-none ${
                isMobileSheet ? 'min-h-[54px] py-2.5 bg-white/[0.02] border-white/6' : 'min-h-[46px] py-2'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={`flex shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-400 transition-colors group-hover:border-[#723a15] group-hover:text-[#fdba74] ${
                    isMobileSheet ? 'h-8 w-8' : 'h-6 w-6'
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <span className="block truncate text-xs font-semibold text-slate-100 group-hover:text-[#fdba74]">
                    {opt.label}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-500 group-hover:text-slate-300">
                    {opt.supportedSourceLabels.join(' · ')}
                  </span>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-[#fdba74] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <span>Criar</span>
                <ChevronRight className="h-3 w-3" />
              </span>
            </button>
          ))}
        </div>
      )}

      {vm.configuredCustomFields.length > 0 && (
        <div className="mt-3 border-t border-white/8 pt-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Já com regra própria:
          </p>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            {vm.configuredCustomFields.map((opt) => (
              <span
                key={opt.fieldId}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400"
              >
                <Check aria-hidden="true" className="h-3 w-3 text-emerald-400" />
                <span>{opt.label}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </>
  );

  const renderDefaultChainCard = (chain: LivePriorityChainView) => (
    <div
      key={chain.id}
      data-priority-chain={chain.id}
      className="space-y-2 rounded-xl border border-white/8 bg-[#0c0e13]/85 px-3 py-2.5 md:px-3.5 md:py-3"
    >
      <div className="flex flex-col gap-0.5 md:flex-row md:flex-wrap md:items-baseline md:gap-x-2">
        <div className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-xs font-semibold text-slate-100">{chain.label}</span>
          {chain.isCustomized && (
            <span
              data-priority-customized={chain.id}
              className="text-[11px] font-medium text-[#fb923c]"
            >
              · Personalizado
            </span>
          )}
        </div>
        <span className="text-[11px] leading-snug text-slate-500">{chain.fieldsSummary}</span>
        {chain.inheritanceNote && (
          <span
            data-inheritance-note={chain.id}
            className="text-[11px] font-medium text-sky-400/90"
          >
            <span className="md:hidden">› </span>
            <span className="hidden md:inline">· </span>
            {chain.inheritanceNote}
          </span>
        )}
      </div>

      {renderPriorityRow({
        rowKey: `chain:${chain.id}`,
        rowLabel: chain.label,
        isReorderable: chain.isReorderable,
        steps: chain.steps,
        lineDisabledSources: chain.lineDisabledSources,
        onReorder: (fromIdx, toIdx) => handleReorderChain(chain.id, fromIdx, toIdx),
        onToggleLineSource: (sourceId) => handleToggleChainSource(chain.id, sourceId),
      })}
    </div>
  );

  const renderCustomRuleCard = (rule: LiveCustomFieldRuleView) => {
    const isFresh = newlyCreatedFieldId === rule.fieldId;
    return (
      <div
        key={rule.fieldId}
        ref={(el) => {
          customRuleCardRefs.current[rule.fieldId] = el;
        }}
        data-custom-rule-card={rule.fieldId}
        className={`space-y-2 rounded-xl border border-sky-400/20 border-l-2 border-l-sky-400/70 bg-[#0d1118] px-3 py-2.5 transition-all md:px-3.5 md:py-3 ${
          isFresh ? 'ring-1 ring-sky-400/60 bg-sky-500/[0.06]' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="text-xs font-semibold text-slate-100">{rule.label}</span>
              <span className="hidden text-[11px] text-sky-400/85 md:inline">
                · Regra personalizada
              </span>
              <span className="hidden text-[11px] text-slate-500 md:inline">
                · Sobrescreve {rule.parentLabel}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 md:hidden">
              Regra própria · Sobrescreve Info. gerais
            </p>
          </div>

          <button
            type="button"
            data-remove-custom-rule={rule.fieldId}
            onClick={() => handleRemoveCustomRule(rule.fieldId)}
            aria-label={`Remover regra personalizada de ${rule.label}`}
            className="inline-flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#151921] px-2 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/45 hover:text-rose-200 md:min-h-[30px] md:px-2.5 md:text-[11px]"
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Remover</span>
          </button>
        </div>

        {renderPriorityRow({
          rowKey: `field:${rule.fieldId}`,
          rowLabel: rule.label,
          isReorderable: rule.isReorderable,
          steps: rule.steps,
          lineDisabledSources: rule.lineDisabledSources,
          onReorder: (fromIdx, toIdx) => handleReorderCustomRule(rule.fieldId, fromIdx, toIdx),
          onToggleLineSource: (sourceId) => handleToggleCustomRuleSource(rule.fieldId, sourceId),
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4" data-settings-panel="metadata">
      {/* ===================================================================== */}
      {/* BLOCK 1 — FONTES E LATÊNCIA                                           */}
      {/* ===================================================================== */}
      <section
        aria-labelledby="metadata-sources-heading"
        data-metadata-block="sources"
        className="overflow-hidden rounded-xl border border-white/10 bg-[#12151c] md:bg-[#0d0f12]/80"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/8 px-3.5 py-3 md:items-center md:px-4 md:py-3.5">
          <div className="min-w-0">
            <h4 id="metadata-sources-heading" className="text-sm font-semibold text-white">
              Fontes e Latência
            </h4>
            <p className="mt-0.5 hidden text-xs text-slate-400 md:block">
              Ative ou desative fontes externas globalmente e compare o tempo de resposta em tempo real.
            </p>
          </div>
          <button
            type="button"
            data-test-all-sources="true"
            disabled={isTestingAll || vm.activeServicesCount === 0}
            onClick={() => void handleTestAllActive()}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[#723a15] bg-[#2a1c14] px-3 py-1.5 text-xs font-semibold text-[#fdba74] transition-colors hover:border-[#f97316]/75 hover:bg-[#3a2518] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isTestingAll ? (
              <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            <span>{isTestingAll ? 'Testando...' : 'Testar todas'}</span>
          </button>
        </div>

        <div className="divide-y divide-white/8">
          {vm.services.map((svc) => {
            const isTesting = Boolean(testingServiceIds[svc.id]);
            const isLocked = svc.globalLockReasons.length > 0;
            const hasTested = svc.testStatus !== undefined;
            const dotColor =
              svc.testStatus === 'ok'
                ? 'bg-emerald-400'
                : svc.testStatus === 'slow'
                  ? 'bg-amber-400'
                  : svc.testStatus === 'error'
                    ? 'bg-rose-400'
                    : '';

            return (
              <div
                key={svc.id}
                data-catalog-service-row={svc.id}
                className="flex items-center justify-between gap-2.5 px-3.5 py-3 md:grid md:grid-cols-[minmax(112px,0.9fr)_60px_minmax(96px,0.85fr)_minmax(185px,1.65fr)_auto] md:items-center md:gap-3 md:px-4"
              >
                {/* Col 1: Name + Mobile status/lock info */}
                <div className="min-w-0 flex-1 md:flex-none">
                  <div className="flex items-center gap-2">
                    {hasTested && !isTesting && (
                      <span
                        data-source-status-dot={svc.id}
                        aria-hidden="true"
                        className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`}
                      />
                    )}
                    <span
                      className={`shrink-0 text-xs font-semibold md:text-[13px] ${
                        svc.globallyEnabled ? 'text-slate-100' : 'text-slate-500'
                      }`}
                    >
                      {svc.name}
                    </span>
                  </div>

                  {isLocked && svc.globalLockLabelCompact && (
                    <p
                      data-source-lock-mobile={svc.id}
                      className="mt-0.5 flex items-center gap-1 text-[10.5px] font-medium text-slate-400 md:hidden"
                    >
                      <Lock aria-hidden="true" className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{svc.globalLockLabelCompact}</span>
                    </p>
                  )}

                  {/* Mobile feedback line (shown ONLY while testing or after tested) */}
                  {isTesting && (
                    <p
                      data-source-testing={svc.id}
                      className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-400 md:hidden"
                    >
                      <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin text-[#f97316]" />
                      <span>Testando...</span>
                    </p>
                  )}
                  {!isTesting && hasTested && (
                    <p
                      data-source-result-mobile={svc.id}
                      className={`mt-0.5 text-[11px] tabular-nums md:hidden ${
                        svc.testStatus === 'error'
                          ? 'text-rose-300'
                          : svc.testStatus === 'slow'
                            ? 'text-amber-300'
                            : 'text-emerald-300/90'
                      }`}
                    >
                      {svc.testStatus === 'error' ? (
                        svc.errorMessage || 'Erro de conexão'
                      ) : (
                        <>
                          <span>{formatMobileSuccessLine(svc)}</span>
                          {svc.isFastest && (
                            <span className="font-semibold text-emerald-300"> · Mais rápido</span>
                          )}
                        </>
                      )}
                    </p>
                  )}
                </div>

                {/* Col 2 (Desktop): Latency ms */}
                <div className="hidden font-mono text-xs tabular-nums md:block">
                  {isTesting ? (
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin text-[#f97316]" />
                      <span>...</span>
                    </span>
                  ) : hasTested ? (
                    svc.testStatus === 'error' ? (
                      <span className="text-slate-500">—</span>
                    ) : (
                      <span
                        className={
                          svc.testStatus === 'slow' ? 'text-amber-300' : 'text-emerald-300'
                        }
                      >
                        {typeof svc.latencyMs === 'number' ? `${svc.latencyMs} ms` : '—'}
                      </span>
                    )
                  ) : null}
                </div>

                {/* Col 3 (Desktop): Status / Error message */}
                <div className="hidden min-w-0 text-xs md:block">
                  {isTesting ? (
                    <span className="text-slate-400">Testando...</span>
                  ) : hasTested ? (
                    svc.testStatus === 'error' ? (
                      <span
                        data-source-result-desktop={svc.id}
                        className="block truncate font-medium text-rose-300"
                        title={svc.errorMessage}
                      >
                        {svc.errorMessage || 'Erro de conexão'}
                      </span>
                    ) : (
                      <span
                        data-source-result-desktop={svc.id}
                        className="text-slate-400 tabular-nums"
                      >
                        {formatHttpStatusShort(svc)}
                      </span>
                    )
                  ) : null}
                </div>

                {/* Col 4 (Desktop): Fastest badge or Lock badge */}
                <div className="hidden min-w-0 items-center gap-2 text-xs md:flex">
                  {!isTesting && svc.isFastest && (
                    <span
                      data-source-fastest={svc.id}
                      className="font-medium text-emerald-300"
                    >
                      Mais rápido
                    </span>
                  )}
                  {isLocked && svc.globalLockLabel && (
                    <span
                      data-source-lock-desktop={svc.id}
                      className="inline-flex min-w-0 items-center gap-1 truncate text-slate-400"
                      title={svc.globalLockLabel}
                    >
                      <Lock aria-hidden="true" className="h-3 w-3 shrink-0" />
                      <span className="truncate">{svc.globalLockLabel}</span>
                    </span>
                  )}
                </div>

                {/* Col 5: Individual Test button + Global Toggle */}
                <div className="flex shrink-0 items-center gap-2">
                  {svc.supportsTest && (
                    <button
                      type="button"
                      data-test-catalog-service={svc.id}
                      disabled={isTesting}
                      onClick={() => void runSingleServiceTest(svc.id)}
                      aria-label={`Testar ${svc.name}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/12 bg-[#161a23] text-slate-200 transition-colors hover:border-[#f97316]/50 hover:text-white disabled:opacity-50 md:h-8 md:w-auto md:px-3 md:text-xs md:font-medium"
                    >
                      {isTesting ? (
                        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
                      ) : (
                        <>
                          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 md:hidden" />
                          <span className="hidden md:inline">Testar</span>
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    role="switch"
                    aria-checked={svc.globallyEnabled}
                    aria-label={
                      isLocked && svc.globalLockLabel
                        ? `${svc.name} (${svc.globalLockLabel})`
                        : `Ativar ou desativar ${svc.name} globalmente`
                    }
                    data-global-source-toggle={svc.id}
                    data-locked={isLocked ? 'true' : undefined}
                    disabled={isLocked}
                    title={isLocked ? svc.globalLockLabel : undefined}
                    onClick={() => handleToggleGlobalSource(svc.id)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f97316] ${
                      isLocked
                        ? 'cursor-not-allowed border-[#723a15] bg-[#5c3014]/75 opacity-80'
                        : svc.globallyEnabled
                          ? 'border-[#f97316] bg-[#f97316]'
                          : 'border-white/15 bg-[#0d0f12]'
                    }`}
                  >
                    {isLocked && (
                      <Lock
                        aria-hidden="true"
                        className="absolute left-1.5 h-2.5 w-2.5 text-[#fdba74]/85"
                      />
                    )}
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                        svc.globallyEnabled
                          ? 'translate-x-[22px] bg-[#181310]'
                          : 'translate-x-1 bg-slate-400'
                      }`}
                    />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ===================================================================== */}
      {/* BLOCK 2 — ORDEM DE PRIORIDADE E ALTERNATIVAS                          */}
      {/* ===================================================================== */}
      <section
        aria-labelledby="metadata-priority-heading"
        data-metadata-block="priorities"
        data-testid="live-priority-matrix"
        className="space-y-3 rounded-xl border border-white/10 bg-[#12151c] p-3.5 md:bg-[#0d0f12]/80 md:p-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0">
            <h4 id="metadata-priority-heading" className="text-sm font-semibold text-white">
              <span className="md:hidden">Ordem de Prioridade</span>
              <span className="hidden md:inline">Ordem de Prioridade e Alternativas</span>
            </h4>
            <p className="mt-0.5 text-[11px] text-slate-400 md:hidden">
              Segure e arraste para ordenar · reservas usadas se a 1ª falhar
            </p>
            <p className="mt-0.5 hidden text-xs text-slate-400 md:block">
              Define a fonte principal e as reservas caso falhe · arraste para ordenar · × ignora só naquela linha.
            </p>
          </div>

          <button
            ref={restoreBtnRef}
            type="button"
            data-testid="reset-priority-order"
            disabled={!vm.hasCustomPriorities}
            onClick={handleConfirmRestoreDefaults}
            className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 md:px-3 ${
              confirmRestoreDefaults
                ? 'border-[#f97316]/75 bg-[#2a1c14] text-[#fdba74]'
                : 'border-white/12 bg-[#161a23] text-slate-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <RotateCcw aria-hidden="true" className="h-3 w-3" />
            <span>{confirmRestoreDefaults ? 'Confirmar?' : 'Restaurar padrão'}</span>
          </button>
        </div>

        {/* A) 5 Default Groups */}
        <div className="space-y-2">{vm.chains.map(renderDefaultChainCard)}</div>

        {/* B) REGRAS PERSONALIZADAS Subsection */}
        <div className="space-y-2.5 border-t border-white/8 pt-3.5">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span
                data-custom-rules-heading="true"
                className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-sky-400/90"
              >
                {vm.customRulesCount > 0
                  ? `REGRAS PERSONALIZADAS (${vm.customRulesCount})`
                  : 'REGRAS PERSONALIZADAS'}
              </span>
              <span className="hidden truncate text-[11px] text-slate-500 md:inline">
                Sobrescrevem os grupos padrão para campos específicos
              </span>
            </div>

            {/* Grouped compact buttons: ALWAYS [+ Nova regra] FIRST, [Apagar todas] SECOND */}
            <div ref={addRuleContainerRef} className="relative flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-add-custom-rule-btn="true"
                aria-expanded={addRuleMenuOpen}
                aria-haspopup="dialog"
                disabled={vm.availableCustomFields.length === 0}
                title={
                  vm.availableCustomFields.length === 0
                    ? 'Todos os campos já possuem regra'
                    : 'Adicionar regra personalizada por campo'
                }
                onClick={() => setAddRuleMenuOpen((prev) => !prev)}
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#723a15] bg-[#2a1c14] px-3 py-1 text-xs font-semibold text-[#fdba74] transition-colors hover:border-[#f97316]/75 hover:bg-[#3a2518] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>Nova regra</span>
              </button>

              {vm.customRulesCount > 0 && (
                <button
                  ref={deleteAllBtnRef}
                  type="button"
                  data-delete-all-rules-btn="true"
                  onClick={handleConfirmDeleteAllRules}
                  className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                    confirmDeleteAllRules
                      ? 'border-rose-500/75 bg-rose-500/25 text-rose-100'
                      : 'border-rose-500/30 bg-rose-500/[0.08] text-rose-300/90 hover:border-rose-400/55 hover:text-rose-200'
                  }`}
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  <span>{confirmDeleteAllRules ? 'Confirmar?' : 'Apagar todas'}</span>
                </button>
              )}

              {/* Desktop Upward Floating Popover (viewport-fixed so scroll containers never clip it) */}
              {addRuleMenuOpen && !isMobileViewport && (
                <div
                  role="dialog"
                  aria-label="Adicionar regra por campo"
                  data-add-rule-popover="true"
                  style={desktopPopoverStyle ?? undefined}
                  className="z-[60] w-[320px] overflow-y-auto rounded-xl border border-white/12 bg-[#141820] p-3.5 shadow-2xl shadow-black/80"
                >
                  <div className="mb-2.5">
                    <p className="text-xs font-semibold text-white">Adicionar regra por campo</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Campos suportados dinamicamente pelas fontes ativas
                    </p>
                  </div>
                  {renderAddRuleMenuItems(false)}
                </div>
              )}
            </div>
          </div>

          {vm.customRules.length > 0 && (
            <div className="space-y-2">{vm.customRules.map(renderCustomRuleCard)}</div>
          )}
        </div>
      </section>

      {/* Mobile Bottom Sheet for "+ Nova regra" */}
      {addRuleMenuOpen && isMobileViewport && (
        <div
          data-add-rule-sheet="true"
          className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-[2px]"
          onClick={closeAddRuleMenu}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Adicionar regra por campo"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[82dvh] overflow-y-auto rounded-t-2xl border-t border-white/12 bg-[#141820] px-4 pt-4 pb-6 shadow-2xl"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h5 className="font-['Outfit'] text-base font-bold text-white">
                  Adicionar regra por campo
                </h5>
                <p className="mt-0.5 text-xs text-slate-400">
                  Campos suportados pelas fontes ativas
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar menu de nova regra"
                onClick={closeAddRuleMenu}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1b202b] text-slate-300 transition-colors hover:text-white"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            {renderAddRuleMenuItems(true)}
          </div>
        </div>
      )}
    </div>
  );
}
