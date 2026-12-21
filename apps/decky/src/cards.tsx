import React, { useEffect, useState } from 'react';
import { callable } from '@decky/api';
import { Focusable } from '@decky/ui';
import { countedMoney, localizeMoney, moneyInfo } from '../../windows/src/currencyArt';
import { craftTitle, number, panel, localRow, type Row } from './panel';
import type { Runtime } from './runtime';

export const blue = '#79c8ff';
export const warm = '#ffd18f';
export const gray = '#b8cce1';
export const white = '#f3f9ff';
export const row: React.CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: 10,
};
export const box: React.CSSProperties = {
  color: white,
  padding: '12px 13px',
  borderRadius: 12,
  border: '1px solid #305778',
  background: 'linear-gradient(120deg,#112c46,#0a192d 85%)',
  fontSize: 13,
  overflowWrap: 'anywhere',
  lineHeight: 1.45,
};

const section: React.CSSProperties = {
  color: blue,
  borderTop: '1px solid #305778',
  marginTop: 10,
  paddingTop: 8,
  fontWeight: 650,
};

// Resolve only a catalogue key through the same bounded cache as the HUD.
const lookup = callable<[key: string], string | null>('item_icon');
const pending = new Map<string, Promise<string | null>>();
function loadIcon(key: string) {
  let request = pending.get(key);
  if (!request) {
    request = lookup(key)
      .catch(() => null)
      .finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

export function Icon({ id, size = 19 }: { id?: string | undefined; size?: number }) {
  const [image, setImage] = useState<{ key: string; png: string }>();
  useEffect(() => {
    if (!id) return;
    let active = true;
    void loadIcon(id).then((png) => {
      if (active && png) setImage({ key: id, png });
    });
    return () => {
      active = false;
    };
  }, [id]);
  if (!image || image.key !== id) return null;
  return (
    <img
      alt=""
      width={size}
      height={size}
      style={{
        objectFit: 'contain',
        verticalAlign: 'middle',
        flexShrink: 0,
        marginRight: 4,
      }}
      src={'data:image/png;base64,' + image.png}
    />
  );
}

export function KeyValue({ label, value, icon, iconLeft }: Row) {
  return (
    <div style={{ ...row, alignItems: 'center', paddingTop: 6 }}>
      <span style={{ color: gray }}>
        {iconLeft && <Icon id={icon} />}
        {label}
      </span>
      <strong style={{ textAlign: 'right', maxWidth: icon && !iconLeft ? '68%' : '56%' }}>
        {!iconLeft && <Icon id={icon} />}
        {value}
      </strong>
    </div>
  );
}

export function Details({ app }: { app: Pick<Runtime, 'config' | 'view' | 'pad'> }) {
  const card = panel(app.view, app.config, false);
  const item = app.view.item;
  if (!item)
    return (
      <div style={box}>
        <div style={{ fontWeight: 600, color: app.view.warning ? warm : blue }}>
          {app.view.status || 'Оценка в Path of Exile 2'}
        </div>
        <div style={{ marginTop: 5, color: gray }}>
          {app.config.bind === 'Выкл.'
            ? 'Откройте инвентарь и выберите вещь.'
            : 'Наведите на вещь и ' +
              (app.config.hold ? 'удерживайте ' : 'нажмите ') +
              app.config.bind +
              '.'}
          {!app.config.hold && app.config.bind !== 'Выкл.'
            ? ' Повторное нажатие скроет цену.'
            : ''}
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: gray }}>{app.pad}</div>
      </div>
    );
  const q = item.estimate;
  return (
    <div style={box}>
      <Focusable tabIndex={0}>
        <div style={{ fontSize: 11, fontWeight: 700, color: blue, letterSpacing: 0.6 }}>
          {card.badge}
        </div>
        <div style={{ fontWeight: 650, fontSize: 17, marginTop: 4 }}>
          <Icon id={card.itemIcon} size={24} />
          {card.title}
        </div>
        <div style={{ color: blue, margin: '4px 0' }}>
          <strong style={{ fontSize: 22 }}>{card.amount || card.price}</strong>{' '}
          {card.unit && (
            <span style={{ display: 'inline-block' }}>
              <Icon id={card.priceIcon} size={24} />
              {card.unit}
            </span>
          )}
        </div>
        <div style={{ color: gray }}>{card.subtitle}</div>
        {card.score != null && (
          <div style={{ marginTop: 13 }}>
            <div style={row}>
              <strong>Ценность предмета</strong>
              <strong style={{ color: blue, fontSize: 16 }}>{card.score}%</strong>
            </div>
            <div
              style={{
                marginTop: 5,
                marginBottom: 5,
                height: 6,
                background: '#34506a',
                borderRadius: 5,
              }}
            >
              <div
                style={{
                  height: 6,
                  width: card.score + '%',
                  background: '#47abff',
                  borderRadius: 5,
                }}
              />
            </div>
          </div>
        )}
        {card.rows
          .filter((r) => !r.factor)
          .map((r, i) => (
            <KeyValue key={i} {...r} />
          ))}
      </Focusable>
      {card.rows.some((r) => r.factor) && (
        <Focusable tabIndex={0}>
          <div style={section}>Вклад в ценность</div>
          {card.rows
            .filter((r) => r.factor)
            .map((r, i) => (
              <KeyValue key={i} {...r} />
            ))}
        </Focusable>
      )}
      {card.offers.length > 0 && (
        <>
          <div style={section}>{card.offerLabel}</div>
          {card.offers.map((r, i) => (
            <Focusable key={i} tabIndex={0}>
              <KeyValue {...r} />
            </Focusable>
          ))}
        </>
      )}
      {q.buildDate && (
        <div style={{ fontSize: 11, color: gray, marginTop: 7 }}>
          Данные билдов · {q.buildDate}
        </div>
      )}
      {card.message && (
        <div style={{ marginTop: 7, color: app.view.warning ? warm : blue }}>
          {card.message}
        </div>
      )}
      {q.reason && localizeMoney(q.reason) !== card.message && (
        <div style={{ marginTop: 5, color: gray, fontSize: 12 }}>
          {localizeMoney(q.reason)}
        </div>
      )}
      {q.basis === 'model' && (
        <div style={{ color: gray, fontSize: 12, marginTop: 7 }}>
          Процент отражает полезность свойств. Цена модели приблизительна.
        </div>
      )}
    </div>
  );
}

const verdictColors = {
  go: '#81e9c2',
  risk: warm,
  unknown: warm,
  stop: '#ffaaa2',
} as const;

export function Craft({ plan }: { plan: NonNullable<Runtime['craft']> }) {
  const title = craftTitle(plan);
  const color = plan.verdict ? verdictColors[plan.verdict] : blue;
  const chance = (n: number) => number(n * 100) + '%';
  const cost = (label: string, n: number) =>
    localRow({ label, value: number(n) + ' ex' });
  return (
    <div style={{ ...box, borderLeft: '3px solid ' + color }}>
      <Focusable tabIndex={0}>
        <div style={{ ...row, alignItems: 'center' }}>
          <strong style={{ color, fontSize: 17 }}>{title}</strong>
          <span style={{ fontSize: 11, color: gray }}>Модель</span>
        </div>
        {plan.next && (
          <div style={section}>
            <div style={{ fontSize: 12, color: gray }}>
              {plan.verdict === 'unknown' ? 'В расчёте' : 'Следующий шаг'} · 1 шт.
            </div>
            <div style={{ fontSize: 16 }}>
              <Icon id={moneyInfo(plan.nextId ?? plan.next).icon} size={23} />
              {plan.next}
            </div>
            {plan.firstCost != null && (
              <KeyValue {...cost('Цена шага', plan.firstCost)} />
            )}
            {plan.firstChance != null && (
              <KeyValue label="Шанс цели на шаге" value={chance(plan.firstChance)} />
            )}
          </div>
        )}
        <div style={{ marginTop: 5 }}>{plan.reason}</div>
        {plan.next && plan.verdict === 'risk' && (
          <div style={{ color: gray }}>После одной сферы оцените вещь заново.</div>
        )}
      </Focusable>
      {plan.target && (
        <Focusable tabIndex={0}>
          <div style={section}>Цель · {plan.target}</div>
          {plan.chance != null && (
            <>
              <KeyValue label="Шанс за весь план" value={chance(plan.chance)} />
              <div
                style={{
                  height: 5,
                  borderRadius: 4,
                  background: '#34506a',
                  marginTop: 7,
                }}
              >
                <div
                  style={{
                    height: 5,
                    borderRadius: 4,
                    width: Math.max(0, Math.min(100, plan.chance * 100)) + '%',
                    background: blue,
                  }}
                />
              </div>
            </>
          )}
          {plan.cost != null && <KeyValue {...cost('Макс. расход', plan.cost)} />}
          {plan.estimate != null && (
            <KeyValue {...cost('Средняя выгода', plan.estimate)} />
          )}
          {plan.expensive != null && plan.threshold != null && (
            <KeyValue
              iconLeft
              icon={moneyInfo('ex').icon}
              label={
                'Шанс цены ≥ ' +
                number(plan.threshold) +
                ' ' +
                countedMoney('ex', number(plan.threshold))
              }
              value={chance(plan.expensive)}
            />
          )}
          {plan.chance != null && (
            <div style={{ fontSize: 12, color: gray, marginTop: 7 }}>
              Шанс получить свойство не гарантирует продажу.
            </div>
          )}
        </Focusable>
      )}
    </div>
  );
}
