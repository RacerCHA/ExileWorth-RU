import { parseItemText } from '@vaaluation/item-parser';
import type { EquipmentItem } from '@vaaluation/shared-types';
import type { PriceRequest, TradeClient } from '@vaaluation/trade-client';
import {
  inspectCraft,
  orbs,
  planCraft,
  projectedItem,
  type CraftBase,
  type Orb,
} from './craft';
import {
  craftReport,
  type CraftPricing,
  type CraftView,
  type ObserveOffers,
} from './craftMarket';
import type { PriceOptions } from './preferences';
import { projectCraft, type CraftProjection } from './craftProjection';

type Route = CraftPricing & {
  observe?: ObserveOffers;
  preview?: CraftPricing['value'];
  previous?: unknown;
  mode?: 'quick' | 'trade' | undefined;
  confirm?: boolean | undefined;
  score?: ((item: EquipmentItem) => number) | undefined;
};

interface CraftChange {
  orb: string;
  added: string;
  cost: number | null;
  before: number | null;
  after: number | null;
  outcome: 'hit' | 'lost' | 'better' | 'worse' | 'same' | 'unknown';
}

interface CraftSession {
  league: string;
  identity: string;
  rarity: string;
  rareName: string;
  mods: string[];
  score: number | null;
  settings: string;
  group: string;
  minimum: string;
  closed?: 'hit' | 'lost';
  last: number;
  next: { orb: Orb; cost: number | null } | null;
  changes: CraftChange[];
}

export interface StepReport extends CraftView {
  projection?: CraftProjection;
  session?: CraftSession;
  changes?: CraftChange[];
  spent?: number | null;
  maxSteps?: number;
  confirmOrb?: string;
  scoreBefore?: number;
  scoreTarget?: number;
}

const safePrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const validScore = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
function validSession(data: unknown): data is CraftSession {
  if (!data || typeof data !== 'object') return false;
  const s = data as CraftSession;
  return (
    typeof s.league === 'string' &&
    !!s.league &&
    typeof s.settings === 'string' &&
    typeof s.rareName === 'string' &&
    ['normal', 'magic', 'rare'].includes(s.rarity) &&
    (!s.closed || s.closed === 'hit' || s.closed === 'lost') &&
    typeof s.identity === 'string' &&
    Array.isArray(s.mods) &&
    s.mods.length <= 6 &&
    s.mods.every((v) => typeof v === 'string') &&
    typeof s.group === 'string' &&
    typeof s.minimum === 'string' &&
    (validScore(s.score) || s.score === null) &&
    (s.next === null ||
      (!!s.next &&
        typeof s.next.orb === 'string' &&
        Object.hasOwn(orbs, s.next.orb) &&
        (safePrice(s.next.cost) || s.next.cost === null))) &&
    Array.isArray(s.changes) &&
    s.changes.length <= 6 &&
    s.changes.every(
      (c) =>
        c &&
        typeof c.orb === 'string' &&
        typeof c.added === 'string' &&
        (c.cost === null || safePrice(c.cost)) &&
        (validScore(c.before) || c.before === null) &&
        (validScore(c.after) || c.after === null) &&
        ['better', 'worse', 'same', 'unknown', 'hit', 'lost'].includes(c.outcome),
    ) &&
    Number.isSafeInteger(s.last) &&
    s.last <= Date.now() &&
    Date.now() - s.last < 30 * 60_000
  );
}

// No item ID is included in the clipboard. Compare the base, sockets, level,
// quality, fixed properties and each previously present affix independently.
// Names can change on promotion from normal or magic but a rare keeps its name.
function signature(base: CraftBase) {
  const { item, affixes } = base;
  const fixed = item.modifiers
    .filter((m) => m.type !== 'explicit' && m.type !== 'fractured')
    .map((m) => [m.type, m.text]);
  const identity = JSON.stringify([
    item.baseType,
    item.itemClass,
    item.itemLevel,
    item.quality ?? 0,
    item.sockets?.total,
    item.sockets?.groups,
    item.baseDefencePercentile,
    item.fractured,
    fixed,
  ]);
  const mods = affixes.map((a) =>
    JSON.stringify([a.groups, a.lines.map((m) => [m.type, m.text])]),
  );
  return {
    identity,
    mods,
    rarity: item.rarity,
    rareName: item.rarity === 'rare' ? item.name : '',
  };
}

function transition(previous: CraftSession, current: ReturnType<typeof signature>) {
  if (
    previous.identity !== current.identity ||
    (previous.rarity === 'rare' && previous.rareName !== current.rareName)
  )
    return null;
  const unmatched = new Set(current.mods.map((_, i) => i));
  for (const mod of previous.mods) {
    const i = current.mods.indexOf(mod);
    if (i < 0 || !unmatched.delete(i)) return null;
  }
  if (unmatched.size === 0 && previous.rarity === current.rarity) return 'same';
  if (!previous.next || unmatched.size !== 1) return null;
  const orb = previous.next.orb;
  if ((orb === 'aug' || orb === 'transmute' ? 'magic' : 'rare') !== current.rarity)
    return null;
  return [...unmatched][0]!;
}

function hit(minimum: string, roll: string) {
  const pattern = (text: string) => text.replace(/\+?\d+(?:\.\d+)?/g, '#').toLowerCase();
  const amount = (text: string) => Number(text.match(/\d+(?:\.\d+)?/)?.[0]);
  return pattern(minimum) === pattern(roll) && amount(roll) >= amount(minimum);
}

function change(
  previous: CraftSession,
  affix: CraftBase['affixes'][number],
  score: number | null,
): CraftChange {
  const { orb, cost } = previous.next!;
  const before = previous.score;
  const added = affix.lines.map((m) => m.displayText ?? m.text).join(' · ');
  const outcome = affix.groups.includes(previous.group)
    ? affix.lines.some((m) => hit(previous.minimum, m.text))
      ? 'hit'
      : 'lost'
    : before === null || score === null
      ? 'unknown'
      : score > before
        ? 'better'
        : score < before
          ? 'worse'
          : 'same';
  return { orb: orbs[orb], added, cost, before, after: score, outcome };
}

/** One manual capture per step. No timer, input injection, clipboard listener or
 * trading I/O on the default route. History stays in the window, not on disk. */
export async function craftStep(
  client: TradeClient,
  text: string,
  league: string,
  status: unknown,
  options: PriceOptions,
  check: PriceRequest | undefined,
  route: Route,
): Promise<StepReport> {
  const local = route.mode !== 'trade';
  const unavailable = (reason: string): StepReport => ({
    local,
    verdict: 'unknown',
    reasonCode: 'unsupported',
    reason,
  });
  if (client.game !== 'poe2') return unavailable('Выберите PoE 2.');
  const parsed = parseItemText(text);
  if (!parsed.ok) return unavailable(parsed.message);
  const base = inspectCraft(parsed.item);
  if (typeof base === 'string')
    return base.startsWith('Стоп.')
      ? { local, verdict: 'stop', reasonCode: 'blocked', reason: base.slice(6) }
      : unavailable(base);

  const maxSteps = Math.min(6, Math.max(1, options.maxSteps ?? 3));
  const startingBudget = options.budget ?? 10;
  const settings = JSON.stringify([options.goal ?? 'auto', options.topTiers ?? 2]);
  const signatureNow = signature(base);
  const history =
    validSession(route.previous) && route.previous.league === league
      ? route.previous
      : undefined;
  // An extra roll after a hard stop must not quietly fund a fresh plan.
  // Confirm the candidate explicitly, as there was no active next step.
  const afterStop = history && !history.next && history.changes.length > 0;
  const extraOrb: Orb =
    history?.rarity === 'rare'
      ? 'exalted'
      : base.item.rarity === 'rare'
        ? 'regal'
        : 'aug';
  const extraCost = afterStop
    ? extraOrb === 'exalted'
      ? 1
      : route.rate(extraOrb)
    : undefined;
  const previous: CraftSession | undefined = afterStop
    ? {
        ...history,
        next: { orb: extraOrb, cost: safePrice(extraCost) ? extraCost : null },
      }
    : history;
  const added = previous ? transition(previous, signatureNow) : null;
  const rawScore = route.score?.(base.item) ?? route.value(base.item)?.score;
  const score = validScore(rawScore) ? rawScore : null;
  // A normal base or a magic item has no persistent rare name. Same-base
  // upgrades are candidates only. Ask before charging the previous route.
  if (
    previous &&
    typeof added === 'number' &&
    (previous.rarity !== 'rare' || afterStop) &&
    !route.confirm
  ) {
    return {
      local: true,
      verdict: 'unknown',
      reasonCode: 'confirm_step',
      session: previous,
      confirmOrb: orbs[previous.next!.orb],
      reason: 'Совпадают база и прежние свойства. Подтвердите шаг или начните заново.',
    };
  }
  const continued = previous && added !== null ? previous : undefined;
  // Editing the target can change the plan, never the amount already spent.
  const sameGoal = continued?.settings === settings;
  const changes = [...(continued?.changes ?? [])];
  if (continued && typeof added === 'number')
    changes.push(change(continued, base.affixes[added]!, score));
  const spent = changes.some((c) => c.cost === null)
    ? null
    : changes.reduce((sum, c) => sum + c.cost!, 0);
  const budget = Math.max(0, startingBudget - (spent ?? 0));
  const session: CraftSession = {
    ...signatureNow,
    league,
    score,
    settings,
    group: sameGoal ? continued.group : '',
    minimum: sameGoal ? continued.minimum : '',
    last: Date.now(),
    next: null,
    changes,
  };
  const progress = {
    local,
    session,
    changes,
    spent,
    maxSteps,
    budget,
    prefixes: base.prefixes,
    suffixes: base.suffixes,
  };
  function stopped(reasonCode: CraftView['reasonCode'], reason: string): StepReport {
    return { ...progress, verdict: 'stop', reasonCode, reason };
  }
  const outcome = sameGoal
    ? (continued.closed ?? (added !== 'same' ? changes.at(-1)?.outcome : undefined))
    : undefined;
  if (outcome === 'hit' || outcome === 'lost') session.closed = outcome;
  if (session.closed === 'hit')
    return stopped(
      'goal_hit',
      'Нужное свойство уже выпало. Проверьте цену готовой вещи.',
    );
  if (session.closed === 'lost')
    return stopped(
      'goal_lost',
      'Выпал слабый тир целевого свойства. Ещё одну сферу на эту же группу тратить не стоит.',
    );
  if (changes.length >= maxSteps)
    return stopped(
      'step_limit',
      'Лимит шагов исчерпан. Прежде чем продолжить, проверьте цену вещи.',
    );
  if (spent === null)
    return {
      ...progress,
      verdict: 'unknown',
      reasonCode: 'missing_prices',
      reason:
        'Нет курса предыдущей сферы. Уточните остаток бюджета и начните новый план.',
    };
  if (budget <= 1e-8) return stopped('over_budget', 'Бюджет на эту вещь исчерпан.');
  const remaining = { ...options, maxSteps: maxSteps - changes.length, budget };
  const plan = planCraft(base, remaining, session.group, route.score);
  if (typeof plan === 'string') return stopped('blocked', plan.replace(/^Стоп\. /, ''));
  session.group = plan.group;
  session.minimum = plan.text;

  const report = await craftReport(
    client,
    text,
    league,
    status,
    remaining,
    check,
    false,
    local
      ? { plan, local: route }
      : { plan, cachedRate: route.rate, observe: route.observe },
  );
  const first = report.steps?.[0];
  if (first) session.next = { orb: plan.steps[0]!, cost: first.cost };
  // Keep the known cost on failed live refinement, so a failed network
  // request cannot silently erase the active step.
  else if (
    continued &&
    added === 'same' &&
    continued.next &&
    report.verdict === 'unknown'
  )
    session.next = continued.next;
  const rarity = report.steps?.some(
    (step) => step.id === 'exalted' || step.id === 'regal',
  )
    ? 'rare'
    : 'magic';
  const targetScore = route.score?.(projectedItem(plan, rarity));
  const projection = projectCraft(plan, report, local, route.preview);
  return {
    ...progress,
    ...report,
    ...(projection ? { projection } : {}),
    ...(validScore(score) && validScore(targetScore) && report.steps?.length
      ? { scoreBefore: score, scoreTarget: targetScore }
      : {}),
  };
}
