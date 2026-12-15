import { useCallback, useEffect, useRef, useState } from 'react';

type Wait = {
  until: number;
  cachedPrice?: { amount: number; currency: string; at: number } | undefined;
};

// One pending retry per view. Replacing the item or unmounting cancels it.
export function useTradeCooldown() {
  const [wait, setWait] = useState<Wait>({ until: 0 });
  const [now, setNow] = useState(Date.now);
  const retry = useRef<(() => void) | undefined>(undefined);
  const reset = useCallback(() => {
    retry.current = undefined;
    setWait({ until: 0 });
  }, []);
  const { until, cachedPrice } = wait;
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (!until) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= until) {
        clearInterval(timer);
        const next = retry.current;
        retry.current = undefined;
        next?.();
      }
    };
    const timer = setInterval(tick, 1000);
    if (until <= Date.now()) tick();
    return () => clearInterval(timer);
  }, [until]);
  const start = useCallback((cause: unknown, onReady?: () => void) => {
    const error = cause as {
      code?: string;
      retryAfterMs?: number;
      cachedPrice?: Wait['cachedPrice'];
    } | null;
    if (
      error?.code !== 'rate_limited' ||
      !Number.isFinite(error.retryAfterMs) ||
      !(error.retryAfterMs! > 0)
    )
      return false;
    const time = Date.now();
    retry.current = onReady;
    setNow(time);
    setWait((current) => ({
      until: Math.max(current.until, time + error.retryAfterMs!),
      cachedPrice: error.cachedPrice,
    }));
    return true;
  }, []);
  const age = cachedPrice ? Math.floor((now - cachedPrice.at) / 1000) : 0;
  const cached =
    cachedPrice && age >= 0 && age < 300
      ? `Cached · ${cachedPrice.amount} ${cachedPrice.currency} · ${age}s ago. `
      : '';
  return {
    seconds,
    start,
    reset,
    message: !until
      ? null
      : seconds > 0
        ? cached +
          (retry.current
            ? `Refreshing in ${seconds}s…`
            : `Trade API cooldown · ${seconds}s remaining.`)
        : 'Cooldown finished. Search again when ready.',
  };
}
