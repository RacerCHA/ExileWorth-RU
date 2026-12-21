import {
  addEventListener,
  callable,
  removeEventListener,
  toaster,
  type ToastNotification,
} from '@decky/api';
import { Navigation, Router } from '@decky/ui';
import {
  Trigger,
  fromSteam,
  panel,
  settings,
  type Pad,
  type Settings,
  type View,
} from './panel';
import {
  cancelTrade,
  checkTrade,
  craftItem,
  defaultLeague,
  estimateItem,
  leagues,
} from './pricing';

type Capture = { ok: boolean; text?: string; code: string; message: string };
const copyItem = callable<[], Capture>('capture_item');
const clipboardItem = callable<[], Capture>('clipboard_item');
const checkStatus = callable<[], Capture>('capture_status');
const draw = callable<[data: ReturnType<typeof panel>], boolean>('show_hud');
const clear = callable<[], void>('hide_hud');
const openPad = callable<[], boolean>('start_pad');
const closePad = callable<[], void>('stop_pad');
const POE2 = 2694490;
const STORAGE = 'chapoe.deck.settings.v1';
const initial: View = { status: '', warning: false };
type Cleanup = () => void;

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : 'Не удалось получить данные.';
}
function read() {
  try {
    return settings(localStorage.getItem(STORAGE), leagues, defaultLeague);
  } catch {
    return settings(null, leagues, defaultLeague);
  }
}
function insideMenu() {
  try {
    return (
      (
        window.SteamUIStore ?? Router
      )?.ActiveWindowInstance?.MenuStore?.IsAnySideMenuVisible() ?? false
    );
  } catch {
    return false;
  }
}
function activeApp() {
  try {
    const store = window.SteamUIStore ?? Router;
    const id = store?.MainRunningAppID ?? store?.MainRunningApp?.appid;
    if (id) return Number(id) === POE2;
    return store?.RunningApps?.some((app) => Number(app.appid) === POE2);
  } catch {
    return;
  }
}

export class Runtime {
  config = read();
  view: View = initial;
  craft?:
    (Partial<Awaited<ReturnType<typeof craftItem>>> & { reason: string }) | undefined;
  diagnostic = '';
  pad = 'Запустите Path of Exile 2';
  visible = false;
  active = false;
  private last = '';
  private due?: ReturnType<typeof setTimeout>;
  private sourceButton = false;
  private generation = 0;
  private frame = 0;
  private disposed = false;
  private toast?: ToastNotification | undefined;
  private listeners = new Set<() => void>();
  private revision = 0;
  private cleanups: Cleanup[] = [];
  private unregister?: Cleanup | undefined;
  private lifetime = false;
  private padEpoch = 0;
  private livePad = false;
  private poll?: ReturnType<typeof setInterval>;
  private trigger = new Trigger();
  private padError = false;
  private retry = 0;
  private failures = 0;

  snapshot = () => this.revision;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  private changed() {
    ++this.revision;
    for (const cb of this.listeners) cb();
  }

  mount() {
    try {
      const events = addEventListener<[Pad]>('chapoe_pad', (pad) => {
        if (this.livePad) this.onButton(pad);
      });
      this.cleanups.push(() => removeEventListener('chapoe_pad', events));
    } catch {
      this.padError = true;
    }
    try {
      const notify =
        window.SteamClient?.GameSessions?.RegisterForAppLifetimeNotifications?.(
          (event) => {
            if (event.unAppID !== POE2) return;
            this.lifetime = event.bRunning;
            this.syncGame(this.lifetime);
          },
        );
      if (notify) this.cleanups.push(() => notify.unregister());
    } catch {
      /* Older clients still expose the current app via the router. */
    }
    const poll = () => this.syncGame(activeApp() ?? this.lifetime);
    poll();
    this.poll = setInterval(poll, 1800);
  }
  dispose() {
    this.disposed = true;
    clearInterval(this.poll);
    this.stopController();
    for (const cleanup of this.cleanups)
      try {
        cleanup();
      } catch {
        /* Steam restarted */
      }
    this.listeners.clear();
    this.hide();
  }
  update(change: Partial<Settings>) {
    const was = this.config;
    this.config = { ...this.config, ...change };
    try {
      localStorage.setItem(STORAGE, JSON.stringify(this.config));
    } catch {
      /* In-memory settings still work */
    }
    if (was.league !== this.config.league) {
      this.hide();
      this.view = initial;
      this.last = '';
      this.craft = undefined;
    } else if (was.bind !== this.config.bind || was.hold !== this.config.hold) {
      this.hide();
      this.stopController();
      if (this.active) void this.startController();
    } else if (this.visible) {
      this.paint();
    }
    this.changed();
  }
  private syncGame(active: boolean) {
    if (this.disposed) return;
    if (this.active === active) {
      if (active && this.retry && Date.now() >= this.retry) void this.startController();
      return;
    }
    this.active = active;
    if (active) void this.startController();
    else {
      this.stopController();
      this.pad = 'Запустите Path of Exile 2';
      if (this.visible) this.hide();
    }
    this.changed();
  }
  private stopController() {
    ++this.padEpoch;
    this.failures = 0;
    this.retry = 0;
    this.livePad = false;
    try {
      this.unregister?.();
    } catch {
      /* Controller gone */
    }
    this.unregister = undefined;
    this.trigger = new Trigger();
    void closePad().catch(() => {});
  }
  private async startController() {
    this.retry = 0;
    const epoch = ++this.padEpoch;
    if (this.config.bind === 'Выкл.') {
      this.pad = 'Горячая кнопка отключена';
      this.changed();
      return;
    }
    const ready = !this.padError && (await openPad().catch(() => false));
    if (epoch !== this.padEpoch || this.disposed) return;
    if (this.livePad !== ready) {
      this.trigger = new Trigger();
      if (this.visible && this.sourceButton && this.config.hold) this.hide();
    }
    this.livePad = ready;
    if (ready) {
      this.failures = 0;
      // Refresh the backend's watchdog only while the intended game is active.
      this.retry = Date.now() + 20000;
      this.unregister?.();
      this.unregister = undefined;
      this.pad = 'Геймпад Deck подключён';
    } else {
      // Older Steam clients send raw controller reports while in game. Do not
      // register this second source if the native Deck reader is already live.
      this.retry = Date.now() + (++this.failures <= 3 ? 5000 : 20000);
      if (!this.unregister) {
        try {
          const observer = window.SteamClient?.Input?.RegisterForControllerStateChanges?.(
            (events) => {
              if (this.livePad) return;
              for (const report of events) {
                if (report.unControllerIndex === 0)
                  this.onButton(fromSteam(report.ulButtons, report.ulUpperButtons));
              }
            },
          );
          if (observer) this.unregister = () => observer.unregister();
        } catch {
          /* No such API on some Steam versions */
        }
      }
      this.pad = this.unregister
        ? 'Резервный ввод Steam · проверьте в игре'
        : 'Геймпад не найден · используйте кнопку в меню';
    }
    this.changed();
  }
  private onButton(pad: Pad) {
    if (this.disposed || !this.active) return;
    const result = this.trigger.press(pad, this.config, this.visible, !insideMenu());
    if (result === 'hide') this.hide();
    if (result === 'capture') void this.capture('pad');
  }

  hide() {
    this.generation++;
    this.frame++;
    this.visible = false;
    clearTimeout(this.due);
    cancelTrade();
    this.toast?.dismiss();
    this.toast = undefined;
    void clear().catch(() => {});
    if (!this.view.warning) this.view = { ...this.view, status: '' };
    this.changed();
  }

  private paint() {
    this.changed();
    if (!this.visible || this.disposed) return;
    const frame = ++this.frame;
    const model = panel(this.view, this.config, this.sourceButton);
    clearTimeout(this.due);
    const held = this.sourceButton && this.config.hold;
    const seconds =
      this.view.warning && !this.view.item ? 5 : held ? 0 : this.config.seconds;
    if (seconds) this.due = setTimeout(() => this.hide(), seconds * 1000);
    this.toast?.dismiss();
    this.toast = undefined;
    void draw(model)
      .catch(() => false)
      .then((ok) => {
        if (this.disposed || frame !== this.frame || !this.visible || ok) return;
        // Steam toasts are a bounded fallback when Gamescope/X11 is unavailable.
        this.diagnostic = 'Нативная панель недоступна · показано уведомление Steam';
        this.changed();
        try {
          const duration = (seconds || 12) * 1000;
          this.toast = toaster.toast({
            title: model.title,
            body:
              model.price +
              (model.score == null ? '' : ' · ценность ' + model.score + '%'),
            subtext: model.message || model.subtitle,
            playSound: false,
            showNewIndicator: false,
            duration,
            expiration: duration,
          });
          if (!seconds) this.due = setTimeout(() => this.hide(), duration);
        } catch {
          this.hide();
        }
      });
  }

  async diagnose() {
    this.diagnostic = 'Проверяю доступ к игре…';
    this.changed();
    try {
      const reply = await checkStatus();
      this.diagnostic =
        reply.message || (reply.ok ? 'Захват доступен' : 'Захват недоступен');
    } catch {
      this.diagnostic = 'Служба Decky недоступна.';
    }
    this.changed();
  }

  async capture(mode: 'pad' | 'menu' | 'clipboard' | 'manual', input = '') {
    const generation = ++this.generation;
    cancelTrade();
    this.last = '';
    this.craft = undefined;
    this.view = { status: 'Копирую описание…', warning: false };
    this.sourceButton = mode === 'pad';
    this.visible = mode === 'pad' || mode === 'menu';
    if (!this.visible) {
      this.frame++;
      void clear().catch(() => {});
    }
    clearTimeout(this.due);
    this.changed();
    try {
      let text = input;
      if (mode === 'menu') {
        if (!this.active && activeApp() === false) {
          this.visible = false;
          throw Error('Запустите Path of Exile 2 в Steam или вставьте описание.');
        }
        Navigation.CloseSideMenus();
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (generation !== this.generation) return;
      }
      if (mode !== 'manual') {
        const source = mode === 'clipboard' ? await clipboardItem() : await copyItem();
        if (generation !== this.generation) return;
        if (!source.ok || !source.text)
          throw Error(source.message || 'Нет описания предмета');
        text = source.text;
      }
      const item = await estimateItem(text, this.config.league);
      if (generation !== this.generation) return;
      this.last = text;
      this.view = { item, status: '', warning: false };
      if (this.config.auto) await this.compare();
      else this.paint();
    } catch (e) {
      if (generation !== this.generation) return;
      this.view = { status: errorMessage(e), warning: true };
      this.paint();
    }
  }

  async compare() {
    if (!this.last || !this.view.item) return;
    const generation = ++this.generation;
    this.view = { item: this.view.item, status: 'Уточняю цену на GGG…', warning: false };
    this.paint();
    try {
      const trade = await checkTrade(this.last, this.config.league);
      if (generation !== this.generation) return;
      this.view = { ...this.view, trade, status: '', warning: false };
    } catch (e) {
      if (generation !== this.generation) return;
      this.view = { ...this.view, status: errorMessage(e), warning: true };
    }
    this.paint();
  }

  async plan() {
    if (!this.last) return;
    const text = this.last;
    const pending = { reason: 'Рассчитываю улучшение…' };
    this.craft = pending;
    this.changed();
    try {
      const report = await craftItem(text, this.config.league);
      if (this.craft === pending) this.craft = report;
    } catch (e) {
      if (this.craft === pending) this.craft = { reason: errorMessage(e) };
    }
    this.changed();
  }
}
