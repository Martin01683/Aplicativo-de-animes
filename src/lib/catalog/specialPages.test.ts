import { describe, expect, it } from 'vitest';
import { catalogRun, range } from '../../test/sitePages.ts';
import type { AnimeEpisodeLink } from '../types.ts';
import { findNumbersOfSpecials, kindOfSpecials, seriesNameOfSpecials, specialsOfPage, specialsShownOn } from './specialPages.ts';

/** The specials of these series on TheTVDB on 2026-12-23: number, "OVA" when it has that tag, name and date. */
type Row = [number: number, kind: 'OVA' | 'ESP', name: string, date?: string];
const listed = (rows: Row[]): AnimeEpisodeLink[] => [
  ...rows.map(([episodeNumber, kind, name, date]) => ({
    numberLabel: `${kind} ${episodeNumber}`,
    episodeNumber,
    seasonNumber: 0,
    title: `${kind === 'OVA' ? 'OVA' : 'Especial'} ${episodeNumber} — ${name}`,
    url: `anisync://episode/anime/thetvdb/1/s0/e${episodeNumber}`,
    date,
  })),
  { numberLabel: 'EP 1', episodeNumber: 1, seasonNumber: 1, title: 'Episódio 1', url: 'anisync://episode/anime/thetvdb/1/s1/e1', date: '2015-10-05' },
];

const slime = listed([
  [1, 'ESP', '閑話：ヴェルドラ日記', 'March 26, 2019'],
  [2, 'OVA', '外伝：Mの悲劇？', 'July 9, 2019'],
  [3, 'OVA', '外伝：HEY！尻！', 'December 4, 2019'],
  [4, 'OVA', '外伝：リムルの華麗な教師生活 その１', 'March 27, 2020'],
  [5, 'OVA', '外伝：リムルの華麗な教師生活 その2', 'July 9, 2020'],
  [6, 'OVA', '外伝：リムルの華麗な教師生活 その3', 'November 27, 2020'],
  [7, 'ESP', '閑話：ヒナタ・サカグチ', 'January 5, 2021'],
  [10, 'OVA', 'コリウスの夢 その 1', 'November 1, 2023'],
  [11, 'OVA', 'コリウスの夢 その 2', 'November 1, 2023'],
  [12, 'OVA', 'コリウスの夢 その 3', 'November 1, 2023'],
]);
const sevenSins = listed([
  [1, 'ESP', 'SP 12.5 (New Years Special)', 'January 4, 2015'],
  [2, 'OVA', '外伝 バンデット・バン', 'June 17, 2015'],
  [3, 'OVA', '英雄たちの戯れ 〜番外編集〜', 'August 12, 2015'],
  [4, 'ESP', 'TVSP『七つの大罪 聖戦の予兆』 第一話', 'August 28, 2016'],
  [10, 'OVA', '七つの大罪 英雄たちは燥(はしゃ)ぐ', 'November 16, 2018'],
]);
const dxd = listed([
  [1, 'ESP', 'ハーレム直前SP', 'December 19, 2011'],
  [2, 'ESP', '海水浴、行きます', 'March 21, 2012'],
  [3, 'ESP', '朱乃お姉さま、個人修行ですわ', 'April 25, 2012'],
  [4, 'ESP', '小猫、ちょっと大胆、、、にゃん', 'May 23, 2012'],
  [5, 'ESP', 'ドレスブレイク、誕生秘話?', 'June 27, 2012'],
  [6, 'ESP', 'うどん、作ります', 'July 25, 2012'],
  [7, 'ESP', 'アーシア、変身します', 'August 29, 2012'],
  [8, 'OVA', 'おっぱい、実ります！', 'September 20, 2012'],
  [9, 'OVA', 'おっぱい、求めます！', 'May 21, 2013'],
  [10, 'OVA', 'おっぱい、包みます！', 'March 10, 2015'],
]);
const onePunch = listed([
  [1, 'OVA', 'ロード・トゥ・ヒーロー', 'December 4, 2015'],
  [2, 'OVA', 'OVA #01「忍び寄りすぎる影」', 'December 24, 2015'],
  [3, 'OVA', 'OVA #02「話ベタすぎる弟子」', 'January 29, 2016'],
  [4, 'OVA', 'OVA #03「こじれすぎる忍者」', 'February 24, 2016'],
  [5, 'OVA', 'OVA #04「強引すぎるバング」', 'March 25, 2016'],
  [6, 'OVA', 'OVA #05「色々ありすぎる姉妹」', 'April 22, 2016'],
  [7, 'OVA', 'OVA #06「不可能すぎる殺人事件」', 'May 27, 2016'],
  [8, 'ESP', '一撃でわかる！TVアニメ「ワンパンマン」マジ振り返り！', 'April 3, 2019'],
  [9, 'OVA', 'OVA 2 #01 「サイタマとそこそこの能力者達」', 'October 17, 2019'],
  [10, 'OVA', 'OVA 2 #02 「おっさん達と釣り」', 'November 26, 2019'],
  [11, 'OVA', 'OVA 2 #03 「ジェノスと記憶喪失」', 'December 25, 2019'],
  [12, 'OVA', 'OVA 2 #04 「ゲームとライバル達」', 'January 28, 2020'],
  [13, 'OVA', 'OVA 2 #05 「ぷりぷりプリズナーと脱獄囚人達」', 'February 27, 2020'],
  [14, 'OVA', 'OVA 2 #06 「ゾンビマン殺人事件２～吹雪の山荘と寒がり達～」', 'March 27, 2020'],
  [16, 'ESP', 'ワンパンマン キャスト＆スタッフインタビュー'],
]);
const diamond = listed([
  [1, 'ESP', 'Face', 'November 17, 2014'],
  [2, 'ESP', 'Out Run', 'January 16, 2015'],
  [3, 'ESP', 'Boys be…', 'March 17, 2015'],
  [4, 'ESP', '青道ダイアリー／カムバック／ウィンターキャンプ', 'August 15, 2016'],
  [5, 'ESP', 'Spirits／Glory', 'October 17, 2016'],
]);
/** It counts the OVA of December among the shorts that came out in the same months. */
const titan = listed([
  [1, 'ESP', 'あの日から （総集編）', 'July 6, 2013'],
  [7, 'OVA', 'イルゼの手帳', 'December 9, 2013'],
  [8, 'ESP', 'ちみキャラ劇場', 'December 18, 2013'],
  [12, 'OVA', '突然の来訪者', 'April 9, 2014'],
  [13, 'OVA', '困難', 'August 8, 2014'],
  [15, 'OVA', '悔いなき選択 (前編)', 'December 9, 2014'],
]);
const hero = listed([
  [8, 'OVA', '生き残れ! 前編', 'August 15, 2020'],
  [9, 'OVA', '生き残れ! 後編', 'August 15, 2020'],
  [13, 'OVA', 'HLB', 'June 16, 2022'],
  [14, 'OVA', '笑え! 地獄のように', 'June 16, 2022'],
  [15, 'OVA', '雄英ヒーローズ・バトル', 'October 20, 2023'],
]);

describe('specialsOfPage', () => {
  it.each([
    ['Tensei shitara Slime Datta Ken OVA', '2019', 5, slime, range(2, 6)],
    ['Nanatsu no Taizai OVA', '2015', 2, sevenSins, [2, 3]],
    ['High School DxD OVA', '2012', 2, dxd, [8, 9]],
    ['High School DxD Specials', '2012', 6, dxd, range(2, 7)],
    ['One Punch Man Specials', '2015', 6, onePunch, range(2, 7)],
    ['One Punch Man 2nd Season Specials', '2019', 6, onePunch, range(9, 14)],
    ['One Punch Man 2nd Season Commemorative Special', '2019', 1, onePunch, [8]],
    ['Diamond no Ace OVA', '2014', 3, diamond, [1, 2, 3]],
    ['Diamond no Ace: Second Season OVA', '2016', 2, diamond, [4, 5]],
    ['Shingeki no Kyojin OVA', '2013', 3, titan, [7, 12, 13]],
    ['Boku no Hero Academia: UA Heroes Battle OVA', '2023', 1, hero, [15]],
  ] as const)('%s (%s), with %i', (title, year, count, catalog, numbers) => {
    expect(specialsOfPage({ title, year, count }, catalog)).toEqual(numbers);
  });

  it('does not choose among more specials of that year than the page has', () => {
    expect(specialsOfPage({ title: 'Boku no Hero Academia OVA', year: '2022', count: 1 }, hero)).toEqual([]);
  });

  it('does not take the page for specials of other years', () => {
    expect(specialsOfPage({ title: 'Nanatsu no Taizai OVA', year: '2021', count: 1 }, sevenSins)).toEqual([]);
    expect(specialsOfPage({ title: 'Nanatsu no Taizai OVA', year: '2018', count: 2 }, sevenSins)).toEqual([]);
  });

  it('needs the year, unless the page has as many as there are', () => {
    expect(specialsOfPage({ title: 'Tensei shitara Slime Datta Ken OVA', count: 5 }, slime)).toEqual([]);
    expect(specialsOfPage({ title: 'Diamond no Ace OVA', count: 5 }, diamond)).toEqual(range(1, 5));
    // The site has the year of the first showing, and TheTVDB that of the disc
    expect(specialsOfPage({ title: 'Diamond no Ace OVA', year: '2013', count: 5 }, diamond)).toEqual(range(1, 5));
  });

  it('does not put together what came out years apart', () => {
    const recaps = listed([
      [1, 'ESP', 'Recap', 'April 3, 2019'],
      [2, 'ESP', 'Recap of the second season', 'October 5, 2025'],
    ]);
    expect(specialsOfPage({ title: 'Series Specials', year: '2019', count: 2 }, recaps)).toEqual([]);
  });

  it('leaves out what has not come out yet', () => {
    const next = listed([
      [1, 'OVA', 'First', 'March 1, 2015'],
      [2, 'OVA', 'Second', 'January 27, 2999'],
    ]);
    expect(specialsOfPage({ title: 'Series OVA', count: 1 }, next)).toEqual([1]);
  });
});

const overlord = listed([
  ...['4', '11', '18', '25'].map((day, i): Row => [i + 1, 'ESP', `ぷれぷれぷれあです - ぷれ${i + 1}「戦闘メイド」`, `August ${day}, 2015`]),
  ...['1', '8', '15', '22'].map((day, i): Row => [i + 5, 'ESP', `ぷれぷれぷれあです - ぷれ${i + 5}「戦闘メイド」`, `September ${day}, 2015`]),
  [9, 'ESP', 'ぷれぷれぷれあです - 「なざりっく最大の危機」', 'September 30, 2016'],
]);

describe('specialsOfPage, for a page with a name of its own that the site calls an OVA or a special', () => {
  it('are those that count from one as the page does', () => {
    const coleus = { title: 'Tensei shitara Slime Datta Ken: Coleus no Yume', year: '2023', count: 3, kind: 'OVA' } as const;
    expect(specialsOfPage(coleus, slime)).toEqual([10, 11, 12]);
    const pleiades = { title: 'Overlord: Ple Ple Pleiades', year: '2015', count: 8, kind: 'Especial' } as const;
    expect(specialsOfPage(pleiades, overlord)).toEqual(range(1, 8));
    // There are more of them than the page has
    expect(specialsOfPage({ ...coleus, count: 2 }, slime)).toEqual([]);
  });

  it('are not told by the year alone', () => {
    const recap = listed([[49, 'ESP', '特別総集編 第7夜', 'February 27, 2023']]);
    const last = { title: 'Shingeki no Kyojin: The Final Season - Kanketsu-hen Zenpen', year: '2023', count: 1, kind: 'Especial' } as const;
    expect(specialsOfPage(last, recap)).toEqual([]);
  });

  it('are none when the site does not call it so', () => {
    expect(specialsOfPage({ title: 'Tensei shitara Slime Datta Ken: Coleus no Yume', year: '2023', count: 3 }, slime)).toEqual([]);
  });
});

describe('specialsShownOn', () => {
  const day = (date: string) => Date.parse(`${date}T15:00:00Z`) / 1000;
  const ajin = {
    names: ['Ajin', '亜人'],
    episodes: listed([
      [1, 'ESP', '中村慎也事件', 'May 6, 2016'],
      [2, 'ESP', 'Intermission', 'October 7, 2016'],
      [3, 'ESP', '佐藤ZERO', 'April 7, 2017'],
      [4, 'ESP', 'Ajin, Part 1: Shoudou', 'November 27, 2015'],
      [5, 'ESP', 'Ajin, Part 2: Shoutotsu', 'May 6, 2016'],
      [6, 'ESP', '亜人 -衝戟-', 'September 23, 2016'],
    ]),
  };
  const titans = {
    names: ['Shingeki no Kyojin', '進撃の巨人'],
    episodes: listed([
      [13, 'OVA', '困難', 'August 8, 2014'],
      [14, 'ESP', '劇場版 「進撃の巨人」 前編～紅蓮の弓矢～', 'November 22, 2014'],
      [15, 'OVA', '悔いなき選択 (前編)', 'December 9, 2014'],
      [16, 'ESP', 'Unknown', 'January 8, 2015'],
      [17, 'OVA', '悔いなき選択 (後編)', 'April 9, 2015'],
      [20, 'OVA', 'Lost Girls: Wall Sina,Goodbye ―前編―', 'December 8, 2017'],
      [21, 'ESP', '劇場版「進撃の巨人」Season2 ～覚醒の咆哮～', 'January 13, 2018'],
      [22, 'OVA', 'Lost Girls: Wall Sina,Goodbye ―後編―', 'April 9, 2018'],
      [23, 'OVA', 'Lost in the cruel world', 'August 9, 2018'],
    ]),
  };
  const pirates = {
    names: ['One Piece', 'ワンピース'],
    episodes: listed([
      [28, 'ESP', 'ワンピース エピソード オブ メリー ～もうひとりの仲間の物語～', 'August 24, 2013'],
      [32, 'ESP', 'アドベンチャー オブ ネブランディア', 'December 19, 2015'],
      [33, 'ESP', 'ワンピースフィルムゴールド', 'July 23, 2016'],
      [34, 'ESP', 'ワンピース ～ハートオブ ゴールド～', 'July 16, 2016'],
    ]),
  };
  const geass = {
    names: ['Code Geass', 'コードギアス 反逆のルルーシュ'],
    episodes: listed([
      [36, 'ESP', 'Unknown', 'April 23, 2010'],
      [46, 'ESP', 'コードギアス 反逆のルルーシュ キセキの誕生日[バースデー] おまけFLASH', 'April 23, 2010'],
    ]),
  };
  const twoOfOneDay = { names: ['Code Geass'], episodes: listed([[36, 'ESP', 'Unknown', 'April 23, 2010'], [46, 'ESP', 'Unknown', 'April 23, 2010']]) };
  const onlyOmake = { ...geass, episodes: geass.episodes.slice(1) };
  const punch = { names: ['One Punch Man'], episodes: onePunch };

  it.each([
    ['Ajin OVA', 2, '2016-05-06', '2016-10-07', ajin, [1, 2]],
    ['One Punch Man: Road to Hero', 1, '2015-12-04', '2015-12-04', punch, [1]],
    ['Shingeki no Kyojin: Kuinaki Sentaku OVA', 2, '2014-12-09', '2015-04-09', titans, [15, 17]],
    ['Shingeki no Kyojin: Lost Girls OVA', 3, '2017-12-08', '2018-08-09', titans, [20, 22, 23]],
    ['One Piece: Adventure of Nebulandia', 1, '2015-12-19', '2015-12-19', pirates, [32]],
    ['One Piece: Heart of Gold', 1, '2016-07-16', '2016-07-16', pirates, [34]],
    // It has the name of the series, as the films do, but it is the only one of that day
    ['One Piece: Episode of Merry', 1, '2013-08-24', '2013-08-24', pirates, [28]],
    // TheTVDB also has what came as an extra of it: "おまけ" is "omake"
    ['Code Geass: Hangyaku no Lelouch - Kiseki no Birthday', 1, '2010-04-23', '2010-04-23', geass, [36]],
    ['Code Geass: Hangyaku no Lelouch - Kiseki no Birthday Omake Flash', 1, '2010-04-23', '2010-04-23', geass, [46]],
    // MyAnimeList may say the day after
    ['Tensei shitara Slime Datta Ken: Coleus no Yume', 3, '2023-11-02', '2023-11-02', { names: [], episodes: slime }, [10, 11, 12]],
  ])('%s, with %i', (title, count, first, last, series, numbers) => {
    expect(specialsShownOn({ title, count }, { first: day(first), last: day(last) }, series)).toEqual(numbers);
  });

  it('are the first ones, for a page that does not have all of them yet', () => {
    // AniList also counts the one of 2017, which has a page of its own on MyAnimeList
    const release = { first: day('2016-05-06'), last: day('2017-04-07'), episodes: 3 };
    expect(specialsShownOn({ title: 'Ajin OVA', count: 2 }, release, ajin)).toEqual([1, 2]);
    expect(specialsShownOn({ title: 'Ajin OVA', count: 2 }, { ...release, episodes: 4 }, ajin)).toEqual([]);
  });

  it.each([
    ['two came out that day', 'Code Geass: Kiseki no Birthday', 1, '2010-04-23', '2010-04-23', twoOfOneDay],
    ['only its extra is known', 'Code Geass: Kiseki no Birthday', 1, '2010-04-23', '2010-04-23', onlyOmake],
    ['none came out then', 'One Punch Man: Road to Hero', 1, '2015-12-10', '2015-12-10', punch],
    ['more came out in between', 'Ajin OVA', 2, '2015-11-27', '2017-04-07', ajin],
    ['they came out in the middle of that time', 'Ajin OVA', 1, '2017-01-01', '2017-06-30', ajin],
  ])('none when %s', (_, title, count, first, last, series) => {
    expect(specialsShownOn({ title, count }, { first: day(first), last: day(last) }, series)).toEqual([]);
  });
});

describe('findNumbersOfSpecials, for an ONA, which is as often a season', () => {
  const day = (date: string) => Date.parse(`${date}T15:00:00Z`) / 1000;
  const find = (dates: { first: number; last: number } | null, episodes = slime) =>
    findNumbersOfSpecials(
      { title: 'Tensei shitara Slime Datta Ken: Coleus no Yume', year: '2023', count: 3, kind: 'ONA' },
      { names: ['Tensei Shitara Slime Datta Ken'], episodes },
      async () => dates
    );
  const release = { first: day('2023-11-02'), last: day('2023-11-02') };

  it('are those that came out on its days', async () => {
    expect(await find(release)).toEqual([10, 11, 12]);
  });

  it('are none without the days', async () => {
    expect(await find(null)).toEqual([]);
  });

  it('are none when a season came out on them too', async () => {
    const season = catalogRun(3, 1, ['2023-11-01', '2023-11-02', '2023-11-03']);
    expect(await find(release, [...slime, ...season])).toEqual([]);
  });
});

describe('kindOfSpecials', () => {
  it.each([
    ['OVA', 3, 'OVA'],
    ['Especial', 1, 'Especial'],
    ['TV Special', 1, 'Especial'],
    // "Nanatsu no Taizai: Ensa no Edinburgh"
    ['ONA', 1, 'Especial'],
    // It may be of a season
    ['ONA', 12, 'ONA'],
    ['TV', 1, null],
    ['Filme', 1, null],
    [undefined, 1, null],
  ])('%s with %i is %s', (kind, count, expected) => {
    expect(kindOfSpecials(kind, count)).toBe(expected);
  });
});

describe('seriesNameOfSpecials', () => {
  it.each([
    ['Akatsuki no Yona OVA', 'Akatsuki no Yona'],
    ['Tensei shitara Slime Datta Ken OVA - Dublado', 'Tensei shitara Slime Datta Ken - Dublado'],
    ['Ajin Part 2 OVA', 'Ajin Part 2'],
    ['One Punch Man 2nd Season Specials', 'One Punch Man 2nd Season'],
    ['Diamond no Ace: Second Season OVA', 'Diamond no Ace: Second Season'],
    ['Code Geass (OVA)', 'Code Geass'],
  ])('%s', (title, name) => {
    expect(seriesNameOfSpecials(title)).toBe(name);
  });

  it.each(['Special A', 'Akatsuki no Yona', 'Kakkou no Iinazuke'])('%s is not a page of specials', (title) => {
    expect(seriesNameOfSpecials(title)).toBeNull();
  });
});
