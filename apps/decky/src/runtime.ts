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
  craftPanel,
  fromSteam,
  panel,
  settings,
  type Tab,
  type CraftPlan,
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
  refreshMarket,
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
  craft?: CraftPlan | undefined;
  tab: Tab = 'price';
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
    // Keep exchange snapshots current independently of the price-check key.
    const updateMarket = () => void refreshMarket().catch(() => {});
    updateMarket();
    const marketTimer = setInterval(updateMarket, 60 * 60 * 1000);
    this.cleanups.push(() => clearInterval(marketTimer));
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
    const next = { ...was, ...change };
    if (was.bind === 'Выкл.' && change.bind && !change.tabBind) {
      // Re-enable both shortcuts when leaving the menu-only mode.
      next.tabBind = 'L4';
    }
    this.config = settings(JSON.stringify(next), leagues, defaultLeague);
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
    } else if (
      was.bind !== this.config.bind ||
      was.tabBind !== this.config.tabBind ||
      was.hold !== this.config.hold
    ) {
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
    if (result === 'tab' && this.view.item)
      this.selectTab(this.tab === 'craft' ? 'price' : 'craft');
  }

  showFromMenu(tab: Tab) {
    if (!this.view.item || !this.active || this.disposed) return;
    Navigation.CloseSideMenus();
    this.sourceButton = false;
    this.visible = true;
    this.selectTab(tab);
  }

  private selectTab(tab: Tab) {
    this.tab = tab;
    if (tab === 'craft' && !this.craft) void this.plan();
    else this.paint();
  }

  hide() {
    this.generation++;
    this.frame++;
    this.visible = false;
    this.tab = 'price';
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
    const model =
      this.tab === 'craft' && this.view.item && this.craft
        ? craftPanel(this.view.item, this.config, this.sourceButton, this.craft)
        : panel(this.view, this.config, this.sourceButton);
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
              model.tab === 'craft'
                ? [model.price, model.unit].filter(Boolean).join(' · ')
                : model.price +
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
    this.tab = 'price';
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
      if (this.config.auto && !item.estimate.exchangeOnly) await this.compare();
      else this.paint();
    } catch (e) {
      if (generation !== this.generation) return;
      this.view = { status: errorMessage(e), warning: true };
      this.paint();
    }
  }

  // A late price or plan updates the menu but never replaces the other
  // tab, reopens a dismissed HUD or extends its timeout.
  private refreshTab(tab: Tab) {
    if (this.tab === tab) this.paint();
    else this.changed();
  }

  async compare() {
    if (!this.last || !this.view.item) return;
    const generation = ++this.generation;
    this.view = { item: this.view.item, status: 'Уточняю цену на GGG…', warning: false };
    this.refreshTab('price');
    try {
      const trade = await checkTrade(this.last, this.config.league);
      if (generation !== this.generation) return;
      this.view = { ...this.view, trade, status: '', warning: false };
    } catch (e) {
      if (generation !== this.generation) return;
      this.view = { ...this.view, status: errorMessage(e), warning: true };
    }
    this.refreshTab('price');
  }

  async plan() {
    if (!this.last) return;
    if (this.view.item?.estimate.exchangeOnly) {
      this.craft = {
        verdict: 'unknown',
        reasonCode: 'unsupported',
        reason:
          'Для валюты и биржевых материалов крафт не рассчитывается. Выберите экипировку.',
      };
      this.refreshTab('craft');
      return;
    }
    const pending = { reason: 'Рассчитываю улучшение…' };
    this.craft = pending;
    this.refreshTab('craft');
    let plan: CraftPlan;
    try {
      plan = await craftItem(this.last, this.config.league);
    } catch (e) {
      plan = { verdict: 'unknown', reason: errorMessage(e) };
    }
    if (this.craft !== pending || this.disposed) return;
    this.craft = plan;
    this.refreshTab('craft');
  }
}
