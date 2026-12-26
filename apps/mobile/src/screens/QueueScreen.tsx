import type { SyncEvent, SyncRunReport } from '@qhse/sync';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { ApiFailure } from '../api/http';
import { useI18n } from '../i18n/i18n';
import { fill } from '../i18n/messages';
import { Body, Button, Card, Heading, Notice, theme } from '../ui/components';

export interface QueueScreenProps {
  load: () => Promise<SyncEvent[]>;
  /** Sends what can leave now, without waiting for the delay between attempts. */
  send: () => Promise<SyncRunReport>;
  onBack: () => void;
}

/** The queue of the device: each entry with its status and, when refused, why. */
export function QueueScreen({ load, send, onBack }: QueueScreenProps) {
  const i18n = useI18n();
  const { text } = i18n;
  const [events, setEvents] = useState<SyncEvent[] | null>(null);
  const [report, setReport] = useState<SyncRunReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setEvents((await load()).filter((event) => event.discarded === null));
  }, [load]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      setReport(await send());
    } catch (failure) {
      setError(
        failure instanceof ApiFailure ? i18n.failure(failure.failure) : text.failures.unknown,
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const stopped = report
    ? fill(text.queue.stopped[report.stopped], {
        date: report.retryAt ? i18n.dateTime(report.retryAt) : '',
      })
    : null;

  return (
    <View style={styles.container}>
      <Heading>{text.queue.title}</Heading>
      <View style={styles.actions}>
        <Button label={text.queue.back} variant="secondary" onPress={onBack} />
        <Button
          label={busy ? text.queue.retrying : text.queue.retry}
          busy={busy}
          onPress={() => void retry()}
        />
      </View>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {stopped ? (
        <Notice tone={report?.stopped === 'idle' ? 'info' : 'warning'}>{stopped}</Notice>
      ) : null}
      <FlatList
        data={events ?? []}
        keyExtractor={(event) => event.id}
        ListEmptyComponent={events ? <Body muted>{text.queue.empty}</Body> : undefined}
        renderItem={({ item }) => (
          <Card>
            <View style={styles.row}>
              <Text style={styles.kind}>{item.kind}</Text>
              <Text style={[styles.status, item.status === 'SYNCED' ? null : styles.statusOpen]}>
                {text.queue.statuses[item.status]}
              </Text>
            </View>
            <Body muted>
              {fill(text.queue.recordedAt, { date: i18n.dateTime(item.recordedAt) })}
            </Body>
            {item.attempts > 0 ? (
              <Body muted>{fill(text.queue.attempts, { count: item.attempts })}</Body>
            ) : null}
            {item.result && item.status !== 'SYNCED' && item.status !== 'PENDING' ? (
              <Body>{i18n.refusal(item.result)}</Body>
            ) : null}
          </Card>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: theme.space * 1.5 },
  actions: { flexDirection: 'row', gap: theme.space, marginBottom: theme.space, flexWrap: 'wrap' },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: theme.space },
  kind: { fontSize: 16, fontWeight: '600', color: theme.ink, flexShrink: 1 },
  status: { fontSize: 15, fontWeight: '700', color: theme.muted },
  statusOpen: { color: theme.warning },
});
