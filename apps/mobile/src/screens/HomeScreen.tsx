import type { Locale } from '@qhse/shared';
import type { SyncSummary } from '@qhse/sync';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ApiFailure } from '../api/http';
import { useI18n } from '../i18n/i18n';
import { fill } from '../i18n/messages';
import type { HomeSite, PackRefresh } from '../offline/packs';
import { Body, Button, Card, Heading, Notice, theme } from '../ui/components';
import { LanguageSwitch } from './LanguageSwitch';
import { LogoutButton, type LogoutButtonProps } from './LogoutButton';

export interface HomeScreenProps {
  tenantName: string;
  email: string;
  loadSites: () => Promise<{ sites: HomeSite[]; online: boolean }>;
  refreshPack: (siteId: string) => Promise<PackRefresh>;
  summary: () => Promise<SyncSummary>;
  onOpenQueue: () => void;
  onLocale: (locale: Locale) => void;
  logout: LogoutButtonProps;
}

/** Entries not yet accepted by the server, whatever their state. */
export function openEntries(summary: SyncSummary): number {
  return (
    summary.LOCAL + summary.PENDING + summary.CONFLICT + summary.REJECTED + summary.NEEDS_ATTENTION
  );
}

export function HomeScreen(props: HomeScreenProps) {
  const i18n = useI18n();
  const { text } = i18n;
  const { loadSites, refreshPack, summary } = props;
  const [sites, setSites] = useState<HomeSite[] | null>(null);
  const [online, setOnline] = useState(true);
  const [counts, setCounts] = useState<SyncSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busySite, setBusySite] = useState<string | null>(null);

  const describe = useCallback(
    (failure: unknown) =>
      failure instanceof ApiFailure ? i18n.failure(failure.failure) : text.failures.unknown,
    [i18n, text],
  );

  const reload = useCallback(async () => {
    setError(null);
    setCounts(await summary());
    try {
      const result = await loadSites();
      setSites(result.sites);
      setOnline(result.online);
    } catch (failure) {
      setError(`${text.home.sitesFailed} ${describe(failure)}`);
    }
  }, [describe, loadSites, summary, text]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const download = async (siteId: string) => {
    setBusySite(siteId);
    setNotice(null);
    setError(null);
    try {
      const result = await refreshPack(siteId);
      if (result.kind === 'withdrawn') {
        setNotice(text.home.withdrawn);
        setSites((current) => current?.filter((site) => site.id !== siteId) ?? null);
      } else {
        const fetchedAt = result.entry.fetchedAt;
        setSites(
          (current) =>
            current?.map((site) => (site.id === siteId ? { ...site, fetchedAt } : site)) ?? null,
        );
      }
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusySite(null);
    }
  };

  const open = counts ? openEntries(counts) : 0;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Heading>{props.tenantName}</Heading>
      <Body muted>{props.email}</Body>
      {!online ? <Notice tone="warning">{text.home.offline}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="info">{notice}</Notice> : null}

      <Card title={text.home.queueTitle}>
        {counts ? (
          <View style={styles.counts}>
            {(['PENDING', 'NEEDS_ATTENTION', 'CONFLICT', 'REJECTED', 'LOCAL'] as const).map(
              (status) => (
                <Body
                  key={status}
                >{`${text.queue.statuses[status]} : ${String(counts[status])}`}</Body>
              ),
            )}
          </View>
        ) : null}
        <Button
          label={text.home.queueOpen}
          variant={open > 0 ? 'primary' : 'secondary'}
          onPress={props.onOpenQueue}
        />
      </Card>

      <Card title={text.home.sitesTitle}>
        {sites?.length === 0 ? <Body muted>{text.home.sitesEmpty}</Body> : null}
        {sites?.map((site) => (
          <View key={site.id} style={styles.site}>
            <Body>{`${site.name} · ${site.companyName}`}</Body>
            <Body muted>
              {site.fetchedAt
                ? fill(text.home.updatedAt, { date: i18n.dateTime(site.fetchedAt) })
                : text.home.notDownloaded}
            </Body>
            {online ? (
              <Button
                label={site.fetchedAt ? text.home.update : text.home.download}
                variant="secondary"
                busy={busySite === site.id}
                disabled={busySite !== null}
                onPress={() => void download(site.id)}
              />
            ) : null}
          </View>
        ))}
        <Button label={text.home.reload} variant="secondary" onPress={() => void reload()} />
      </Card>

      <LogoutButton {...props.logout} />
      <LanguageSwitch onLocale={props.onLocale} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: theme.space * 1.5, gap: theme.space / 2 },
  counts: { gap: 2 },
  site: { borderTopWidth: 1, borderTopColor: theme.line, paddingTop: theme.space / 2, gap: 4 },
});
