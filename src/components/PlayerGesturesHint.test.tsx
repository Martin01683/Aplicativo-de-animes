import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DESKTOP_SHORTCUT_GROUPS } from '../lib/playerShortcuts';
import { PlayerGesturesHint, resolvePlayerHintVariant } from './PlayerGesturesHint';

describe('resolvePlayerHintVariant', () => {
  it('shows the native gestures in the Android app', () => {
    expect(
      resolvePlayerHintVariant({
        nativeAndroid: true,
        desktopShortcuts: false,
        coarsePointer: true,
      }),
    ).toBe('native');
  });

  it('shows the touch gestures in Android browsers and on touch screens', () => {
    expect(
      resolvePlayerHintVariant({
        nativeAndroid: false,
        desktopShortcuts: false,
        coarsePointer: false,
      }),
    ).toBe('touch');
    expect(
      resolvePlayerHintVariant({
        nativeAndroid: false,
        desktopShortcuts: true,
        coarsePointer: true,
      }),
    ).toBe('touch');
  });

  it('shows the shortcuts on a computer', () => {
    expect(
      resolvePlayerHintVariant({
        nativeAndroid: false,
        desktopShortcuts: true,
        coarsePointer: false,
      }),
    ).toBe('desktop');
  });
});

describe('PlayerGesturesHint', () => {
  it('draws the app player split in half: brightness and −5 s on the left, volume and +5 s on the right', () => {
    render(<PlayerGesturesHint variant="native" />);
    const left = screen.getByRole('group', { name: 'Lado esquerdo da tela' });
    const right = screen.getByRole('group', { name: 'Lado direito da tela' });
    expect(left).toHaveTextContent(/Deslize ↕.*Brilho/);
    expect(left).toHaveTextContent(/Dois toques.*−5 s/);
    expect(right).toHaveTextContent(/Deslize ↕.*Volume/);
    expect(right).toHaveTextContent(/Dois toques.*\+5 s/);
    expect(screen.getByText('Segure o dedo na tela: 2× enquanto segurar')).toBeInTheDocument();
    expect(screen.getByText('Toques seguidos somam 5 s')).toBeInTheDocument();
  });

  it('shows only the taps and the hold in a touch browser, where brightness and volume do not exist', () => {
    render(<PlayerGesturesHint variant="touch" />);
    const left = screen.getByRole('group', { name: 'Lado esquerdo da tela' });
    const right = screen.getByRole('group', { name: 'Lado direito da tela' });
    expect(left).toHaveTextContent(/Dois toques.*−5 s/);
    expect(right).toHaveTextContent(/Dois toques.*\+5 s/);
    expect(screen.queryByText(/Brilho|Volume|Deslize/)).not.toBeInTheDocument();
    expect(screen.getByText('Segure o dedo na tela: 2× enquanto segurar')).toBeInTheDocument();
  });

  it('shows the most used shortcuts on a computer, with the keys drawn as keys', () => {
    render(<PlayerGesturesHint variant="desktop" />);
    expect(screen.getByRole('heading', { name: 'Atalhos do player' })).toBeInTheDocument();
    const keys = Array.from(document.querySelectorAll('kbd')).map((k) => k.textContent);
    expect(keys).toEqual(['Espaço', '←', '→', 'F']);
    expect(
      screen.getByText(/Arraste um arquivo \.ass, \.srt ou \.vtt para o player/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Dois toques/)).not.toBeInTheDocument();
  });

  it('opens the whole list, Teclado and Mouse, with "Ver todos"', () => {
    render(<PlayerGesturesHint variant="desktop" />);
    const toggle = screen.getByRole('button', { name: 'Ver todos' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { name: 'Teclado' })).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const keyboard = screen.getByRole('list', { name: 'Teclado' });
    const mouse = screen.getByRole('list', { name: 'Mouse (dentro do player)' });
    expect(within(keyboard).getAllByRole('listitem')).toHaveLength(
      DESKTOP_SHORTCUT_GROUPS[0].rows.length,
    );
    expect(within(mouse).getAllByRole('listitem')).toHaveLength(
      DESKTOP_SHORTCUT_GROUPS[1].rows.length,
    );
    for (const row of DESKTOP_SHORTCUT_GROUPS.flatMap((g) => g.rows)) {
      expect(screen.getByText(row.action)).toBeInTheDocument();
    }
    // Keys are keys; mouse gestures are words.
    const ctrlRow = within(mouse).getByText('volta a velocidade para o normal (1×)').closest('li')!;
    expect(Array.from(ctrlRow.querySelectorAll('kbd')).map((k) => k.textContent)).toEqual(['Ctrl']);
    expect(ctrlRow).toHaveTextContent('clique esquerdo');

    fireEvent.click(screen.getByRole('button', { name: 'Ver menos' }));
    expect(screen.queryByRole('list', { name: 'Teclado' })).not.toBeInTheDocument();
  });
});
