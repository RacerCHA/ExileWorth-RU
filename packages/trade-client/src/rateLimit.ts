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

export class RateLimitPolicy {
  private windows = new Map<
    string,
    { rules: RateLimitRule[]; state: RateLimitState[]; at: number }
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
      this.windows.set(name, {
        rules: rules.length ? rules : (prior?.rules ?? []),
        state: state.length ? state : (prior?.state ?? []),
        at: state.length ? this.now() : (prior?.at ?? 0),
      });
      for (const entry of state) {
        if (entry.restrictedForSeconds > 0)
          this.blockUntil(this.now() + entry.restrictedForSeconds * 1000);
      }
    }
  }

  blockUntil(timestampMs: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, timestampMs);
  }

  retryAfterMs(reserve = 0): number {
    let deadline = this.blockedUntil;
    for (const { rules, state, at } of this.windows.values()) {
      for (const rule of rules) {
        const entry = state.find((s) => s.periodSeconds === rule.periodSeconds);
        if (entry && entry.hits + reserve >= rule.maxHits)
          deadline = Math.max(deadline, at + rule.periodSeconds * 1000);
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
      const wait = Math.max(
        policy.retryAfterMs(),
        Number.isFinite(delay) && delay > 0 ? delay * 1000 : date > 0 ? date : 60000,
      );
      policy.blockUntil(this.now() + wait);
      if (!name) this.blockedUntil = Math.max(this.blockedUntil, this.now() + wait);
    }
    return policy;
  }
}
