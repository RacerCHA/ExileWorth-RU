import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginUpdates, type UpdateResult } from '../src/pluginUpdates';

describe('Decky GitHub updates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key),
      setItem: (key: string, value: string) => saved.set(key, value),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('only checks once a day when reopened, downloads strictly on request', async () => {
    const invoke = vi.fn(async (download: boolean): Promise<UpdateResult> =>
      download
        ? { status: 'ready', file: 'CHApoe-Overlay-0.5.0-Decky.zip', message: 'ok' }
        : { status: 'available', message: 'new' },
    );
    const initial = new PluginUpdates('0.4.1', invoke);
    await Promise.all([initial.run(false), initial.run(false), initial.run(true)]);
    expect(invoke.mock.calls).toEqual([[false]]);
    const reopened = new PluginUpdates('0.4.1', invoke);
    expect(reopened.snapshot().result?.status).toBe('available');
    await reopened.run(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(86400000);
    await reopened.run(false);
    await reopened.run(true);
    expect(invoke.mock.calls).toEqual([[false], [false], [true]]);
    expect(reopened.snapshot().result?.status).toBe('ready');
    expect(new PluginUpdates('0.5.0', invoke).snapshot().result).toBeUndefined();
  });
  it('respects disabled automatic checks across upgrades and recovers after failure', async () => {
    const invoke = vi.fn(async (): Promise<UpdateResult> => {
      throw Error('offline');
    });
    const first = new PluginUpdates('0.4.1', invoke);
    first.automatic(false);
    const next = new PluginUpdates('0.4.2', invoke);
    await next.run(false);
    expect(invoke).not.toHaveBeenCalled();
    await next.run(true);
    expect(next.snapshot().result?.status).toBe('error');
    next.automatic(true);
    await next.run(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3600000);
    await next.run(false);
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
