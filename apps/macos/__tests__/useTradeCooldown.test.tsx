import React from 'react';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { useTradeCooldown } from '../src/hooks/useTradeCooldown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('trade cooldown countdown', () => {
  let current: ReturnType<typeof useTradeCooldown>;
  let tree: ReactTestRenderer;
  function Probe() {
    current = useTradeCooldown();
    return null;
  }
  beforeEach(() => {
    jest.useFakeTimers();
    act(() => {
      tree = renderer.create(<Probe />);
    });
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
  });

  it('counts down and explicitly reports when a retry is available', () => {
    act(() => {
      current.start({ code: 'rate_limited', retryAfterMs: 300_000 });
    });
    expect(current.seconds).toBe(300);
    act(() => jest.advanceTimersByTime(299_000));
    expect(current.seconds).toBe(1);
    act(() => jest.advanceTimersByTime(1000));
    expect(current.seconds).toBe(0);
    expect(current.message).toContain('Cooldown finished');
  });

  it('does not restart the wait when given only the remaining delay', () => {
    act(() => {
      current.start({ code: 'rate_limited', retryAfterMs: 300_000 });
    });
    act(() => jest.advanceTimersByTime(100_000));
    act(() => {
      current.start({ code: 'rate_limited', retryAfterMs: 200_000 });
    });
    expect(current.seconds).toBe(200);
    act(() => jest.advanceTimersByTime(200_000));
    expect(current.seconds).toBe(0);
    expect(current.start(new Error('Network failed'))).toBe(false);
  });

  it('expires on the next tick after the computer sleeps past the deadline', () => {
    act(() => {
      current.start({ code: 'rate_limited', retryAfterMs: 300_000 });
    });
    jest.setSystemTime(Date.now() + 3_600_000);
    act(() => jest.advanceTimersByTime(1000));
    expect(current.seconds).toBe(0);
    expect(current.message).toContain('Cooldown finished');
  });

  it('shows a cached quote with age and runs the latest check only once', () => {
    const old = jest.fn(),
      latest = jest.fn();
    const error = {
      code: 'rate_limited',
      retryAfterMs: 3000,
      cachedPrice: { amount: 145, currency: 'divine', at: Date.now() - 42000 },
    };
    act(() => {
      current.start(error, old);
      current.start(error, latest);
    });
    expect(current.message).toContain('145 divine · 42s ago');
    act(() => jest.advanceTimersByTime(2000));
    expect(current.message).toContain('Refreshing in 1s');
    expect(latest).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(6000));
    expect(latest).toHaveBeenCalledTimes(1);
    expect(old).not.toHaveBeenCalled();
  });
  it('discards queued checks when context changes or the view goes away', () => {
    const retry = jest.fn();
    const error = { code: 'rate_limited', retryAfterMs: 3000 };
    act(() => {
      current.start(error, retry);
    });
    act(() => current.reset());
    act(() => jest.advanceTimersByTime(4000));
    expect(current.seconds).toBe(0);
    act(() => {
      current.start(error, retry);
    });
    act(() => tree.unmount());
    act(() => jest.advanceTimersByTime(4000));
    expect(retry).not.toHaveBeenCalled();
  });
});
