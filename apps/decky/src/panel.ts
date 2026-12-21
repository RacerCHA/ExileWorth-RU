import type { craftItem, QuickEstimate } from './pricing';
import {
  countedMoney,
  findMoney,
  localizeMoney,
  moneyInfo,
} from '../../windows/src/currencyArt';

export const bindings = ['R4', 'L4', 'R5', 'L5', 'L4 + R4', 'Выкл.'] as const;
export type Binding = (typeof bindings)[number];
const tabKeys = ['L4', 'R4', 'L5', 'R5', 'Выкл.'] as const;
export type TabBinding = (typeof tabKeys)[number];
export function tabBindings(bind: Binding) {
  return tabKeys.filter(
    (key) => key === 'Выкл.' || (bind !== 'Выкл.' && !bind.includes(key)),
  );
}
export const times = [5, 10, 20, 30, 0] as const;
export type Settings = {
  bind: Binding;
  tabBind: TabBinding;
  hold: boolean;
  closeB: boolean;
  auto: boolean;
  left: boolean;
  seconds: number;
  league: string;
};
export function settings(
  raw: string | null,
  leagues: readonly string[],
  defaultLeague: string,
): Settings {
  let saved: Partial<Settings> = {};
  try {
    saved = JSON.parse(raw ?? '{}') ?? {};
  } catch {
    /* Ignore incompatible plugin versions. */
  }
  const bind = saved.bind && bindings.includes(saved.bind) ? saved.bind : 'R4';
  const available = tabBindings(bind);
  return {
    bind,
    tabBind: available.find((key) => key === saved.tabBind) ?? available[0] ?? 'Выкл.',
    hold: saved.hold === true,
    closeB: saved.closeB === true,
    auto: saved.auto !== false,
    left: saved.left !== false,
    seconds: times.find((s) => s === saved.seconds) ?? 10,
    league:
      saved.league && leagues.includes(saved.league)
        ? saved.league
        : leagues.includes(defaultLeague)
          ? defaultLeague
          : (leagues[0] ?? defaultLeague),
  };
}

export interface Pad {
  r4: boolean;
  l4: boolean;
  r5: boolean;
  l5: boolean;
  b: boolean;
}
export function fromSteam(ulButtons: number, ulUpperButtons: number): Pad {
  return {
    r4: Boolean(ulUpperButtons & 1024),
    l4: Boolean(ulUpperButtons & 512),
    r5: Boolean(ulButtons & 65536),
    l5: Boolean(ulButtons & 32768),
    b: Boolean(ulButtons & 32),
  };
}

export class Trigger {
  private down = false;
  private tabDown = false;
  private cancel = false;
  private held = false;
  press(state: Pad, config: Settings, visible: boolean, canOpen: boolean) {
    const buttons = {
      'L4 + R4': state.l4 && state.r4,
      L4: state.l4,
      L5: state.l5,
      R4: state.r4,
      R5: state.r5,
      'Выкл.': false,
    };
    const active = buttons[config.bind];
    const tab = buttons[config.tabBind];
    const pressed = active && !this.down;
    const released = !active && this.down;
    const back = state.b && !this.cancel;
    const switchTab = tab && !this.tabDown;
    this.down = active;
    this.tabDown = tab;
    this.cancel = state.b;
    if (released && this.held) {
      this.held = false;
      if (visible) return 'hide';
    }
    if (pressed && visible) return 'hide';
    if (!canOpen) return;
    if (config.closeB && back && visible) return 'hide';
    if (pressed) {
      this.held = config.hold;
      return 'capture';
    }
    if (switchTab && visible) return 'tab';
  }
}

export type Row = {
  label: string;
  value: string;
  icon?: string;
  iconLeft?: boolean;
  factor?: boolean;
};
export type Result = { name: string; icon?: string; estimate: QuickEstimate };
export type Prices = {
  price?: { amount: string; currency: string };
  total: number;
  unitPrice: boolean;
  quantity?: number;
  offers: Row[];
};
export type TradeListing = {
  amount: number;
  currency: string;
  accountName: string;
  minimum?: number;
};
export function formatOffers(
  listings: readonly TradeListing[],
  unitPrice: boolean,
): Row[] {
  return listings.slice(0, 10).map((listing, i) => {
    const amount = formatAmount(listing.amount);
    const label =
      unitPrice && listing.minimum
        ? 'От ' + number(listing.minimum) + ' шт.'
        : listing.accountName || 'Лот ' + (i + 1);
    return {
      label,
      value: amount + ' ' + countedMoney(listing.currency, amount),
      icon: moneyInfo(listing.currency).icon,
    };
  });
}
export function localRow(row: Row): Row {
  const match = /^(≈ )?([+–0-9.,-]+(?:\s[0-9.,–-]+)*)\s+(.+)$/.exec(row.value);
  const currency = match?.[3] ?? findMoney(row.value) ?? '';
  const info = moneyInfo(currency);
  const amount = match?.[2]?.replace('.', ',');
  const value =
    match && info.icon && amount
      ? (match[1] ?? '') + amount + ' ' + countedMoney(currency, amount)
      : localizeMoney(row.value);
  return { ...row, label: localizeMoney(row.label), value, icon: info.icon };
}
export interface View {
  item?: Result;
  trade?: Prices;
  status: string;
  warning: boolean;
}
export type CraftPlan = Partial<Awaited<ReturnType<typeof craftItem>>> & {
  reason: string;
};
export type Tab = 'price' | 'craft';
export type Panel = {
  tab?: Tab;
  tabBind?: string;
  verdict?: NonNullable<CraftPlan['verdict']>;
  title: string;
  price: string;
  amount: string;
  unit: string;
  itemIcon: string;
  priceIcon: string;
  offers: Row[];
  offerLabel: string;
  badge: string;
  subtitle: string;
  footer: string;
  message: string;
  score?: number;
  left: boolean;
  warning: boolean;
  rows: Row[];
};
export function formatAmount(n: number) {
  return n.toLocaleString('ru-RU', { maximumSignificantDigits: 5 });
}
export function number(n: number) {
  if (n !== 0 && Math.abs(n) < 0.001) return formatAmount(n);
  return n.toLocaleString('ru-RU', {
    maximumFractionDigits: n >= 100 ? 1 : n >= 0.1 ? 2 : 4,
  });
}
function range(q: QuickEstimate, denominator = 1) {
  if (!q.low || !denominator) return '';
  const low = number(q.low / denominator),
    high = number((q.high ?? q.low) / denominator);
  return low === high ? low : low + '–' + high;
}
function controls(config: Settings, fromPad: boolean) {
  const hold = config.hold && fromPad;
  const timer = hold
    ? ''
    : config.seconds
      ? ' · ' + config.seconds + ' с'
      : ' · закреплено';
  const close = hold
    ? 'Отпустите ' + config.bind
    : config.bind === 'Выкл.'
      ? 'Скрыть через Decky'
      : config.bind + ' · скрыть';
  return {
    footer: close + timer,
    tabBind: config.tabBind === 'Выкл.' ? '' : config.tabBind,
  };
}

export function panel(view: View, config: Settings, fromPad: boolean): Panel {
  const { item, trade, status, warning } = view;
  const q = item?.estimate;
  const { footer, tabBind } = controls(config, fromPad);
  const rows: Row[] = [];
  if (!item || !q)
    return {
      title: 'Path of Exile 2',
      price: warning ? 'Нет оценки' : 'Проверяю…',
      amount: '',
      unit: '',
      itemIcon: '',
      priceIcon: '',
      offers: [],
      offerLabel: '',
      subtitle: status,
      message: '',
      footer,
      badge: 'CHApoe Overlay',
      warning,
      left: config.left,
      rows,
    };
  const local = range(q);
  const isMaterial = q.basis === 'materials';
  const unitPrice = trade?.unitPrice ?? false;
  const quantity = trade?.quantity ?? (q.basis === 'exchange' ? q.quantity : undefined);
  const stack = quantity && quantity > 1 ? ' · ' + number(quantity) + ' шт.' : '';
  const shown = trade?.price;
  const amount = shown?.amount || local;
  const currency = shown?.currency ?? 'exalted';
  const unit = amount ? countedMoney(currency, amount) : '';
  const offers = trade?.offers ?? [];
  const offerLabel = trade
    ? (unitPrice ? 'GGG · цены за 1 шт.' : 'Объявления GGG') + ' · ' + number(trade.total)
    : '';
  let subtitle = shown ? 'По предложениям GGG' + stack : localizeMoney(q.source) + stack;
  if (q.at && !shown) {
    const age = Math.max(0, Math.floor((Date.now() - q.at) / 60000));
    subtitle += ' · ' + (age < 60 ? age + ' мин' : Math.floor(age / 60) + ' ч');
  }
  if (shown && local)
    rows.push(
      localRow({
        label: isMaterial ? 'Расход на сферы' : 'Локально',
        value: local + ' ex',
      }),
    );
  if (q.basis === 'exchange' && q.unit) {
    if (stack)
      rows.push(
        localRow({
          label: shown ? 'Локально · 1 шт.' : 'За 1 шт.',
          value: number(q.unit) + ' ex',
        }),
      );
    if (q.sample) rows.push({ label: 'Объём за час', value: number(q.sample) + ' шт.' });
  }
  if (q.basis === 'unique' && q.sample)
    rows.push({ label: 'Объявлений poe.ninja', value: number(q.sample) });
  if (q.build) {
    rows.push({
      label: q.buildFit !== undefined ? 'Подходит на ' + q.buildFit + '%' : 'Билд',
      value: q.build,
    });
    if (q.share) rows.push({ label: 'Доля в лиге', value: number(q.share) + '%' });
  }
  if (q.buildBonusPct)
    rows.push({
      label: 'Билд в модели',
      value: (q.buildBonusPct > 0 ? '+' : '') + number(q.buildBonusPct) + '% к цене',
    });
  for (const f of q.factors ?? []) {
    if (f.points === 0) continue;
    rows.push({
      label: f.label,
      value: (f.points > 0 ? '+' : '') + number(f.points) + ' п.',
      factor: true,
    });
  }
  if (q.basis === 'exchange' && q.bulk)
    rows.push(
      ...q.bulk.flatMap(({ label, value }) =>
        value
          .split(' ≈ ')
          .map((part, i) => localRow({ label: i === 0 ? label : '≈', value: part })),
      ),
    );
  if (q.low && !isMaterial) {
    for (const [id, rate] of [
      ['divine', q.divineRate],
      ['chaos', q.chaosRate],
    ] as const) {
      if (!rate) continue;
      const info = moneyInfo(id);
      rows.push({
        label: (shown ? 'Локально · ' : '') + info.name,
        value: range(q, rate),
        icon: info.icon,
        iconLeft: true,
      });
    }
  }
  const score =
    q.score != null ? Math.min(100, Math.max(0, Math.round(q.score))) : undefined;
  const badge = shown
    ? 'ТОРГОВЛЯ GGG'
    : isMaterial
      ? 'РАСХОД НА СФЕРЫ'
      : q.basis === 'exchange'
        ? 'БИРЖА GGG'
        : q.basis === 'model'
          ? 'ПРИМЕРНАЯ ЦЕНА'
          : 'ПРЕДВАРИТЕЛЬНО';
  return {
    tab: 'price',
    tabBind,
    title: item.name,
    price: amount ? amount + ' ' + unit : 'Нет цены',
    amount,
    unit,
    itemIcon: item.icon ?? '',
    priceIcon: amount ? moneyInfo(currency).icon : '',
    offers,
    offerLabel,
    badge,
    subtitle,
    footer,
    message: status || (!trade && q.confidence === 'low' ? localizeMoney(q.reason) : ''),
    rows,
    ...(score != null ? { score } : {}),
    left: config.left,
    warning: warning && !local,
  };
}

export function craftTitle(plan: CraftPlan) {
  if (plan.reasonCode === 'unsupported') return 'Крафт недоступен';
  switch (plan.verdict) {
    case 'go':
      return 'Можно улучшать';
    case 'risk':
      return 'Крафт с риском';
    case 'stop':
      return 'Остановитесь';
    case 'unknown':
      return 'Выгода неясна';
    default:
      return 'Считаю…';
  }
}

export function craftPanel(
  item: Result,
  config: Settings,
  fromPad: boolean,
  plan: CraftPlan,
): Panel {
  const rows: Row[] = [];
  const cost = (label: string, value: number) =>
    rows.push(localRow({ label, value: number(value) + ' ex' }));
  const chance = (label: string, value: number) =>
    rows.push({ label, value: number(value * 100) + '%' });
  if (plan.firstCost != null) cost('Цена шага', plan.firstCost);
  if (plan.firstChance != null) chance('Шанс на первом шаге', plan.firstChance);
  if (plan.chance != null && (plan.stepCount !== 1 || plan.firstChance == null)) {
    const count = plan.stepCount;
    chance(
      count
        ? 'Шанс за ' + count + ' ' + (count === 1 ? 'шаг' : count > 4 ? 'шагов' : 'шага')
        : 'Шанс цели за план',
      plan.chance,
    );
  }
  if (plan.cost != null && (plan.stepCount !== 1 || plan.firstCost == null))
    cost('Макс. расход', plan.cost);
  if (plan.estimate != null) cost('Средняя выгода', plan.estimate);
  if (plan.expensive != null && plan.threshold != null) {
    const threshold = number(plan.threshold);
    rows.push({
      label: 'Шанс цены ≥ ' + threshold + ' ' + countedMoney('ex', threshold),
      iconLeft: true,
      icon: moneyInfo('ex').icon,
      value: number(plan.expensive * 100) + '%',
    });
  }
  return {
    ...controls(config, fromPad),
    tab: 'craft',
    title: item.name,
    itemIcon: item.icon ?? '',
    price: craftTitle(plan),
    amount: '',
    unit: plan.next ?? '',
    priceIcon: plan.next ? moneyInfo(plan.nextId ?? plan.next).icon : '',
    badge: 'МОДЕЛЬ КРАФТА',
    subtitle: plan.target ? 'Цель · ' + plan.target : '',
    message: plan.reason,
    ...(plan.verdict ? { verdict: plan.verdict } : {}),
    rows,
    offers: [],
    offerLabel: '',
    left: config.left,
    warning: plan.verdict === 'stop' || plan.verdict === 'unknown',
  };
}
