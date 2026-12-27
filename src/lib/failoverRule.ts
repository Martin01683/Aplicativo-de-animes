/**
 * A regra única de troca automática de servidor (failover), a mesma em todo o app: a página do
 * episódio e o player Web (desktop e celular), o download e o player nativo Android. O Android a
 * segue em `ServerFailoverRule.java`; os casos de `failoverRule.test.ts` (os escritos à mão e
 * centenas gerados, que cobrem cada critério) são gravados em
 * `android/app/src/test/resources/server-failover-cases.json` com a tabela de provedores, o prazo e
 * o aviso, e o teste Java confere que as duas dão a mesma ordem. `failoverRuleGuard.test.ts` barra
 * uma segunda regra: ordenar servidores por qualidade ou provedor fora destes dois arquivos.
 *
 * Quando um servidor falha (o link não carrega, o vídeo não toca ou o download falha), os outros
 * servidores do episódio são tentados nesta ordem:
 *  1. Ficam de fora os que já falharam neste episódio. Torrent só entra com a opção "Permitir
 *     troca de HTTP para Torrent" ligada, e sempre depois de todos os servidores HTTP.
 *  2. Os que não falharam há pouco vêm antes dos marcados como indisponíveis.
 *  3. O mesmo áudio: o do servidor que falhou (no download, o áudio escolhido). Dublado continua
 *     dublado e legendado continua legendado; um servidor com vários áudios serve para os dois.
 *  4. A melhor resolução: sem limite, a maior; com limite (a qualidade escolhida no download), a
 *     igual, depois a mais próxima abaixo, depois a mais próxima acima. Desconhecida fica por último.
 *  5. O provedor mais confiável (`failoverProviderPriority`).
 *  6. A ordem da lista de servidores.
 *
 * Na reprodução, os servidores HTTP são consultados ao mesmo tempo para saber a resolução real;
 * a escolha espera as respostas por até `FAILOVER_PROBE_DEADLINE_MS` (passado esse tempo fica com o
 * melhor que já respondeu, ou com o primeiro que responder). Quando nenhum servidor sobra, a
 * reprodução faz uma única rodada nova com os links renovados antes de mostrar o erro.
 */

import type { PlayerProviderKind } from './types.ts';

export type FailoverAudio = 'DUB' | 'LEG' | 'MULTI' | 'OTHER';

/** What is known about a server when choosing where to go after a failure. */
export interface FailoverCandidate {
  nume: string;
  providerKind: string;
  /** The server has its own direct video link: it counts as the "direct" provider. */
  directLink?: boolean;
  torrent?: boolean;
  audio: FailoverAudio;
  /** The best resolution known: checked now or measured earlier by the player; 0 when unknown. */
  height: number;
  /** Failed a short while ago (outside this episode's failed list): tried after the others. */
  unavailable?: boolean;
}

export interface FailoverRuleOptions {
  /** Servers that already failed in this episode (the one that just failed included). */
  failed?: Iterable<string> | null;
  /** The audio to keep: the failed server's, or the one chosen for a download. */
  preferredAudio?: FailoverAudio | null;
  /** The "Permitir troca de HTTP para Torrent" option. */
  allowTorrent?: boolean;
  /** The quality chosen for a download (in lines); none means the highest. */
  maxQualityHeight?: number | null;
}

/** Hard limit for the parallel check of the servers during playback failover. */
export const FAILOVER_PROBE_DEADLINE_MS = 16_000;

/**
 * How reliable each provider is (higher is tried first on a tie). Every provider kind of the app
 * must have one: a new kind does not compile until it gets its place here and in the Java rule.
 */
export const FAILOVER_PROVIDER_PRIORITY: Readonly<Record<PlayerProviderKind, number>> = {
  direct: 8,
  torrent: 7,
  hinatasoul: 6,
  kojima: 5,
  zuplay: 4,
  abyss: 4,
  vidstreaming: 3,
  playerjs: 2,
  blogger: 1,
  other: 1,
};

/** Tie-break between servers of the same audio and resolution: the most reliable provider first. */
export function failoverProviderPriority(providerKind: string, directLink = false): number {
  if (directLink) return FAILOVER_PROVIDER_PRIORITY.direct;
  return Object.hasOwn(FAILOVER_PROVIDER_PRIORITY, providerKind)
    ? FAILOVER_PROVIDER_PRIORITY[providerKind as PlayerProviderKind]
    : 0;
}

/**
 * Sort key for a resolution (lower is tried first). Without a cap the highest one wins; with a
 * cap, the exact match, then the closest lower one, then the closest higher one. Unknown goes last.
 */
export function failoverQualityKey(height: number, maxQualityHeight?: number | null): number {
  if (!Number.isFinite(height) || height <= 0) return Number.MAX_SAFE_INTEGER;
  const cap =
    typeof maxQualityHeight === 'number' && Number.isFinite(maxQualityHeight) && maxQualityHeight > 0
      ? maxQualityHeight
      : null;
  if (cap === null) return -height;
  if (height <= cap) return cap - height;
  return 100_000 + (height - cap);
}

/**
 * Which of two resolutions the rule tries first (negative: `a`), by `failoverQualityKey`. For
 * choosing a resolution anywhere else (the best a server offers, a stream of a download) so the
 * whole app ranks resolutions the same way.
 */
export function compareFailoverHeights(a: number, b: number, maxQualityHeight?: number | null): number {
  const ka = failoverQualityKey(a, maxQualityHeight);
  const kb = failoverQualityKey(b, maxQualityHeight);
  return ka === kb ? 0 : ka < kb ? -1 : 1;
}

/** True when the server keeps the audio asked for (a multi-audio server keeps either). */
export function failoverAudioMatches(audio: FailoverAudio, preferred?: FailoverAudio | null): boolean {
  if (preferred !== 'DUB' && preferred !== 'LEG') return false;
  return audio === preferred || audio === 'MULTI';
}

/** The candidates that may be tried, in the order the rule tries them. */
export function rankFailoverCandidates<T extends FailoverCandidate>(
  candidates: readonly T[],
  options: FailoverRuleOptions = {}
): T[] {
  const failed = new Set(options.failed ?? []);
  const allowTorrent = Boolean(options.allowTorrent);
  return candidates
    .map((candidate, orderIndex) => ({ candidate, orderIndex }))
    .filter(({ candidate }) => !failed.has(candidate.nume) && (allowTorrent || !candidate.torrent))
    .map(({ candidate, orderIndex }) => ({
      candidate,
      orderIndex,
      torrent: candidate.torrent ? 1 : 0,
      unavailable: candidate.unavailable ? 1 : 0,
      audio: failoverAudioMatches(candidate.audio, options.preferredAudio) ? 1 : 0,
      quality: failoverQualityKey(candidate.height, options.maxQualityHeight),
      provider: failoverProviderPriority(candidate.providerKind, candidate.directLink),
    }))
    .sort(
      (a, b) =>
        a.torrent - b.torrent ||
        a.unavailable - b.unavailable ||
        b.audio - a.audio ||
        a.quality - b.quality ||
        b.provider - a.provider ||
        a.orderIndex - b.orderIndex
    )
    .map(({ candidate }) => candidate);
}

/** The message shown when the player switched servers by itself. */
export function formatFailoverNotice(serverLabel: string, qualityLabel?: string | null): string {
  return `Falha no servidor — trocado para ${serverLabel}${qualityLabel ? ` (${qualityLabel})` : ''}`;
}

/**
 * Runs the checks of the servers at once and returns what came back: everything, or, after
 * `deadlineMs`, what had answered (waiting for the first success when nothing succeeded yet).
 * Results not back in time are left out.
 */
export function settleFailoverProbes<T>(
  probes: ReadonlyArray<() => Promise<T>>,
  isSuccess: (result: T) => boolean,
  deadlineMs: number = FAILOVER_PROBE_DEADLINE_MS
): Promise<T[]> {
  return new Promise((resolve) => {
    const results: T[] = [];
    let pending = probes.length;
    let deadlinePassed = false;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer !== null) clearTimeout(timer);
      resolve(results.slice());
    };
    if (pending === 0) {
      finish();
      return;
    }
    timer = setTimeout(() => {
      deadlinePassed = true;
      if (results.some(isSuccess)) finish();
    }, deadlineMs);
    for (const probe of probes) {
      let started: Promise<T>;
      try {
        started = probe();
      } catch (err) {
        started = Promise.reject(err);
      }
      started
        .then((result) => {
          if (done) return;
          results.push(result);
          if (deadlinePassed && isSuccess(result)) finish();
        })
        .catch(() => {
          // A check that throws counts as a failed server.
        })
        .finally(() => {
          pending -= 1;
          if (pending === 0) finish();
        });
    }
  });
}
