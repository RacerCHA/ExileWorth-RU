export type UpdateResult = {
  status: 'current' | 'available' | 'ready' | 'error';
  message: string;
  file?: string;
};
type UpdateState = {
  auto: boolean;
  busy?: 'check' | 'download';
  result?: UpdateResult;
};

const key = 'chapoe.deck.updates.v1';
const day = 86400000;
export class PluginUpdates {
  private state: UpdateState = { auto: true };
  private listeners = new Set<() => void>();
  private next = 0;

  constructor(
    private readonly version: string,
    private readonly invoke: (download: boolean) => Promise<UpdateResult>,
  ) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
      if (saved.auto === false) this.state.auto = false;
      if (
        saved.version === version &&
        saved.next > Date.now() &&
        saved.next <= Date.now() + day &&
        ['current', 'available', 'ready', 'error'].includes(saved.result?.status) &&
        typeof saved.result.message === 'string' &&
        saved.result.message.length < 180 &&
        (!saved.result.file ||
          /^CHApoe-Overlay-[0-9.]+-Decky\.zip$/.test(saved.result.file))
      ) {
        this.next = saved.next;
        this.state.result = saved.result;
      }
    } catch {
      // The session-only mode still debounces opening the menu repeatedly.
    }
  }

  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private update(next: UpdateState) {
    this.state = next;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: this.version,
          next: this.next,
          auto: next.auto,
          result: next.result,
        }),
      );
    } catch {
      // Session only.
    }
    for (const fn of this.listeners) fn();
  }

  automatic(auto: boolean) {
    this.update({ ...this.state, auto });
  }

  // Opening the menu can only check availability. Only the button downloads,
  // and a ZIP import still requires the user's confirmation in Decky.
  async run(download: boolean) {
    if (this.state.busy || (!download && (!this.state.auto || Date.now() < this.next)))
      return;
    this.update({ ...this.state, busy: download ? 'download' : 'check' });
    let result: UpdateResult;
    try {
      result = await this.invoke(download);
    } catch {
      result = {
        status: 'error',
        message: 'Служба обновлений недоступна. Повторите позже.',
      };
    }
    this.next = Date.now() + (result.status === 'error' ? 3600000 : day);
    this.update({ auto: this.state.auto, result });
  }
}
