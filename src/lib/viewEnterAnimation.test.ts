import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'index.css'), 'utf8');

function ruleBody(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} not found in index.css`);
  return css.slice(start, css.indexOf('}', start));
}

describe('page enter animation (.anisync-view-enter)', () => {
  // The anime and episode pages wrap everything in this class. A transform kept after the
  // animation (fill-mode both/forwards keeps translateY(0)) makes the wrapper the containing block
  // of every position:fixed descendant, so a dialog such as the interactive torrent search opened
  // at the bottom of the whole page instead of the screen (Android, where motion is not reduced).
  it('leaves no transform behind once it ends', () => {
    const body = ruleBody('.anisync-view-enter');
    const animation = /animation:\s*([^;]+);/.exec(body)?.[1] ?? '';
    expect(animation).toContain('anisync-view-enter');
    expect(animation).not.toMatch(/\b(?:both|forwards)\b/);
  });
});
