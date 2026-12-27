import { describe, expect, it } from 'vitest';
import { compareFilms, filmSearchTexts } from './filmNames.ts';

/** Films as TheTVDB had them on 2026-12-22. */
const strongWorld = { names: ['One Piece Filme 10: Mundo Forte', 'One Piece: Strong World'], year: '2009' };
const strongWorldZero = { names: ['One Piece: Strong World Episode 0'], year: '2015' };
const firstOnePiece = { names: ['One Piece Filme 01: O Grande Pirata Do Ouro!', 'One Piece: The Movie'], year: '2000' };
const twoHeroes = {
  names: ['My Hero Academia: 2 Heróis', 'My Hero Academia The Movie: Two Heroes', 'Boku no Hero Academia THE MOVIE: Futari no Hero'],
  year: '2018',
};
const heroesRising = {
  names: ['My Hero Academia: Ascensão dos Heróis', 'Boku no Hero Academia THE MOVIE: Heroes:Rising'],
  year: '2019',
};
const narutoShippuden = { names: ['Naruto Shippuuden: O Filme', 'Naruto Shippuden: The Movie'], year: '2007' };
const bonds = { names: ['Naruto Shippuuden Filme 2: Laços', 'Naruto Shippuden the Movie: Bonds'], year: '2008' };

describe('compareFilms', () => {
  it.each([
    ['the number of the film, which TheTVDB leaves out', 'One Piece Movie 10: Strong World', strongWorld],
    ['no "movie"', 'Boku no Hero Academia the Movie 2: Heroes Rising', heroesRising],
    ['other spelling of a long vowel', 'Naruto Shippuden O Filme', narutoShippuden],
    [
      'other spaces',
      'Kimetsu no Yaiba Movie: Mugenjou-hen',
      { names: ['Gekijō-ban “Kimetsu no Yaiba” Mugen Jō-hen'], year: '2025' },
    ],
    ['a letter less', 'Date A Live Movie: Mayuri Judgement', { names: ['Date A Live Movie: Mayuri Judgment'], year: '2015' }],
    ['"0" in its name', 'Jujutsu Kaisen 0 Movie', { names: ['JUJUTSU KAISEN 0'], year: '2021' }],
    ['a sequel', 'Carros 2', { names: ['Carros 2', 'Cars 2'], year: '2011' }],
    [
      'the number of the film in one of its names',
      'Bishoujo Senshi Sailor Moon Eternal Movie 1',
      { names: ['Pretty Guardian Sailor Moon Eternal: O Filme - Parte 1', 'Bishoujo Senshi Sailor Moon Eternal Movie 1'], year: '2021' },
    ],
  ])('the same film with %s', (_, title, film) => {
    expect(compareFilms({ titles: [title] }, film)).toBe('same');
  });

  it.each([
    [
      'Naruto Movie 3: Dai Koufun! Mikazuki Jima no Animaru Panikku Dattebayo!',
      { names: ['Naruto Filme 3: Grande Excitação!O Pânico Animal da Ilha Mikazuki'], year: '2006' },
    ],
    ['Digimon Adventure tri. 2: Ketsui', { names: ['Digimon Adventure Tri. - Chapter 2: Determination'], year: '2016' }],
    ['Mononoke Movie 3: Hebigami', { names: ['Mononoke the Movie: Chapter III - The Curse of the Serpent'], year: '2026' }],
    ['Dragon Ball Z Movie 14: Kami to Kami', { names: ['Dragon Ball Z Movie 14: God & God'], year: '2013' }],
    ['Batman: A Queda do Morcego – Parte 1', { names: ['Batman: Knightfall - Part 1: Knightfall'], year: '2026' }, '2026'],
  ])('%s has the number of the film in its series', (title, film, year = undefined) => {
    expect(compareFilms({ titles: [title], year }, film)).toBe('sameNumber');
  });

  it.each([
    ['One Piece Movie 10: Strong World', firstOnePiece],
    ['One Piece Movie 10: Strong World Episode 0', strongWorld],
    ['One Piece Movie 10: Strong World', strongWorldZero],
    ['Boku no Hero Academia the Movie 2: Heroes Rising', twoHeroes],
    ['Naruto Shippuden: O Filme', bonds],
    ['Gintama on Theater 2D: Kintama-hen', { names: ['Gintama on Theater 2D: Baragaki-hen'], year: '2023' }],
    ['Carros 2', { names: ['Carros', 'Cars'], year: '2006' }],
    ['Carros 2', { names: ['Carros 3', 'Cars 3'], year: '2017' }],
    ['Overlord Movie 3: Sei Oukoku-hen', { names: ['Overlord Movie 2: The Dark Hero'], year: '2017' }],
    [
      'PSYCHO-PASS: Sinners of the System 3 - On the Other Side of Love and Hate',
      { names: ['Psycho-Pass 3: Primeiro Inspetor', 'Psycho-Pass 3: First Inspector'], year: '2020' },
    ],
    [
      'Bishoujo Senshi Sailor Moon Eternal Movie 1',
      { names: ['Sailor Moon Eternal: Part 2', 'Bishoujo Senshi Sailor Moon Eternal Movie 2'], year: '2021' },
    ],
  ])('%s is not another film of its series', (title, film) => {
    expect(compareFilms({ titles: [title] }, film)).toBe('other');
  });

  it('a film of the series in the same year may be it, with a name in another language', () => {
    const lucario = { names: ['Pokémon: Lucario and the Mystery of Mew'], year: '2005' };
    const title = 'Pokemon Movie 08: Mew to Hadou no Yuusha Lucario';
    expect(compareFilms({ titles: [title], year: '2005' }, lucario)).toBe('sameYear');
    expect(compareFilms({ titles: [title], year: '2006' }, lucario)).toBe('other');
    expect(compareFilms({ titles: [title] }, lucario)).toBe('other');
  });

  it('a name with other slips is the same in the same year', () => {
    const film = { names: ['Espermageddon', 'Spermageddon'], year: '2024' };
    expect(compareFilms({ titles: ['Espermagedom'], year: '2024' }, film)).toBe('same');
    expect(compareFilms({ titles: ['Espermagedom'] }, film)).toBe('other');
  });

  it('a second subtitle is of the first film, or of the one of that year', () => {
    const infinityCastle = { names: ['Gekijō-ban “Kimetsu no Yaiba” Mugen Jō-hen'], year: '2025' };
    const title = 'Kimetsu no Yaiba Movie 1: Mugenjou-hen - Akaza Sairai';
    expect(compareFilms({ titles: [title] }, infinityCastle)).toBe('same');

    const hathaway = { names: ['Kidou Senshi Gundam: Senkou no Hathaway'], year: '2021' };
    const second = 'Kidou Senshi Gundam: Senkou no Hathaway – Circe no Majo';
    expect(compareFilms({ titles: [second] }, hathaway)).toBe('other');
    expect(compareFilms({ titles: [second], year: '2026' }, hathaway)).toBe('other');

    const boruto = { names: ['Boruto: Naruto - O Filme', 'Boruto: Naruto the Movie'], year: '2015' };
    const special = 'Boruto: Naruto the Movie - The Day Naruto Became Hokage';
    expect(compareFilms({ titles: [special], year: '2016' }, boruto)).toBe('other');
  });

  it('a remake has the same name and another year', () => {
    const film = { names: ['O Rei Leão', 'The Lion King'], year: '1994' };
    expect(compareFilms({ titles: ['O Rei Leão'], year: '1994' }, film)).toBe('same');
    expect(compareFilms({ titles: ['O Rei Leão'], year: '2019' }, film)).toBe('other');
  });

  it('two names of the film may be together, one of them in brackets', () => {
    const film = { names: ['Her Blue Sky', 'Sora no Aosa o Shiru Hito yo'], year: '2019' };
    expect(compareFilms({ titles: ['Sora no Aosa wo Shiru Hito yo (Her Blue Sky)'] }, film)).toBe('same');
    expect(compareFilms({ titles: ['Sora no Aosa wo Shiru Hito yo (Her Blue Sky) - Dublado'] }, film)).toBe('same');
    expect(compareFilms({ titles: ['Sora no Aosa wo Shiru Hito yo (Making Of)'] }, film)).toBe('other');
    expect(compareFilms({ titles: ['Pokémon (24 Horas)'], year: '2019' }, { names: ['Pokémon', 'Pocket Monsters'] })).toBe('other');
  });

  it('the name in Japanese tells which film it is when the others are in another language', () => {
    const film = { names: ['Her Blue Sky', '空の青さを知る人よ'], year: '2019' };
    const titles = ['As Pessoas que Conhecem o Azul do Céu', '空の青さを知る人よ'];
    expect(compareFilms({ titles, year: '2019' }, film)).toBe('same');
    expect(compareFilms({ titles, year: '2010' }, film)).toBe('other');
    expect(compareFilms({ titles: ['空の青さを知る人よ 外伝'], year: '2019' }, film)).toBe('other');
  });
});

describe('filmSearchTexts', () => {
  it.each([
    ['One Piece Movie 10: Strong World', ['One Piece Strong World', 'One Piece']],
    ['Digimon Adventure tri. 2: Ketsui', ['Digimon Adventure tri. 2 Ketsui', 'Digimon Adventure tri.']],
    ['Carros 2', ['Carros 2', 'Carros']],
    ['Violet Evergarden: O Filme', ['Violet Evergarden']],
    ['Shrek', ['Shrek']],
  ])('%s: its name as TheTVDB writes it, then its series', (title, texts) => {
    expect(filmSearchTexts(title)).toEqual(texts);
  });
});
