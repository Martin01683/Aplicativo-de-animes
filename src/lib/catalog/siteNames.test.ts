import { describe, expect, it } from 'vitest';
import { searchTextsForSites } from './siteNames.ts';

describe('searchTextsForSites: what to look a work of TheTVDB up by on the sites', () => {
  const search = (names: string[], { english, portuguese }: { english?: string; portuguese?: string } = {}) =>
    searchTextsForSites({ names, english, portuguese, isAsian: true });
  const texts = (...args: Parameters<typeof search>) => search(...args).map(({ start }) => start);

  it('by its Japanese name first, since that is the one they mostly use, and then by the English one', () => {
    const names = ['Attack on Titan', 'Ataque dos Titãs', 'Útok na Titány', 'SNK', 'Shingeki no Kyojin'];
    expect(texts(names, { english: 'Attack on Titan', portuguese: 'Ataque dos Titãs' })).toEqual([
      'Shingeki no Kyojin',
      'Attack on Titan',
      'Ataque dos Titãs',
    ]);
  });

  it('by the start of it, which every site writes in the same way', () => {
    expect(
      texts(
        [
          'Kimi no Koto ga Daidaidaidaidaisuki na 100-nin no Kanojo',
          'The 100 Girlfriends Who Really, Really, Really, Really, REALLY Love You',
        ],
        { english: 'The 100 Girlfriends Who Really, Really, Really, Really, REALLY Love You' }
      )
    ).toEqual(['Kimi no Koto', 'The 100 Girlfriends']);
    expect(texts(['Kizoku Tensei: Megumareta Umare kara Saikyou no Chikara wo Eru'])).toEqual(['Kizoku Tensei']);
    expect(texts(['Kimi no Na wa.'])).toEqual(['Kimi no Na']);
  });

  it('also by the one that keeps the foreign words as they are, and never by its initials', () => {
    const names = ['Sono Bisuku Dōru wa Koi o Suru', 'Kisekoi', 'Sono Bisque Doll wa Koi wo suru'];
    expect(texts(names, { english: 'My Dress-Up Darling' })).toEqual(['Sono Bisque Doll', 'My Dress-Up Darling']);
  });

  it('by the Portuguese name when the work is not Asian', () => {
    const names = ['Adventure Time', 'Hora de Aventura', 'Abenteuerzeit'];
    const work = { names, english: 'Adventure Time', portuguese: 'Hora de Aventura' };
    const asked = searchTextsForSites({ ...work, isAsian: false });
    expect(asked.map(({ start }) => start)).toEqual(['Hora de Aventura', 'Adventure Time']);
  });

  it('also by one word of it, since each site writes the signs between them in its own way', () => {
    // "Yozakura-san Chi no Daisakusen" on the sites
    expect(search(['yozakura san chi no daisakusen'], { english: 'Mission: Yozakura Family' })[0]).toEqual({
      start: 'yozakura san chi',
      word: 'yozakura',
    });
    expect(search(['Kaguya-sama wa Kokurasetai?'])[0].word).toBe('Kokurasetai');
  });

  it('or by all of its start, when none of the words is long enough to tell it from the others', () => {
    expect(search(['Kimi no Na wa.'])).toEqual([{ start: 'Kimi no Na', word: 'Kimi no Na' }]);
  });

  it('and not only by what comes before the subtitle when that is too short', () => {
    expect(search(['Re:Zero kara Hajimeru Isekai Seikatsu'])).toEqual([
      { start: 'Re:Zero kara Hajimeru', word: 'Hajimeru' },
    ]);
    // One of the names TheTVDB has, which no site has with the space
    expect(search(['Re: Zero Kara Hajimeru Isekai Seikatsu'])).toEqual([
      { start: 'Re:Zero Kara Hajimeru', word: 'Hajimeru' },
    ]);
  });

  it('by the name of the series, and not by the one of a season that starts with it', () => {
    const names = ['HAIKYU!!', 'Haikyu!! Karasuno High vs Shiratorizawa Academy', 'Haikyuu!!'];
    expect(search(names)).toEqual([{ start: 'HAIKYU', word: 'HAIKYU' }]);
  });

  it('by the English name alone when nothing else is known', () => {
    expect(texts(['Solo Leveling', '나 혼자만 레벨업'], { english: 'Solo Leveling' })).toEqual(['Solo Leveling']);
  });
});
