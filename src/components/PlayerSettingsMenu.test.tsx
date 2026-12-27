import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildPlayerQualityMenuModel } from '../lib/playerQualityMenu';
import { PLAYER_SPEED_OPTIONS } from '../lib/playerSpeeds';
import { PlayerSettingsMenu } from './PlayerSettingsMenu';

describe('PlayerSettingsMenu', () => {
  it('keeps in the gear only what the bar has no button for, without repeat or download', async () => {
    const user = userEvent.setup();
    const onNavigateTab = vi.fn();

    render(
      <PlayerSettingsMenu
        tab="main"
        canGoBack={false}
        onBackToMain={vi.fn()}
        onClose={vi.fn()}
        onNavigateTab={onNavigateTab}
        qualityModel={buildPlayerQualityMenuModel({
          hlsLevels: [{ index: 0, height: 0, label: 'Nível 1' }],
          activeHlsLevel: -1,
          sortedStreams: [{ label: 'HLS Auto', height: 0, url: 'https://ex/ep.m3u8', format: 'hls' }],
          selectedStreamIdx: 0,
          useNativeVlc: false,
          effectiveDetectedHeight: 1080,
          activeQualityLabel: '1080p',
        })}
        activeQualityLabel="1080p"
        speed={1}
        speedOptions={[0.5, 0.75, 1, 1.25, 1.5, 2]}
        videoScale="best-fit"
        useNativeVlc={false}
        canRestart={true}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={vi.fn()}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onCaptureFrame={vi.fn()}
      />
    );

    expect(screen.getByText('Configurações')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fechar configurações/i })).toBeInTheDocument();

    // Qualidade, Legendas and Áudio have their own bar buttons while the bar has room for them.
    expect(screen.queryByRole('button', { name: /Qualidade/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Legendas/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Áudio/i })).not.toBeInTheDocument();
    expect(onNavigateTab).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Velocidade/i }));
    expect(onNavigateTab).toHaveBeenCalledWith('speed');

    expect(screen.getByRole('button', { name: /Velocidade/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Escala de Tela/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reiniciar do início/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Salvar quadro/i })).toBeInTheDocument();

    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByText(/Repetir vídeo/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Copiar URL do stream/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Baixar vídeo/i)).not.toBeInTheDocument();
  });

  it('lists the bar buttons that did not fit first, in the bar order', async () => {
    const user = userEvent.setup();
    const onNavigateTab = vi.fn();
    const props = {
      tab: 'main' as const,
      canGoBack: false,
      onBackToMain: vi.fn(),
      onClose: vi.fn(),
      onNavigateTab,
      qualityModel: buildPlayerQualityMenuModel({
        hlsLevels: [],
        activeHlsLevel: -1,
        sortedStreams: [{ label: '1080p', height: 1080, url: 'https://ex/v.mp4', format: 'mp4' }],
        selectedStreamIdx: 0,
        useNativeVlc: false,
        effectiveDetectedHeight: 1080,
        activeQualityLabel: '1080p',
      }),
      activeQualityLabel: '1080p',
      speed: 1,
      speedOptions: [1],
      videoScale: 'best-fit' as const,
      useNativeVlc: false,
      canRestart: false,
      onSelectHlsLevel: vi.fn(),
      onSelectStreamIndex: vi.fn(),
      onSelectSpeed: vi.fn(),
      onSelectVideoScale: vi.fn(),
      onRestart: vi.fn(),
      onCaptureFrame: vi.fn(),
    };
    const overflowRows = () =>
      Array.from(document.querySelectorAll('[data-player-settings-overflow]')).map((el) =>
        el.getAttribute('data-player-settings-overflow')
      );

    const { rerender } = render(
      <PlayerSettingsMenu {...props} inGear={{ quality: true, subtitles: false, audio: false }} />
    );
    expect(overflowRows()).toEqual(['quality']);
    expect(screen.getByRole('button', { name: /Qualidade/i })).toHaveTextContent('1080p');

    rerender(
      <PlayerSettingsMenu
        {...props}
        inGear={{ quality: true, subtitles: true, audio: true }}
        activeSubtitleLabel="PT"
        activeAudioLabel="LEG"
      />
    );
    expect(overflowRows()).toEqual(['quality', 'subtitles', 'audio']);
    // They come before the gear's own settings.
    const rows = screen.getAllByRole('button').map((b) => b.textContent || '');
    expect(rows.findIndex((t) => t.startsWith('Áudio'))).toBeLessThan(
      rows.findIndex((t) => t.startsWith('Escala de Tela'))
    );
    expect(screen.getByRole('button', { name: /Legendas/i })).toHaveTextContent('PT');
    expect(screen.getByRole('button', { name: /^Áudio/i })).toHaveTextContent('LEG');

    await user.click(screen.getByRole('button', { name: /Legendas/i }));
    expect(onNavigateTab).toHaveBeenLastCalledWith('subs');
    await user.click(screen.getByRole('button', { name: /^Áudio/i }));
    expect(onNavigateTab).toHaveBeenLastCalledWith('servers');
    await user.click(screen.getByRole('button', { name: /Qualidade/i }));
    expect(onNavigateTab).toHaveBeenLastCalledWith('quality');

    rerender(
      <PlayerSettingsMenu {...props} inGear={{ quality: false, subtitles: true, audio: false }} />
    );
    expect(screen.getByRole('button', { name: /Legendas/i })).toHaveTextContent('Desativadas');
  });

  it('drops the actions block when it would be empty', () => {
    const { container, rerender } = render(
      <PlayerSettingsMenu
        tab="main"
        canGoBack={false}
        onBackToMain={vi.fn()}
        onClose={vi.fn()}
        onNavigateTab={vi.fn()}
        qualityModel={buildPlayerQualityMenuModel({
          hlsLevels: [],
          activeHlsLevel: -1,
          sortedStreams: [{ label: '1080p', height: 1080, url: 'https://ex/v.mp4', format: 'mp4' }],
          selectedStreamIdx: 0,
          useNativeVlc: true,
          effectiveDetectedHeight: 1080,
          activeQualityLabel: '1080p',
        })}
        activeQualityLabel="1080p"
        speed={1}
        speedOptions={[1]}
        videoScale="best-fit"
        useNativeVlc={true}
        canRestart={false}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={vi.fn()}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onCaptureFrame={vi.fn()}
      />
    );
    expect(container.querySelector('[data-player-settings-actions]')).toBeNull();

    rerender(
      <PlayerSettingsMenu
        tab="main"
        canGoBack={false}
        onBackToMain={vi.fn()}
        onClose={vi.fn()}
        onNavigateTab={vi.fn()}
        qualityModel={buildPlayerQualityMenuModel({
          hlsLevels: [],
          activeHlsLevel: -1,
          sortedStreams: [{ label: '1080p', height: 1080, url: 'https://ex/v.mp4', format: 'mp4' }],
          selectedStreamIdx: 0,
          useNativeVlc: true,
          effectiveDetectedHeight: 1080,
          activeQualityLabel: '1080p',
        })}
        activeQualityLabel="1080p"
        speed={1}
        speedOptions={[1]}
        videoScale="best-fit"
        useNativeVlc={true}
        canRestart={true}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={vi.fn()}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onCaptureFrame={vi.fn()}
      />
    );
    expect(container.querySelector('[data-player-settings-actions]')).toHaveTextContent(
      'Reiniciar do início'
    );
  });

  it('shows clean single-quality 1080p card without Nível 1 and hides back arrow when opened directly', () => {
    render(
      <PlayerSettingsMenu
        tab="quality"
        canGoBack={false}
        onBackToMain={vi.fn()}
        onClose={vi.fn()}
        onNavigateTab={vi.fn()}
        qualityModel={buildPlayerQualityMenuModel({
          hlsLevels: [{ index: 0, height: 0, label: 'Nível 1' }],
          activeHlsLevel: -1,
          sortedStreams: [{ label: 'HLS Auto', height: 0, url: 'https://ex/ep.m3u8', format: 'hls' }],
          selectedStreamIdx: 0,
          useNativeVlc: false,
          effectiveDetectedHeight: 1080,
          activeQualityLabel: '1080p',
        })}
        activeQualityLabel="1080p"
        speed={1}
        speedOptions={[0.5, 0.75, 1, 1.25, 1.5, 2]}
        videoScale="best-fit"
        useNativeVlc={false}
        canRestart={false}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={vi.fn()}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onCaptureFrame={vi.fn()}
      />
    );

    expect(screen.getByText('Qualidade')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Voltar para configurações/i })).not.toBeInTheDocument();
    expect(screen.getByText('1080p')).toBeInTheDocument();
    expect(screen.getByText('Full HD')).toBeInTheDocument();
    expect(screen.queryByText(/Nível 1/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Automático$/)).not.toBeInTheDocument();
  });

  it('supports switching multi-level HLS quality, speed, and video scale with back navigation', async () => {
    const user = userEvent.setup();
    const onSelectHlsLevel = vi.fn();
    const onSelectSpeed = vi.fn();
    const onSelectVideoScale = vi.fn();

    const baseProps = {
      canGoBack: true,
      onBackToMain: vi.fn(),
      onClose: vi.fn(),
      onNavigateTab: vi.fn(),
      qualityModel: buildPlayerQualityMenuModel({
        hlsLevels: [
          { index: 1, height: 1080, label: '1080p' },
          { index: 0, height: 720, label: '720p' },
        ],
        activeHlsLevel: -1,
        sortedStreams: [{ label: 'HLS Auto', height: 0, url: 'https://ex/master.m3u8', format: 'hls' }],
        selectedStreamIdx: 0,
        useNativeVlc: false,
        effectiveDetectedHeight: 1080,
        activeQualityLabel: '1080p',
      }),
      activeQualityLabel: '1080p',
      speed: 1,
      speedOptions: [0.5, 0.75, 1, 1.25, 1.5, 2],
      videoScale: 'best-fit' as const,
      useNativeVlc: false,
      canRestart: false,
      onSelectHlsLevel,
      onSelectStreamIndex: vi.fn(),
      onSelectSpeed,
      onSelectVideoScale,
      onRestart: vi.fn(),
      onCaptureFrame: vi.fn(),
    };

    const { rerender } = render(<PlayerSettingsMenu {...baseProps} tab="quality" />);
    expect(screen.getByRole('button', { name: /Voltar para configurações/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /720p/i }));
    expect(onSelectHlsLevel).toHaveBeenCalledWith(0);

    rerender(<PlayerSettingsMenu {...baseProps} tab="speed" />);
    await user.click(screen.getByRole('button', { name: /1\.5×/i }));
    expect(onSelectSpeed).toHaveBeenCalledWith(1.5);

    rerender(<PlayerSettingsMenu {...baseProps} tab="scale" />);
    await user.click(screen.getByRole('button', { name: /Preencher/i }));
    expect(onSelectVideoScale).toHaveBeenCalledWith('fill');
  });

  it('lays out the speeds up to 10× in four columns', async () => {
    const user = userEvent.setup();
    const onSelectSpeed = vi.fn();
    render(
      <PlayerSettingsMenu
        tab="speed"
        canGoBack
        onBackToMain={vi.fn()}
        onClose={vi.fn()}
        onNavigateTab={vi.fn()}
        qualityModel={buildPlayerQualityMenuModel({
          hlsLevels: [],
          activeHlsLevel: -1,
          sortedStreams: [{ label: '1080p', height: 1080, url: 'https://ex/v.mp4', format: 'mp4' }],
          selectedStreamIdx: 0,
          useNativeVlc: false,
          effectiveDetectedHeight: 1080,
          activeQualityLabel: '1080p',
        })}
        activeQualityLabel="1080p"
        speed={1}
        speedOptions={PLAYER_SPEED_OPTIONS}
        videoScale="best-fit"
        useNativeVlc={false}
        canRestart={false}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={onSelectSpeed}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onCaptureFrame={vi.fn()}
      />
    );
    const ten = screen.getByRole('button', { name: '10×' });
    expect(ten.parentElement).toHaveClass('grid-cols-4');
    expect(screen.getAllByRole('button', { name: /×/ })).toHaveLength(18);
    await user.click(ten);
    expect(onSelectSpeed).toHaveBeenCalledWith(10);
  });
});
