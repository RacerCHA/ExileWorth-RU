import { expect, it, vi } from 'vitest';
import { Runtime } from '../src/runtime';

const api = vi.hoisted(() => ({
  copy: vi.fn(),
  draw: vi.fn(async () => true),
  fetch: vi.fn(async () => new Response('{}', { status: 503 })),
}));
vi.mock('@decky/api', () => ({
  callable: (name: string) => {
    if (name === 'capture_item') return api.copy;
    if (name === 'show_hud') return api.draw;
    return async () => true;
  },
  fetchNoCors: api.fetch,
}));
vi.mock('@decky/ui', () => ({}));

it('draws a pad capture without automatic trade and retains explicit compare', async () => {
  const runtime = new Runtime();
  const compare = vi.spyOn(runtime, 'compare');
  const currency = 'Item Class: Currency\nRarity: Currency\n';
  try {
    expect(runtime.config.auto).toBe(true);
    for (const name of ['Exalted Orb', 'Unlisted currency']) {
      api.copy.mockResolvedValueOnce({
        ok: true,
        text: currency + name + '\n--------\nStack Size: 4/20',
      });
      await runtime.capture('pad');
      expect(runtime.view.item?.estimate).toMatchObject({
        exchangeOnly: true,
        quantity: 4,
      });
    }
    expect(api.draw).toHaveBeenCalledTimes(2);
    expect(compare).not.toHaveBeenCalled();
    expect(api.fetch).not.toHaveBeenCalled();
    await runtime.compare();
    expect(api.fetch).toHaveBeenCalled();
  } finally {
    runtime.dispose();
  }
});
