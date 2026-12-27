import { describe, expect, it } from 'vitest';
import {
  VIDEO_SCALE_DESCRIPTIONS,
  formatActiveServerLabel,
  formatQualityMenuSummary,
  getAudioLabelTone,
  listAudioSortModes,
} from './playerMenuText';

describe('playerMenuText', () => {
  it('maps audio bar labels to the web pill tones', () => {
    expect(['DUB', 'PT-BR', 'LEG', 'JP', 'MULTI', 'Áudio'].map(getAudioLabelTone)).toEqual([
      'emerald',
      'emerald',
      'sky',
      'sky',
      'amber',
      'slate',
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
    expect(formatQualityMenuSummary({ isSingleQuality: true, autoOption: null })).toBe(
      'Resolução única do servidor'
    );
    expect(formatQualityMenuSummary({ isSingleQuality: false, autoOption: { isActive: true } })).toBe(
      'Ajuste automático ativo'
    );
    expect(formatQualityMenuSummary({ isSingleQuality: false, autoOption: null })).toBe('Resolução manual');
  });

  it('formats the active server label', () => {
    expect(formatActiveServerLabel({ activeServerName: 'Aniplay', activeProviderName: 'TopAnimes' })).toBe(
      'TopAnimes · Aniplay'
    );
    expect(formatActiveServerLabel({ activeServerName: 'Aniplay', activeProviderName: null })).toBe('Aniplay');
    expect(
      formatActiveServerLabel({ activeServerName: null, activeProviderName: null }, 'Servidor 2')
    ).toBe('Servidor 2');
    expect(formatActiveServerLabel({ activeServerName: null, activeProviderName: null })).toBe('Padrão');
  });

  it('keeps the scale descriptions', () => {
    expect(VIDEO_SCALE_DESCRIPTIONS.fill).toBe('Preenche toda a tela (pode cortar bordas)');
  });
});
