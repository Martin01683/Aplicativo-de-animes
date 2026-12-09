import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MetadataPrioritiesPanel } from './MetadataPrioritiesPanel';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../lib/settings';
import type { LivePriorityServiceTestStatus } from '../lib/catalog/metadataPriorities';

const apiFetchMock = vi.fn();

vi.mock('../lib/apiClient', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

afterEach(() => {
  cleanup();
  apiFetchMock.mockReset();
});

function Harness({
  initialSettings = DEFAULT_APP_SETTINGS,
  onWarningBack = vi.fn(),
}: {
  initialSettings?: Partial<AppSettings>;
  onWarningBack?: () => void;
}) {
  const [settings, setSettings] = useState<AppSettings>({
    ...DEFAULT_APP_SETTINGS,
    ...initialSettings,
  });
  const [results, setResults] = useState<Record<string, LivePriorityServiceTestStatus>>({});

  return (
    <MetadataPrioritiesPanel
      settings={settings}
      onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
      catalogTestResults={results}
      onCatalogTestResult={(serviceId, res) =>
        setResults((prev) => ({ ...prev, [serviceId]: res }))
      }
      onWarningBack={onWarningBack}
    />
  );
}

describe('MetadataPrioritiesPanel', () => {
  it('blocks controls behind 1st-access warning until user confirms, and does not save when clicking Voltar', async () => {
    const user = userEvent.setup();
    const onWarningBack = vi.fn();
    render(<Harness initialSettings={{ metadataWarningAccepted: false }} onWarningBack={onWarningBack} />);

    // Warning card is visible with exact required texts; main blocks are hidden
    expect(screen.getByText('Atenção: configurações avançadas')).toBeInTheDocument();
    expect(screen.getByText('Continue apenas se souber o que está fazendo.')).toBeInTheDocument();
    expect(
      screen.getByText('Fontes essenciais e Provedores permanecem protegidos.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Fontes e Latência')).not.toBeInTheDocument();

    // Clicking "Voltar" triggers callback without revealing panel
    await user.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(onWarningBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Fontes e Latência')).not.toBeInTheDocument();

    // Clicking "Entendi, quero continuar" unlocks both main blocks immediately
    await user.click(screen.getByRole('button', { name: 'Entendi, quero continuar' }));
    expect(screen.queryByText('Atenção: configurações avançadas')).not.toBeInTheDocument();
    expect(screen.getByText('Fontes e Latência')).toBeInTheDocument();
    expect(screen.getByText('Ordem de Prioridade e Alternativas')).toBeInTheDocument();
  });

  it('starts clean before testing, runs Testar todas in parallel with progressive latency + Mais rápido + PT-BR error', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockImplementation(async (_url: string, init?: { body?: string }) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { serviceId?: string };
      if (parsed.serviceId === 'thetvdb') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            sourceId: 'thetvdb',
            sourceName: 'TheTVDB',
            statusCode: 200,
            latencyMs: 57,
            message: 'OK · HTTP 200',
          }),
        };
      }
      if (parsed.serviceId === 'myanimelist') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: false,
            sourceId: 'myanimelist',
            sourceName: 'MyAnimeList',
            statusCode: 504,
            latencyMs: 9000,
            message: 'Erro · Tempo esgotado (504)',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          sourceId: parsed.serviceId,
          sourceName: parsed.serviceId,
          statusCode: 200,
          latencyMs: 112,
          message: 'OK · HTTP 200',
        }),
      };
    });

    const { container } = render(<Harness initialSettings={{ metadataWarningAccepted: true }} />);

    // Pre-test state is completely clean (zero status dots, zero "Ainda não testado" text, zero "fallback")
    expect(container.querySelector('[data-source-status-dot]')).toBeNull();
    expect(screen.queryByText(/Ainda não testado/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/fallback/i)).not.toBeInTheDocument();

    // Click "Testar todas"
    await user.click(screen.getByRole('button', { name: /Testar todas/i }));

    await waitFor(() => {
      expect(apiFetchMock).toHaveBeenCalledTimes(4);
      expect(container.querySelector('[data-source-fastest="thetvdb"]')).not.toBeNull();
    });

    expect(screen.getAllByText(/57 ms/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Erro · Tempo esgotado (504)').length).toBeGreaterThanOrEqual(1);
  });

  it('dynamically locks AniList (Catálogo e Tags) and LiveChart.me (when sole Calendário source) without hardcoding', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness initialSettings={{ metadataWarningAccepted: true }} />);

    // AniList global toggle starts locked for Catálogo e Tags; LiveChart starts unlocked (AniList also supports weeklyCalendar)
    const anilistToggle = container.querySelector('[data-global-source-toggle="anilist"]') as HTMLButtonElement;
    const livechartToggle = container.querySelector('[data-global-source-toggle="livechart"]') as HTMLButtonElement;
    expect(anilistToggle).toBeDisabled();
    expect(screen.getByText('Obrigatória · Catálogo e Tags')).toBeInTheDocument();
    expect(livechartToggle).not.toBeDisabled();

    // AniList has NO × in Tags e Spoilers, but DOES have × in Notas and Calendário e Estreias
    expect(container.querySelector('[data-remove-from-line="chain:tags:anilist"]')).toBeNull();
    expect(container.querySelector('[data-remove-from-line="chain:ratings:anilist"]')).not.toBeNull();
    const removeAniListFromCal = container.querySelector(
      '[data-remove-from-line="chain:calendar:anilist"]'
    ) as HTMLButtonElement;
    expect(removeAniListFromCal).not.toBeNull();

    // Removing AniList from Calendário immediately locks LiveChart.me dynamically!
    await user.click(removeAniListFromCal);
    expect(livechartToggle).toBeDisabled();
    expect(screen.getAllByText('Única fonte do Calendário').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('[data-remove-from-line="chain:calendar:livechart"]')).toBeNull();

    // Re-enabling AniList in Calendário via inline "+ AniList" unlocks LiveChart.me automatically!
    const reenableBtn = container.querySelector(
      '[data-reenable-in-line="chain:calendar:anilist"]'
    ) as HTMLButtonElement;
    expect(reenableBtn).not.toBeNull();
    await user.click(reenableBtn);
    expect(livechartToggle).not.toBeDisabled();
    expect(screen.queryByText('Única fonte do Calendário')).not.toBeInTheDocument();
  });

  it('creates custom rules dynamically, protects Provedores without ×, supports keyboard reordering, and requires 2-step Apagar todas without touching default groups', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness initialSettings={{ metadataWarningAccepted: true }} />);

    // Initially 0 custom rules -> "Apagar todas" is hidden and "Restaurar padrão" is disabled
    expect(container.querySelector('[data-delete-all-rules-btn]')).toBeNull();
    expect(screen.getByTestId('reset-priority-order')).toBeDisabled();

    // Provedores NEVER has a remove × button, and idle pills/handles preserve native vertical scroll (touch-pan-y, no touch-none)
    expect(container.querySelector('[data-remove-from-line="chain:generalInfo:providers"]')).toBeNull();
    const providersPill = container.querySelector('[data-priority-pill="chain:generalInfo:providers"]')!;
    const providersHandle = container.querySelector('[data-drag-handle="chain:generalInfo:providers"]')!;
    expect(providersPill.className).toContain('touch-pan-y');
    expect(providersPill.className).not.toContain('touch-none');
    expect(providersHandle.className).not.toContain('touch-none');

    // Keyboard reorder on default group (move AniList from slot 1 to slot 0 in generalInfo)
    const anilistHandle = container.querySelector(
      '[data-drag-handle="chain:generalInfo:anilist"]'
    ) as HTMLButtonElement;
    anilistHandle.focus();
    fireEvent.keyDown(anilistHandle, { key: 'ArrowLeft' });
    const generalPillsAfterKey = Array.from(
      container.querySelectorAll('[data-priority-chain="generalInfo"] [data-priority-pill]')
    ).map((el) => el.getAttribute('data-priority-source'));
    expect(generalPillsAfterKey).toEqual(['anilist', 'thetvdb', 'myanimelist', 'providers']);

    // Open "+ Nova regra" Desktop popover and create "Sinopse" rule (should inherit AniList 1st + Provedores)
    await user.click(screen.getByRole('button', { name: /Nova regra/i }));
    expect(container.querySelector('[data-add-rule-popover="true"]')).not.toBeNull();
    const createSynopsisBtn = container.querySelector(
      '[data-create-custom-rule="synopsis"]'
    ) as HTMLButtonElement;
    await user.click(createSynopsisBtn);

    // Popover closes, custom rule card appears with Provedores (no ×), and parent shows inheritance note
    expect(container.querySelector('[data-add-rule-popover="true"]')).toBeNull();
    const synopsisCard = container.querySelector('[data-custom-rule-card="synopsis"]') as HTMLElement;
    expect(synopsisCard).not.toBeNull();
    expect(
      within(synopsisCard).queryByLabelText(/Ignorar Provedores/i)
    ).toBeNull();
    const synopsisPills = Array.from(
      synopsisCard.querySelectorAll('[data-priority-pill]')
    ).map((el) => el.getAttribute('data-priority-source'));
    expect(synopsisPills).toEqual(['anilist', 'thetvdb', 'myanimelist', 'providers']);
    expect(container.querySelector('[data-inheritance-note="generalInfo"]')?.textContent).toContain(
      'Sinopse usa regra própria'
    );

    // "Apagar todas" is now visible AFTER "+ Nova regra" and uses 2-step inline confirmation
    const deleteAllBtn = container.querySelector('[data-delete-all-rules-btn="true"]') as HTMLButtonElement;
    expect(deleteAllBtn).not.toBeNull();
    await user.click(deleteAllBtn);
    expect(deleteAllBtn.textContent).toContain('Confirmar?');
    // Still exists until 2nd click
    expect(container.querySelector('[data-custom-rule-card="synopsis"]')).not.toBeNull();

    await user.click(deleteAllBtn);
    expect(container.querySelector('[data-custom-rule-card="synopsis"]')).toBeNull();
    // Default group custom order (AniList 1st) was NOT reset by "Apagar todas"!
    const generalPillsAfterClear = Array.from(
      container.querySelectorAll('[data-priority-chain="generalInfo"] [data-priority-pill]')
    ).map((el) => el.getAttribute('data-priority-source'));
    expect(generalPillsAfterClear).toEqual(['anilist', 'thetvdb', 'myanimelist', 'providers']);

    // Now use 2-step "Restaurar padrão" -> restores default group order to TheTVDB 1st while keeping warning accepted
    const restoreBtn = screen.getByTestId('reset-priority-order');
    expect(restoreBtn).not.toBeDisabled();
    await user.click(restoreBtn);
    expect(restoreBtn.textContent).toContain('Confirmar?');
    await user.click(restoreBtn);
    const generalPillsRestored = Array.from(
      container.querySelectorAll('[data-priority-chain="generalInfo"] [data-priority-pill]')
    ).map((el) => el.getAttribute('data-priority-source'));
    expect(generalPillsRestored).toEqual(['thetvdb', 'anilist', 'myanimelist', 'providers']);
    expect(screen.queryByText('Atenção: configurações avançadas')).not.toBeInTheDocument();
  });

  it('allows dragging from anywhere on a priority pill, requires holding on touch so Android scroll does not accidentally reorder, and excludes × button', async () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<Harness initialSettings={{ metadataWarningAccepted: true }} />);

      const getGeneralOrder = () =>
        Array.from(
          container.querySelectorAll('[data-priority-chain="generalInfo"] [data-priority-pill]')
        ).map((el) => el.getAttribute('data-priority-source'));

      const mockPillRects = () => {
        const pills = Array.from(
          container.querySelectorAll<HTMLElement>(
            '[data-priority-chain="generalInfo"] [data-priority-pill]'
          )
        );
        pills.forEach((pill, i) => {
          vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue({
            left: i * 120,
            right: i * 120 + 110,
            top: 100,
            bottom: 136,
            width: 110,
            height: 36,
            x: i * 120,
            y: 100,
            toJSON: () => ({}),
          });
        });
      };

      mockPillRects();
      expect(getGeneralOrder()).toEqual(['thetvdb', 'anilist', 'myanimelist', 'providers']);

      // 1. Quick touch swipe on pill body (simulating Android vertical scroll before 260ms hold) must NOT drag or reorder
      const anilistPill = container.querySelector(
        '[data-priority-pill="chain:generalInfo:anilist"]'
      ) as HTMLElement;
      fireEvent.pointerDown(anilistPill, {
        pointerId: 1,
        pointerType: 'touch',
        button: 0,
        clientX: 160,
        clientY: 118,
      });
      // Immediately swipe vertically 30px (before hold timer completes)
      fireEvent.pointerMove(window, {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 160,
        clientY: 88,
      });
      act(() => {
        vi.advanceTimersByTime(350);
      });
      expect(anilistPill.getAttribute('data-priority-dragging')).toBeNull();
      // Dragging horizontally after scroll already cancelled the hold must NOT reorder
      fireEvent.pointerMove(window, {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 40,
        clientY: 118,
      });
      fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'touch' });
      expect(getGeneralOrder()).toEqual(['thetvdb', 'anilist', 'myanimelist', 'providers']);

      // 2. Press & HOLD on pill body (anywhere, not just :: handle) for >= 260ms activates drag & reorders cleanly
      mockPillRects();
      fireEvent.pointerDown(anilistPill, {
        pointerId: 2,
        pointerType: 'touch',
        button: 0,
        clientX: 160,
        clientY: 118,
      });
      expect(anilistPill.getAttribute('data-priority-dragging')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(270);
      });
      expect(anilistPill.getAttribute('data-priority-dragging')).toBe('true');
      expect(anilistPill.className).toContain('touch-none');

      // Move over slot 0 (TheTVDB rect: left=0..110)
      fireEvent.pointerMove(window, {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 50,
        clientY: 118,
      });
      fireEvent.pointerUp(window, { pointerId: 2, pointerType: 'touch' });
      expect(getGeneralOrder()).toEqual(['anilist', 'thetvdb', 'myanimelist', 'providers']);

      // 3. Desktop mouse drag from anywhere on the pill reorders immediately without waiting 260ms
      mockPillRects();
      const malPill = container.querySelector(
        '[data-priority-pill="chain:generalInfo:myanimelist"]'
      ) as HTMLElement;
      fireEvent.pointerDown(malPill, {
        pointerId: 3,
        pointerType: 'mouse',
        button: 0,
        clientX: 280,
        clientY: 118,
      });
      fireEvent.pointerMove(window, {
        pointerId: 3,
        pointerType: 'mouse',
        clientX: 50,
        clientY: 118,
      });
      fireEvent.pointerUp(window, { pointerId: 3, pointerType: 'mouse' });
      expect(getGeneralOrder()).toEqual(['myanimelist', 'anilist', 'thetvdb', 'providers']);

      // 4. Touching the inline × button must NOT arm drag
      const removeMalBtn = container.querySelector(
        '[data-remove-from-line="chain:generalInfo:myanimelist"]'
      ) as HTMLButtonElement;
      fireEvent.pointerDown(removeMalBtn, {
        pointerId: 4,
        pointerType: 'touch',
        button: 0,
        clientX: 100,
        clientY: 118,
      });
      act(() => {
        vi.advanceTimersByTime(350);
      });
      expect(
        container
          .querySelector('[data-priority-pill="chain:generalInfo:myanimelist"]')
          ?.getAttribute('data-priority-dragging')
      ).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 4, pointerType: 'touch' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reorders once on Android, where every finger movement fires pointermove and touchmove before React redraws', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<Harness initialSettings={{ metadataWarningAccepted: true }} />);
      const getGeneralOrder = () =>
        Array.from(
          container.querySelectorAll('[data-priority-chain="generalInfo"] [data-priority-pill]')
        ).map((el) => el.getAttribute('data-priority-source'));
      // Cada pílula fica na sua posição da tela (as medidas ficam presas ao elemento)
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-priority-chain="generalInfo"] [data-priority-pill]'
        )
      ).forEach((pill, i) => {
        vi.spyOn(pill, 'getBoundingClientRect').mockReturnValue({
          left: i * 120,
          right: i * 120 + 110,
          top: 100,
          bottom: 136,
          width: 110,
          height: 36,
          x: i * 120,
          y: 100,
          toJSON: () => ({}),
        });
      });

      const anilistPill = container.querySelector(
        '[data-priority-pill="chain:generalInfo:anilist"]'
      ) as HTMLElement;
      fireEvent.pointerDown(anilistPill, {
        pointerId: 7,
        pointerType: 'touch',
        button: 0,
        clientX: 160,
        clientY: 118,
      });
      act(() => {
        vi.advanceTimersByTime(270);
      });
      expect(anilistPill.getAttribute('data-priority-dragging')).toBe('true');

      const fingerMove = (clientX: number) => {
        const pointer = new Event('pointermove', { bubbles: true, cancelable: true });
        Object.assign(pointer, { pointerId: 7, pointerType: 'touch', clientX, clientY: 118 });
        window.dispatchEvent(pointer);
        const touch = new Event('touchmove', { bubbles: true, cancelable: true });
        Object.defineProperty(touch, 'touches', { value: [{ clientX, clientY: 118 }] });
        window.dispatchEvent(touch);
        return touch;
      };

      // O dedo chega na TheTVDB: o Android dispara pointermove e touchmove do mesmo
      // movimento, e mais um movimento no mesmo lugar, tudo antes do React redesenhar.
      let touch: Event | null = null;
      act(() => {
        fingerMove(40);
        touch = fingerMove(45);
      });
      // A rolagem da tela continua bloqueada durante o arrasto
      expect(touch!.defaultPrevented).toBe(true);
      fireEvent.pointerUp(window, { pointerId: 7, pointerType: 'touch' });
      expect(getGeneralOrder()).toEqual(['anilist', 'thetvdb', 'myanimelist', 'providers']);
    } finally {
      vi.useRealTimers();
    }
  });
});

