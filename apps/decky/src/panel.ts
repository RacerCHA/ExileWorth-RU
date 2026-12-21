import type { QuickEstimate } from './pricing';

export const bindings = ['R4', 'L4', 'R5', 'L5', 'L4 + R4', 'Выкл.'] as const;
export type Binding = (typeof bindings)[number];
export const times = [5, 10, 20, 30, 0] as const;
export type Settings = {
  bind: Binding;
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
  return {
    bind: saved.bind && bindings.includes(saved.bind) ? saved.bind : 'R4',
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
  private cancel = false;
  private held = false;
  press(state: Pad, config: Settings, visible: boolean, canOpen: boolean) {
    const active = Boolean(
      {
        'L4 + R4': state.l4 && state.r4,
        L4: state.l4,
        L5: state.l5,
        R4: state.r4,
        R5: state.r5,
        'Выкл.': false,
      }[config.bind],
    );
    const pressed = active && !this.down;
    const released = !active && this.down;
    const back = state.b && !this.cancel;
    this.down = active;
    this.cancel = state.b;
    if (released && this.held) {
      this.held = false;
      if (visible) return 'hide';
    }
    if (!canOpen) return;
    if (config.closeB && back && visible) return 'hide';
    if (pressed) {
      if (visible) return 'hide';
      this.held = config.hold;
      return 'capture';
    }
  }
}

export type Row = { label: string; value: string };
export type Result = { name: string; estimate: QuickEstimate };
export type Prices = { price: string; total: number };
export interface View {
  item?: Result;
  trade?: Prices;
  status: string;
  warning: boolean;
}
export type Panel = {
  title: string;
  price: string;
  badge: string;
  subtitle: string;
  footer: string;
  message: string;
  score?: number;
  left: boolean;
  warning: boolean;
  rows: Row[];
};
export function number(n: number) {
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
export function panel(view: View, config: Settings, fromPad: boolean): Panel {
  const { item, trade, status, warning } = view;
  const q = item?.estimate;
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
  const footer = close + timer;
  const rows: Row[] = [];
  if (!item || !q)
    return {
      title: 'Path of Exile 2',
      price: warning ? 'Нет оценки' : 'Проверяю…',
      subtitle: status,
      message: '',
      footer,
      badge: 'CHApoe Overlay',
      warning,
      left: config.left,
      rows,
    };
  const local = q.low ? range(q) + ' ex' : '';
  const isMaterial = q.basis === 'materials';
  const stack =
    q.basis === 'exchange' && q.quantity && q.quantity > 1
      ? ' за ' + q.quantity + ' шт.'
      : '';
  let subtitle = trade
    ? trade.total.toLocaleString('ru-RU') + ' предложений' + stack
    : q.source;
  if (!trade && q.basis === 'exchange' && q.unit)
    subtitle =
      '1 шт. ≈ ' +
      number(q.unit) +
      ' ex' +
      (q.sample ? '  ·  объём ' + number(q.sample) : '');
  if (q.at && !trade) {
    const age = Math.max(0, Math.floor((Date.now() - q.at) / 60000));
    subtitle += ' · ' + (age < 60 ? age + ' мин' : Math.floor(age / 60) + ' ч');
  }
  if (trade && local)
    rows.push({ label: isMaterial ? 'Расход на сферы' : 'Локально', value: local });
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
    if (f.kind === 'build' || f.points === 0) continue;
    rows.push({
      label: f.label,
      value: (f.points > 0 ? '+' : '') + number(f.points) + ' п.',
    });
  }
  if (q.basis === 'exchange' && q.bulk) rows.push(...q.bulk);
  if (q.low && !isMaterial) {
    if (q.divineRate)
      rows.push({
        label: trade ? 'По курсу биржи' : 'Божественные',
        value: range(q, q.divineRate) + ' div',
      });
    if (q.chaosRate)
      rows.push({ label: 'Сферы хаоса', value: range(q, q.chaosRate) + ' chaos' });
  }
  const score =
    q.score != null ? Math.min(100, Math.max(0, Math.round(q.score))) : undefined;
  const badge = trade
    ? 'ТОРГОВЛЯ GGG'
    : isMaterial
      ? 'РАСХОД НА СФЕРЫ'
      : q.basis === 'exchange'
        ? 'БИРЖА GGG'
        : q.basis === 'model'
          ? 'МОДЕЛЬ · ГРУБО'
          : 'ПРЕДВАРИТЕЛЬНО';
  return {
    title: item.name,
    price: (trade?.price || local || 'Нет цены') + (trade ? '' : stack),
    badge,
    subtitle,
    footer,
    message: status || (!trade && q.confidence === 'low' ? q.reason : ''),
    rows,
    ...(score != null ? { score } : {}),
    left: config.left,
    warning: warning && !local,
  };
}
