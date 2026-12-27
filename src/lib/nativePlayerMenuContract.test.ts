import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Static guard: the Android side and the TypeScript contract use the same names.
const root = resolve(__dirname, '../..');
const javaDir = resolve(root, 'android/app/src/main/java/com/topanimes/player');
const read = (path: string) => readFileSync(path, 'utf8');

const pluginJava = read(resolve(javaDir, 'NativeVlcPlayerPlugin.java'));
const activityJava = read(resolve(javaDir, 'VlcPlayerActivity.java'));
const modelJava = read(resolve(javaDir, 'PlayerMenuModel.java'));
const snapshotJava = read(resolve(javaDir, 'PlayerMenuSnapshot.java'));
const typesTs = read(resolve(root, 'src/lib/nativePlayerMenu.ts'));
const bridgeTs = read(resolve(root, 'src/lib/nativeVlcPlayer.ts'));
const appTsx = read(resolve(root, 'src/App.tsx'));

function collect(source: string, pattern: RegExp): string[] {
  return Array.from(new Set(Array.from(source.matchAll(pattern), (m) => m[1])));
}

/** Keys Java writes into a JSON object: put("key", ...). */
function keysWritten(source: string): string[] {
  return collect(source, /\bput\("([A-Za-z]+)"/g);
}

/** Keys Java reads: opt*("key"), get*("key"), isNull("key") and the text/number helpers. */
function keysRead(source: string): string[] {
  return collect(
    source,
    /\b(?:opt[A-Za-z]*|get[A-Za-z]*|isNull|text|number)\((?:[a-z]+,\s*)?"([A-Za-z]+)"/g
  );
}

/**
 * Text of the method declared with this signature, up to its closing brace; with paramsContain,
 * the first overload whose parameters contain it.
 */
function methodBody(source: string, signature: string, paramsContain = ''): string {
  const lines = source.split('\n');
  let offset = 0;
  let start = -1;
  for (const line of lines) {
    const at = line.indexOf(signature);
    if (at >= 0 && /^\s*(?:(?:private|public|protected|static|final|synchronized)\s+)+[\w<>[\], .]+\s+$/.test(line.slice(0, at))) {
      const declaration = offset + at;
      if (source.slice(declaration, source.indexOf(')', declaration)).includes(paramsContain)) {
        start = declaration;
        break;
      }
    }
    offset += line.length + 1;
  }
  if (start < 0) throw new Error(`no declaration for ${signature}`);
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unclosed method ${signature}`);
}

describe('native player menu contract', () => {
  it('uses the same event and method names on both sides', () => {
    expect(pluginJava).toContain('notifyListeners("menuState"');
    expect(pluginJava).toMatch(/@PluginMethod\s+public void updateMenuModel\(PluginCall call\)/);
    expect(bridgeTs).toContain("'menuState'");
    expect(bridgeTs).toContain('updateMenuModel(');
  });

  it('every state key written by Java exists in NativeMenuState', () => {
    const keys = keysWritten(snapshotJava);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect(typesTs, key).toMatch(new RegExp(`\\b${key}\\??:`));
  });

  it('every model key read by Java exists in the model types', () => {
    const keys = keysRead(modelJava);
    expect(keys.length).toBeGreaterThan(50);
    for (const key of keys) expect(typesTs, key).toMatch(new RegExp(`\\b${key}\\??:|'${key}'`));
  });

  it('clears the pending menu selection on failover and on episode change', () => {
    expect(
      methodBody(activityJava, 'triggerBestServerFailover(', 'String preferredAudioTag')
    ).toContain('clearMenuPendingSelection();');
    // A failure during playback still prefers the audio of the server that was playing.
    expect(methodBody(activityJava, 'triggerBestServerFailover(')).toContain(
      'triggerBestServerFailover(candidates, resumePositionMs, inferServerAudioTag(selectedServerNume));'
    );
    expect(
      methodBody(activityJava, 'loadEpisodeInFullscreen(String rawTargetUrl, boolean saveOutgoingProgress)')
    ).toContain('clearMenuPendingSelection();');
  });

  it('starts the menu bridge in App', () => {
    expect(appTsx).toContain('startNativePlayerMenuBridge(');
  });
});
