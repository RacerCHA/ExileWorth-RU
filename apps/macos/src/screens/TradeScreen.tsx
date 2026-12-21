import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { TradeRequest } from '@vaaluation/trade-whispers';
import {
  describeRequest,
  hideoutCommand,
  inviteCommand,
  kickCommand,
  thanksCommand,
  tradeCommand,
  whisperCommand,
} from '@vaaluation/trade-whispers';
import { useLeagues } from '../hooks/useLeagues';
import { gameLabel, resolveLeagueId, selectedLeagueId } from '@vaaluation/shared-types';
import { colors, radii, spacing, typography } from '@vaaluation/ui';
import { useSettings } from '../state/SettingsContext';
import { useTradeRequests } from '../hooks/useTradeRequests';
import { sendChatCommand } from '../native/VLTrade';

function ageOf(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  return `${Math.round(minutes / 60)} ч назад`;
}

export function TradeScreen({ onHistory }: { onHistory: () => void }) {
  const { settings, update } = useSettings();
  const enabled = settings.tradeWhispersEnabled;
  const game = settings.game;
  const { leagues } = useLeagues(game);
  const league =
    resolveLeagueId(leagues, selectedLeagueId(settings)) ?? selectedLeagueId(settings);
  const { requests, error, watching, markDone, clear } = useTradeRequests(
    enabled,
    game,
    league,
  );
  const [lastError, setLastError] = useState<string | null>(null);
  const [replyFor, setReplyFor] = useState<string | null>(null);

  const run = useCallback((command: { text: string }) => {
    setLastError(null);
    sendChatCommand(command.text).catch((cause: unknown) => {
      setLastError(
        cause instanceof Error ? cause.message : 'Не удалось отправить команду.',
      );
    });
  }, []);

  const incoming = requests.filter((entry) => entry.request.direction === 'incoming');
  const outgoing = requests.filter((entry) => entry.request.direction === 'outgoing');

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.heading}>Запросы на обмен · {gameLabel(game)}</Text>
          <Text style={styles.hint}>
            {enabled
              ? watching
                ? `Читаем журнал ${gameLabel(game)}${league ? ' · ' + league : ''}.`
                : 'Запуск…'
              : 'Включите отслеживание, чтобы видеть входящие и исходящие торговые сообщения.'}
          </Text>
        </View>
        <Pressable style={styles.button} onPress={onHistory}>
          <Text style={styles.buttonText}>История</Text>
        </Pressable>
        <Pressable
          style={[styles.button, enabled && styles.buttonActive]}
          onPress={() => update({ tradeWhispersEnabled: !enabled })}
        >
          <Text style={styles.buttonText}>{enabled ? 'Вкл.' : 'Выкл.'}</Text>
        </Pressable>
      </View>

      <Text style={styles.privacy}>
        После включения ExileWorth читает журнал игры и сохраняет только торговые
        сообщения. Остальной чат сразу отбрасывается. Данные не отправляются на сервер.
        Каждая кнопка отправляет в чат ровно одну команду.
      </Text>

      {error !== null ? <Text style={styles.error}>{error}</Text> : null}
      {lastError !== null ? <Text style={styles.error}>{lastError}</Text> : null}

      {enabled ? (
        <>
          <View style={styles.utilityRow}>
            <Pressable style={styles.button} onPress={() => run(hideoutCommand())}>
              <Text style={styles.buttonText}>В убежище</Text>
            </Pressable>
            {requests.length > 0 ? (
              <Pressable style={styles.button} onPress={clear}>
                <Text style={styles.buttonText}>Очистить список</Text>
              </Pressable>
            ) : null}
          </View>

          <Section title={`Входящие (${incoming.length})`}>
            {incoming.length === 0 ? (
              <Text style={styles.hint}>
                Здесь появятся сообщения покупателей о ваших объявлениях.
              </Text>
            ) : (
              incoming.map((entry) => (
                <RequestRow
                  key={entry.id}
                  request={entry.request}
                  done={entry.done}
                  showReply={replyFor === entry.id}
                  onToggleReply={() =>
                    setReplyFor(replyFor === entry.id ? null : entry.id)
                  }
                  onCommand={run}
                  quickReplies={settings.quickReplies}
                  thanksMessage={settings.thanksMessage}
                  onDone={() => markDone(entry.id)}
                />
              ))
            )}
          </Section>

          {outgoing.length > 0 ? (
            <Section title={`Исходящие (${outgoing.length})`}>
              {outgoing.map((entry) => (
                <RequestRow
                  key={entry.id}
                  request={entry.request}
                  done={entry.done}
                  showReply={replyFor === entry.id}
                  onToggleReply={() =>
                    setReplyFor(replyFor === entry.id ? null : entry.id)
                  }
                  onCommand={run}
                  quickReplies={settings.quickReplies}
                  thanksMessage={settings.thanksMessage}
                  onDone={() => markDone(entry.id)}
                />
              ))}
            </Section>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function RequestRow({
  request,
  done,
  showReply,
  onToggleReply,
  onCommand,
  quickReplies,
  thanksMessage,
  onDone,
}: {
  request: TradeRequest;
  done: boolean;
  showReply: boolean;
  onToggleReply: () => void;
  onCommand: (command: { text: string }) => void;
  quickReplies: readonly string[];
  thanksMessage: string;
  onDone: () => void;
}) {
  return (
    <View style={[styles.request, done && styles.requestDone]}>
      <View style={styles.requestHeader}>
        <Text style={styles.character} numberOfLines={1}>
          {request.character}
        </Text>
        <Text style={styles.age}>{ageOf(request.receivedAt)}</Text>
      </View>
      <Text style={styles.summary} numberOfLines={2}>
        {describeRequest(request)}
      </Text>
      {request.kind === 'item' && request.stash !== null ? (
        <Text style={styles.stash}>
          Вкладка «{request.stash.tab}» · слева {request.stash.left}, сверху{' '}
          {request.stash.top}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          style={styles.action}
          onPress={() => onCommand(inviteCommand(request))}
        >
          <Text style={styles.actionText}>Пригласить</Text>
        </Pressable>
        <Pressable style={styles.action} onPress={() => onCommand(tradeCommand(request))}>
          <Text style={styles.actionText}>Обмен</Text>
        </Pressable>
        <Pressable style={styles.action} onPress={() => onCommand(kickCommand(request))}>
          <Text style={styles.actionText}>Исключить</Text>
        </Pressable>
        <Pressable
          style={styles.action}
          onPress={() => onCommand(thanksCommand(request, thanksMessage))}
        >
          <Text style={styles.actionText}>Спасибо</Text>
        </Pressable>
        <Pressable style={styles.action} onPress={onToggleReply}>
          <Text style={styles.actionText}>Ответить</Text>
        </Pressable>
        <Pressable style={styles.action} onPress={onDone}>
          <Text style={styles.actionText}>Готово</Text>
        </Pressable>
      </View>

      {showReply ? (
        <View style={styles.replies}>
          {quickReplies.map((reply) => (
            <Pressable
              key={reply}
              style={styles.reply}
              onPress={() => onCommand(whisperCommand(request, reply))}
            >
              <Text style={styles.replyText} numberOfLines={1}>
                {reply}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: spacing.xl },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  headerText: { flex: 1 },
  heading: {
    color: colors.textPrimary,
    fontSize: typography.sizeHeading,
    fontWeight: '700',
  },
  hint: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginTop: 2,
  },
  privacy: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    lineHeight: 16,
    marginBottom: spacing.lg,
  },
  error: {
    color: colors.danger,
    fontSize: typography.sizeCaption,
    marginBottom: spacing.sm,
  },
  utilityRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  section: { marginBottom: spacing.xl },
  sectionTitle: {
    color: colors.textSecondary,
    fontSize: typography.sizeTitle,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  request: {
    backgroundColor: colors.charcoal,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  requestDone: { opacity: 0.5 },
  requestHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  character: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    fontWeight: '600',
    flex: 1,
  },
  age: {
    color: colors.textDisabled,
    fontSize: typography.sizeCaption,
  },
  summary: {
    color: colors.goldBright,
    fontSize: typography.sizeBody,
    marginTop: 2,
  },
  stash: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginTop: 2,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    flexWrap: 'wrap',
  },
  action: {
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  actionText: {
    color: colors.textPrimary,
    fontSize: typography.sizeCaption,
  },
  replies: {
    marginTop: spacing.sm,
    gap: spacing.xs,
  },
  reply: {
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  replyText: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
  },
  button: {
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  buttonActive: {
    backgroundColor: colors.vaalRed,
    borderColor: colors.vaalRedBright,
  },
  buttonText: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
  },
});
