import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatPlayerSpeedToast,
  PLAYER_SPEED_COLUMNS,
  PLAYER_SPEED_OPTIONS,
  stepPlayerSpeed,
} from './playerSpeeds';

describe('player speeds', () => {
  it('go from 0.25× to 10×, the list of the user script, in four columns', () => {
    expect(PLAYER_SPEED_OPTIONS).toEqual([
      0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(PLAYER_SPEED_COLUMNS).toBe(4);
  });

  it('step through the list and stop at the ends', () => {
    expect(stepPlayerSpeed(1, 1)).toBe(1.25);
    expect(stepPlayerSpeed(1, -1)).toBe(0.75);
    expect(stepPlayerSpeed(4, 1)).toBe(5);
    expect(stepPlayerSpeed(10, 1)).toBe(10);
    expect(stepPlayerSpeed(0.25, -1)).toBe(0.25);
  });

  it('step from a speed outside the list to its neighbours', () => {
    expect(stepPlayerSpeed(2.2, 1)).toBe(2.5);
    expect(stepPlayerSpeed(2.2, -1)).toBe(2);
    expect(stepPlayerSpeed(12, -1)).toBe(10);
    expect(stepPlayerSpeed(0.1, 1)).toBe(0.25);
  });

  it('call 1× "Normal" in the toast', () => {
    expect(formatPlayerSpeedToast(1)).toBe('Normal');
    expect(formatPlayerSpeedToast(1.5)).toBe('1.5×');
    expect(formatPlayerSpeedToast(10)).toBe('10×');
  });

  it('are the same in the Android player', () => {
    const java = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'android/app/src/main/java/com/topanimes/player/PlayerSpeeds.java',
      ),
      'utf8',
    );
    const body = /OPTIONS\s*=\s*(?:new float\[\]\s*)?\{([^}]*)\}/.exec(java)?.[1] ?? '';
    const values = body
      .split(',')
      .map((v) => v.trim().replace(/f$/i, ''))
      .filter((v) => v !== '')
      .map(Number);
    expect(values).toEqual([...PLAYER_SPEED_OPTIONS]);
    expect(java).toMatch(/COLUMNS\s*=\s*4\b/);
  });
});
