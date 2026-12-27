import { describe, expect, it } from 'vitest';
import { relevanceOf } from './nameRelevance.ts';

describe('relevanceOf: how much a work has to do with what was typed', () => {
  it.each([
    // It is a name of the work
    ['monster', ['Monster'], 3],
    ['ataque dos titas', ['Attack on Titan', 'Ataque dos Titãs'], 3],
    ['hunter x hunter', ['Hunter × Hunter (2011)'], 3],
    ['dandadan', ['DAN DA DAN'], 3],
    ['cavaleiros do zodiaco', ['Os Cavaleiros do Zodíaco'], 3],
    ['kaguya sama', ['Kaguya-sama!'], 3],
    ['進撃の巨人', ['Attack on Titan', '進撃の巨人'], 3],
    // A name begins with it
    ['monster', ['Monster Musume'], 2],
    ['hora de aventura', ['Hora de Aventura com Fionna e Cake'], 2],
    ['dandadan', ['Dan Da Dan: Evil Eye'], 2],
    // A name has all of its words, and the last one may still be being typed
    ['monster', ['Pokémon', 'Pocket Monsters'], 1],
    ['missão yozakura', ['A Missão da Família Yozakura'], 1],
    ['shingeki no kyo', ['Shingeki no Kyojin'], 1],
    // The same with a slip, as TheTVDB finds them
    ['narto', ['Naruto'], 0.75],
    ['shingeki no kiojin', ['Shingeki no Kyojin'], 0.75],
    ['narto', ['Naruto Shippuuden'], 0.5],
    ['narto', ['Boruto: Naruto Next Generations'], 0.25],
    // Something else
    ['hunter x hunter', ['Shrek'], 0],
    ['hunter x hunter', ['City Hunter'], 0],
    ['gate', ['Agate'], 0],
    ['monster', [], 0],
    ['!!!', ['K-On!!!'], 0],
  ])('"%s" for %j: %s', (text, names, level) => {
    expect(relevanceOf(text, names)).toBe(level);
  });
});
