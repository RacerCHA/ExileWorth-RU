/**
 * Rate limiting driven entirely by GGG's response headers.
 *
 *   x-rate-limit-ip:       "5:10:60,15:60:300"   maxHits:periodSec:restrictSec
 *   x-rate-limit-ip-state: "1:10:0,1:60:0"       hits:periodSec:restrictedForSec
 *
 * Limits are dynamic and may change at any time, so nothing here is
 * hard-coded: we read the policy back off every response and refuse to send a
 * request that the most recent state says would breach a rule.
 */

export interface RateLimitRule {
  readonly maxHits: number;
  readonly periodSeconds: number;
  readonly restrictionSeconds: number;
}

export interface RateLimitState {
  readonly hits: number;
  readonly periodSeconds: number;
  readonly restrictedForSeconds: number;
}

export function parseRules(header: string | null): RateLimitRule[] {
  if (header === null || header.trim() === '') return [];
  return header
    .split(',')
    .map((part) => part.split(':').map(Number))
    .filter((parts) => parts.length === 3 && parts.every((n) => Number.isFinite(n)))
    .map(([maxHits, periodSeconds, restrictionSeconds]) => ({
      maxHits: maxHits as number,
      periodSeconds: periodSeconds as number,
      restrictionSeconds: restrictionSeconds as number,
    }));
}

export function parseState(header: string | null): RateLimitState[] {
  if (header === null || header.trim() === '') return [];
  return header
    .split(',')
    .map((part) => part.split(':').map(Number))
    .filter((parts) => parts.length === 3 && parts.every((n) => Number.isFinite(n)))
    .map(([hits, periodSeconds, restrictedForSeconds]) => ({
      hits: hits as number,
      periodSeconds: periodSeconds as number,
      restrictedForSeconds: restrictedForSeconds as number,
    }));
}

type Headers = { get(name: string): string | null };

interface ObservedWindow extends RateLimitState {
  readonly batches: { hits: number; at: number }[];
}

// The state reports the size of the rolling window, not its start. Each
// response accounts for at least one new hit. Retain the newest observed
// hits that can still fit and date unseen traffic at the time we learned
// about it. This errs on the safe side for traffic from other programs.
function observeWindow(
  state: RateLimitState,
  previous: ObservedWindow | undefined,
  now: number,
): ObservedWindow {
  let remaining = state.hits;
  const batches: ObservedWindow['batches'] = [];
  const history = previous?.batches ?? [];
  for (let i = history.length - 1; i >= 0 && remaining > 1; --i) {
    const batch = history[i]!;
    if (batch.at + state.periodSeconds * 1000 <= now) break;
    const hits = Math.min(remaining - 1, batch.hits);
    batches.push({ at: batch.at, hits });
    remaining -= hits;
  }
  batches.reverse();
  if (remaining > 0) batches.push({ hits: remaining, at: now });
  return { ...state, batches };
}

export class RateLimitPolicy {
  private windows = new Map<
    string,
    { rules: RateLimitRule[]; state: ObservedWindow[] }
  >();
  private blockedUntil = 0;
  constructor(private readonly now: () => number = Date.now) {}

  update(headers: Headers): void {
    const names = new Set([
      'ip',
      'account',
      'client',
      ...(headers.get('x-rate-limit-rules') ?? '')
        .toLowerCase()
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ]);
    for (const name of names) {
      const key = 'x-rate-limit-' + name;
      const rules = parseRules(headers.get(key));
      const state = parseState(headers.get(key + '-state'));
      if (!state.length && !rules.length) continue;
      const prior = this.windows.get(name);
      const now = this.now();
      this.windows.set(name, {
        rules: rules.length ? rules : (prior?.rules ?? []),
        state: state.length
          ? state.map((entry) =>
              observeWindow(
                entry,
                prior?.state.find((s) => s.periodSeconds === entry.periodSeconds),
                now,
              ),
            )
          : (prior?.state ?? []),
      });
      for (const entry of state) {
        if (entry.restrictedForSeconds > 0)
          this.blockUntil(now + entry.restrictedForSeconds * 1000);
      }
    }
  }

  blockUntil(timestampMs: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, timestampMs);
  }

  serverRetryAfterMs(): number {
    return Math.max(0, this.blockedUntil - this.now());
  }

  retryAfterMs(reserve = 0): number {
    let deadline = this.blockedUntil;
    for (const { rules, state } of this.windows.values()) {
      for (const rule of rules) {
        const entry = state.find((s) => s.periodSeconds === rule.periodSeconds);
        // An explicitly restricted rule has a server-provided deadline. A
        // different, exhausted rule may still require an additional pause.
        if (!entry || entry.restrictedForSeconds > 0) continue;
        let needed = Math.min(entry.hits, entry.hits + reserve - rule.maxHits + 1);
        if (needed <= 0) continue;
        for (const batch of entry.batches) {
          needed -= batch.hits;
          if (needed <= 0) {
            deadline = Math.max(deadline, batch.at + rule.periodSeconds * 1000);
            break;
          }
        }
      }
    }
    return Math.max(0, deadline - this.now());
  }

  get isBlocked(): boolean {
    return this.retryAfterMs() > 0;
  }
}

// Both games can be subject to the same IP policy. Only share rate information,
// never query results. A response without a policy name cannot prove independence.
export class TradeLimits {
  private named = new Map<string, RateLimitPolicy>();
  private blockedUntil = 0;
  private readonly interactive: Array<() => Promise<void>> = [];
  private readonly background: Array<() => Promise<void>> = [];
  private running = false;
  constructor(private readonly now: () => number = Date.now) {}

  remaining() {
    return Math.max(0, this.blockedUntil - this.now());
  }

  pauseUntil(deadline: number) {
    if (Number.isFinite(deadline))
      this.blockedUntil = Math.max(this.blockedUntil, deadline);
  }

  private optional?: AbortController | undefined;
  interruptBackground() {
    this.optional?.abort();
  }

  // Recheck capacity after the preceding request has supplied its headers.
  schedule<T>(
    send: () => Promise<T>,
    background = false,
    controller?: AbortController,
  ): Promise<T> {
    if (!background) this.interruptBackground();
    return new Promise((resolve, reject) => {
      const queue = background ? this.background : this.interactive;
      queue.push(async () => {
        this.optional = controller;
        try {
          resolve(await send());
        } catch (error) {
          reject(error);
        } finally {
          this.optional = undefined;
        }
      });
      if (!this.running) {
        this.running = true;
        void Promise.resolve().then(() => this.drain());
      }
    });
  }

  private async drain() {
    for (;;) {
      const next = this.interactive.shift() ?? this.background.shift();
      if (!next) {
        this.running = false;
        return;
      }
      await next();
    }
  }

  observe(headers: Headers, fallback: RateLimitPolicy, limited: boolean) {
    const name = headers.get('x-rate-limit-policy')?.trim();
    let policy = fallback;
    if (name) {
      policy = this.named.get(name) ?? new RateLimitPolicy(this.now);
      this.named.set(name, policy);
    }
    policy.update(headers);
    if (limited) {
      const raw = headers.get('retry-after');
      const delay = Number(raw);
      const date = raw && !Number.isFinite(delay) ? Date.parse(raw) - this.now() : 0;
      const wait =
        Math.max(
          policy.serverRetryAfterMs(),
          Number.isFinite(delay) && delay > 0 ? delay * 1000 : date > 0 ? date : 0,
        ) || 60_000;
      policy.blockUntil(this.now() + wait);
      if (!name) this.pauseUntil(this.now() + wait);
    }
    return policy;
  }
}
