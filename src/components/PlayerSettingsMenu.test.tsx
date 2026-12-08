import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildPlayerQualityMenuModel } from '../lib/playerQualityMenu';
import { PLAYER_SPEED_OPTIONS } from '../lib/playerSpeeds';
import { PlayerSettingsMenu } from './PlayerSettingsMenu';

describe('PlayerSettingsMenu', () => {
  it('renders modern main settings header, visible Qualidade row on desktop, clean audio summary, and loop switch', async () => {
    const user = userEvent.setup();
    const onNavigateTab = vi.fn();
    const onToggleLoop = vi.fn();
    const onClose = vi.fn();

    render(
      <PlayerSettingsMenu
        tab="main"
        canGoBack={false}
        onBackToMain={vi.fn()}
        onClose={onClose}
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
        activeAudioBarLabel="LEG"
        activeServerSubtitle="TopAnimes · KojimaCDN"
        speed={1}
        speedOptions={[0.5, 0.75, 1, 1.25, 1.5, 2]}
        videoScale="best-fit"
        useNativeVlc={false}
        canRestart={true}
        loop={false}
        isHlsStream={true}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={vi.fn()}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onToggleLoop={onToggleLoop}
        onCaptureFrame={vi.fn()}
        onDownloadOrCopyStream={vi.fn()}
      />
    );

    // Header + close button always visible (desktop & mobile)
    expect(screen.getByText('Configurações')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fechar configurações/i })).toBeInTheDocument();

    // Qualidade row is NOT hidden on desktop (no sm:hidden)
    const qualityBtn = screen.getByRole('button', { name: /Qualidade/i });
    expect(qualityBtn.className).not.toContain('sm:hidden');
    expect(qualityBtn).toHaveTextContent('1080p');
    await user.click(qualityBtn);
    expect(onNavigateTab).toHaveBeenCalledWith('quality');

    // Áudio e Legendas shows clean subtitle + compact badge
    const audioBtn = screen.getByRole('button', { name: /Áudio e Legendas/i });
    expect(audioBtn).toHaveTextContent('TopAnimes · KojimaCDN');
    expect(audioBtn).toHaveTextContent('LEG');

    // Repetir vídeo uses a switch control
    const loopSwitch = screen.getByRole('switch', { name: /Repetir vídeo/i });
    expect(loopSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(loopSwitch);
    expect(onToggleLoop).toHaveBeenCalledTimes(1);

    // Copy stream URL button present for HLS
    expect(screen.getByRole('button', { name: /Copiar URL do stream/i })).toBeInTheDocument();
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
        activeAudioBarLabel="LEG"
        activeServerSubtitle="TopAnimes · KojimaCDN"
        speed={1}
        speedOptions={[0.5, 0.75, 1, 1.25, 1.5, 2]}
        videoScale="best-fit"
        useNativeVlc={false}
        canRestart={false}
        loop={false}
        isHlsStream={true}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={vi.fn()}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onToggleLoop={vi.fn()}
        onCaptureFrame={vi.fn()}
        onDownloadOrCopyStream={vi.fn()}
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
      activeAudioBarLabel: 'LEG',
      activeServerSubtitle: 'TopAnimes · KojimaCDN',
      speed: 1,
      speedOptions: [0.5, 0.75, 1, 1.25, 1.5, 2],
      videoScale: 'best-fit' as const,
      useNativeVlc: false,
      canRestart: false,
      loop: false,
      isHlsStream: true,
      onSelectHlsLevel,
      onSelectStreamIndex: vi.fn(),
      onSelectSpeed,
      onSelectVideoScale,
      onRestart: vi.fn(),
      onToggleLoop: vi.fn(),
      onCaptureFrame: vi.fn(),
      onDownloadOrCopyStream: vi.fn(),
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
        activeAudioBarLabel="LEG"
        speed={1}
        speedOptions={PLAYER_SPEED_OPTIONS}
        videoScale="best-fit"
        useNativeVlc={false}
        canRestart={false}
        loop={false}
        isHlsStream={false}
        onSelectHlsLevel={vi.fn()}
        onSelectStreamIndex={vi.fn()}
        onSelectSpeed={onSelectSpeed}
        onSelectVideoScale={vi.fn()}
        onRestart={vi.fn()}
        onToggleLoop={vi.fn()}
        onCaptureFrame={vi.fn()}
        onDownloadOrCopyStream={vi.fn()}
      />
    );
    const ten = screen.getByRole('button', { name: '10×' });
    expect(ten.parentElement).toHaveClass('grid-cols-4');
    expect(screen.getAllByRole('button', { name: /×/ })).toHaveLength(18);
    await user.click(ten);
    expect(onSelectSpeed).toHaveBeenCalledWith(10);
  });
});
