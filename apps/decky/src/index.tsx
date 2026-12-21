import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { callable, definePlugin, useQuickAccessVisible } from '@decky/api';
import {
  ButtonItem,
  DropdownItem,
  Focusable,
  PanelSection,
  PanelSectionRow,
  ToggleField,
} from '@decky/ui';
import { bindings, tabBindings, times, type Binding, type TabBinding } from './panel';
import {
  Details,
  Craft,
  Icon,
  KeyValue,
  blue,
  warm,
  gray,
  white,
  row,
  box,
} from './cards';
import { importBulk, leagues } from './pricing';
import { Runtime } from './runtime';
import { PluginUpdates, type UpdateResult } from './pluginUpdates';
import { version } from '../package.json';

function Brand() {
  return (
    <svg
      viewBox="0 0 32 32"
      width="1.25em"
      height="1.25em"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M27 10 16 4 5 10v12l11 6 11-6"
        stroke={blue}
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path
        d="m11 18 5-6 4 5 8-8"
        stroke={white}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Paste({ app }: { app: Runtime }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [review, setReview] = useState('');
  const [lots, setLots] = useState<ReturnType<typeof importBulk>['rows']>([]);
  const [msg, setMsg] = useState('');
  const bulk = (save: boolean) => {
    if (!text.trim() || (save && review !== text)) return;
    try {
      const data = importBulk(text, app.config.league, save);
      setMsg(
        (save ? 'Обработано · ' : 'Разобрано · ') +
          data.rows.length +
          '  /  Пропущено · ' +
          data.rejected,
      );
      setLots(data.rows.slice(0, 5));
      setReview(!save && data.rows.length ? text : '');
      if (save) setText('');
    } catch {
      setLots([]);
      setMsg('Не удалось разобрать строки. Проверьте формат.');
    }
  };
  return (
    <PanelSection title="Вставка и опт TFT">
      <PanelSectionRow>
        <Focusable
          onActivate={() => ref.current?.focus()}
          onCancel={() => ref.current?.blur()}
        >
          <textarea
            ref={ref}
            aria-label="Описание вещи или оптовые цены"
            maxLength={64000}
            rows={4}
            value={text}
            placeholder={
              'Описание вещи или строки TFT\nWTS 100 Сфера хаоса = 4 Божественная сфера'
            }
            onChange={(event) => {
              setText(event.target.value);
              setMsg('');
              setLots([]);
              setReview('');
            }}
            style={{
              ...box,
              padding: 9,
              boxSizing: 'border-box',
              width: '100%',
              resize: 'vertical',
              fontFamily: 'inherit',
            }}
          />
        </Focusable>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem
          layout="below"
          disabled={!text.trim()}
          onClick={() => {
            void app.capture('manual', text);
            setText('');
            setReview('');
            setMsg('');
            setLots([]);
          }}
        >
          Оценить вставленное
        </ButtonItem>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem
          layout="below"
          disabled={!text.trim()}
          onClick={() => bulk(Boolean(review))}
        >
          {review ? 'Сохранить цены TFT' : 'Разобрать опт TFT'}
        </ButtonItem>
      </PanelSectionRow>
      {msg && (
        <PanelSectionRow>
          <div style={box}>
            {msg}
            {lots.map((lot, i) => (
              <Focusable
                tabIndex={0}
                key={i}
                style={{ marginTop: 10, paddingTop: 7, borderTop: '1px solid #305778' }}
              >
                <strong>
                  <Icon id={lot.icon} />
                  {lot.label}
                </strong>
                {lot.prices.map((r, j) => (
                  <KeyValue key={j} {...r} />
                ))}
              </Focusable>
            ))}
          </div>
        </PanelSectionRow>
      )}
    </PanelSection>
  );
}

const updates = new PluginUpdates(
  version,
  callable<[boolean], UpdateResult>('plugin_update'),
);
const useVisible = useQuickAccessVisible ?? (() => true);

function UpdateSection() {
  const { auto, busy, result } = useSyncExternalStore(
    updates.subscribe,
    updates.snapshot,
  );
  const visible = useVisible();
  useEffect(() => {
    if (visible && auto) void updates.run(false);
  }, [auto, visible]);
  return (
    <PanelSection title={'Плагин Decky · ' + version}>
      <PanelSectionRow>
        <ToggleField
          label="Проверять обновления"
          description="Проверять версию раз в сутки. ZIP скачивается по кнопке. Цены и билды обновляются отдельно."
          checked={auto}
          onChange={(v) => updates.automatic(v)}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem
          disabled={!!busy}
          layout="below"
          onClick={() => void updates.run(true)}
        >
          {busy === 'download'
            ? 'Проверяю и скачиваю…'
            : busy
              ? 'Проверяю версию…'
              : 'Обновить из GitHub'}
        </ButtonItem>
      </PanelSectionRow>
      {result && !busy && (
        <PanelSectionRow>
          <div style={{ ...box, color: result.status === 'error' ? warm : blue }}>
            {result.message}
            {result.status === 'ready' && (
              <>
                <div style={{ color: white }}>Downloads/{result.file}</div>
                <div style={{ marginTop: 6 }}>
                  Для установки откройте Decky → Настройки → Developer → Install Plugin
                  from ZIP File и выберите этот архив.
                </div>
              </>
            )}
          </div>
        </PanelSectionRow>
      )}
    </PanelSection>
  );
}

function Menu({ app }: { app: Runtime }) {
  useSyncExternalStore(app.subscribe, app.snapshot);
  const prefs = app.config;
  const [more, setMore] = useState(false);
  const item = app.view.item;
  const name = (league: string) =>
    league === 'Conquerors of Wraeclast' ? 'Завоеватели Рэкласта' : league;
  return (
    <>
      <PanelSection>
        <PanelSectionRow>
          <Details app={app} />
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => (app.visible ? app.hide() : void app.capture('menu'))}
          >
            {app.visible ? 'Скрыть оверлей' : 'Проверить в игре'}
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => void app.capture('clipboard')}>
            Оценить из буфера
          </ButtonItem>
        </PanelSectionRow>
        {item && (
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => void app.compare()}>
              Уточнить на GGG
            </ButtonItem>
          </PanelSectionRow>
        )}
        {item && item.estimate.basis !== 'exchange' && (
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => void app.plan()}>
              Крафт · рассчитать
            </ButtonItem>
          </PanelSectionRow>
        )}
        {app.active && item && (
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              onClick={() => app.showFromMenu(app.tab === 'craft' ? 'price' : 'craft')}
            >
              {app.tab === 'craft' ? 'Цена поверх игры' : 'Крафт поверх игры'}
            </ButtonItem>
          </PanelSectionRow>
        )}
        {app.craft && (
          <PanelSectionRow>
            <Craft plan={app.craft} />
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <DropdownItem
            label="Лига PoE 2"
            layout="below"
            selectedOption={prefs.league}
            rgOptions={[...new Set([...leagues, prefs.league])].map((data) => ({
              data,
              label: name(data),
            }))}
            onChange={(v) => app.update({ league: v.data })}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ToggleField
            label="Проверять цену сразу на GGG"
            description="При лимите остаётся локальная оценка."
            checked={prefs.auto}
            onChange={(auto) => app.update({ auto })}
          />
        </PanelSectionRow>
      </PanelSection>
      <PanelSection title="Геймпад">
        <PanelSectionRow>
          <DropdownItem
            label="Кнопка оценки"
            description="Освободите кнопку в раскладке Steam Input. Игра тоже получает нажатие."
            selectedOption={prefs.bind}
            rgOptions={bindings.map((data) => ({ data, label: data }))}
            onChange={(v) => app.update({ bind: v.data as Binding })}
          />
        </PanelSectionRow>
        {prefs.bind !== 'Выкл.' && (
          <>
            <PanelSectionRow>
              <DropdownItem
                label="Цена ↔ Крафт"
                description="Переключает вкладку открытого оверлея. Освободите кнопку в Steam Input."
                selectedOption={prefs.tabBind}
                rgOptions={tabBindings(prefs.bind).map((data) => ({ data, label: data }))}
                onChange={(v) => app.update({ tabBind: v.data as TabBinding })}
              />
            </PanelSectionRow>
            <PanelSectionRow>
              <ToggleField
                label="Только пока держу"
                description="Отпустите кнопку оценки, чтобы скрыть оверлей."
                checked={prefs.hold}
                onChange={(hold) => app.update({ hold })}
              />
            </PanelSectionRow>
            <PanelSectionRow>
              <ToggleField
                label="Скрывать кнопкой B"
                description="B также выполнит действие в игре."
                checked={prefs.closeB}
                onChange={(closeB) => app.update({ closeB })}
              />
            </PanelSectionRow>
          </>
        )}
        {(!prefs.hold || prefs.bind === 'Выкл.') && (
          <PanelSectionRow>
            <DropdownItem
              label="Скрытие"
              selectedOption={prefs.seconds}
              rgOptions={times.map((data) => ({
                data,
                label: data ? 'Через ' + data + ' с' : 'Только вручную',
              }))}
              onChange={(v) => app.update({ seconds: v.data })}
            />
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <ToggleField
            label="Панель слева"
            description="Отключите для показа справа."
            checked={prefs.left}
            onChange={(left) => app.update({ left })}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => void app.diagnose()}>
            Проверить захват
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ fontSize: 13, color: gray, lineHeight: 1.5 }}>
            {app.pad}
            {app.diagnostic && <div>{app.diagnostic}</div>}
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setMore(!more)}>
            {more ? 'Свернуть ввод' : 'Вставить текст или цены TFT'}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
      {more && <Paste key={prefs.league} app={app} />}
      <UpdateSection />
      <div style={{ fontSize: 12, textAlign: 'center', color: gray, padding: 10 }}>
        CHApoe Overlay · на базе ExileWorth
      </div>
    </>
  );
}

export default definePlugin(() => {
  const app = new Runtime();
  app.mount();
  return {
    name: 'CHApoe Overlay',
    titleView: (
      <div style={{ ...row, alignItems: 'center' }}>
        <Brand />
        <strong>CHApoe Overlay</strong>
      </div>
    ),
    icon: <Brand />,
    content: <Menu app={app} />,
    onDismount: () => app.dispose(),
  };
});
