import type { Locale } from '@qhse/shared';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { type Credentials, DeviceSession, deviceIdOf } from './src/auth/device-session';
import { deviceLocale, I18nProvider, i18nOf } from './src/i18n/i18n';
import {
  workspaceActions,
  openWorkspace,
  type Workspace,
  type WorkspaceDeps,
} from './src/app/workspace';
import { BlockedScreen } from './src/screens/BlockedScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { QueueScreen } from './src/screens/QueueScreen';
import {
  assertEncryptionAvailable,
  DatabaseUnreadableError,
  EncryptionUnavailableError,
} from './src/storage/encrypted-database';
import { Loading, theme } from './src/ui/components';

export interface AppDeps extends WorkspaceDeps {
  allowInsecure: boolean;
  appVersion: string;
  deviceLabel: string;
  /** Language before any profile says otherwise. */
  initialLocale?: Locale;
}

type Phase =
  | { name: 'checking' }
  | { name: 'blocked'; reason: 'encryption' | 'unreadable' }
  | { name: 'signedOut'; failure?: string }
  | { name: 'opening' }
  | { name: 'ready'; workspace: Workspace; view: 'home' | 'queue' };

/** The failure of an opening that must stop the application instead of a retry. */
function blockingReason(error: unknown): 'encryption' | 'unreadable' | null {
  if (error instanceof EncryptionUnavailableError) return 'encryption';
  if (error instanceof DatabaseUnreadableError) return 'unreadable';
  return null;
}

export default function App({ deps }: { deps: AppDeps }) {
  const [phase, setPhase] = useState<Phase>({ name: 'checking' });
  const [locale, setLocale] = useState<Locale>(deps.initialLocale ?? deviceLocale());
  const session = useRef<DeviceSession | null>(null);
  const deviceId = useRef<string | null>(null);

  const open = useCallback(
    async (current: DeviceSession) => {
      const profile = current.profile;
      if (!profile || !deviceId.current) return;
      setPhase({ name: 'opening' });
      try {
        const workspace = await openWorkspace(deps, current, profile, deviceId.current);
        if (profile.user.locale) setLocale(profile.user.locale);
        setPhase({ name: 'ready', workspace, view: 'home' });
      } catch (error) {
        const reason = blockingReason(error);
        if (reason) {
          setPhase({ name: 'blocked', reason });
          return;
        }
        throw error;
      }
    },
    [deps],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Before any screen: without SQLCipher, nothing is ever written.
        await assertEncryptionAvailable(deps.driver);
      } catch (error) {
        if (!cancelled)
          setPhase({ name: 'blocked', reason: blockingReason(error) ?? 'encryption' });
        return;
      }
      deviceId.current = await deviceIdOf(deps.secrets, deps.newUuid);
      const current = new DeviceSession({
        fetch: deps.fetch,
        secrets: deps.secrets,
        allowInsecure: deps.allowInsecure,
        device: { id: deviceId.current, label: deps.deviceLabel, appVersion: deps.appVersion },
      });
      session.current = current;
      const resumed = await current.resume();
      if (cancelled) return;
      if (resumed) await open(current);
      else setPhase({ name: 'signedOut' });
    })();
    return () => {
      cancelled = true;
    };
  }, [deps, open]);

  const login = useCallback(
    async (credentials: Credentials) => {
      const current = session.current;
      if (!current) return;
      await current.login(credentials);
      await open(current);
    },
    [open],
  );

  const workspace = phase.name === 'ready' ? phase.workspace : null;
  const actions = useMemo(
    () =>
      workspace && session.current ? workspaceActions(deps, session.current, workspace) : null,
    [deps, workspace],
  );

  const logout = useCallback(async () => {
    if (!workspace || !session.current) return;
    await session.current.logout();
    // The database stays on the device, closed: the same account finds its entries again.
    await workspace.connection.close();
    setPhase({ name: 'signedOut' });
  }, [workspace]);

  const chooseLocale = useCallback(
    (next: Locale) => {
      setLocale(next);
      actions?.saveLocale(next).catch(() => undefined);
    },
    [actions],
  );

  const i18n = i18nOf(locale);
  let screen;
  switch (phase.name) {
    case 'checking':
      screen = <Loading label={i18n.text.boot.checking} />;
      break;
    case 'opening':
      screen = <Loading label={i18n.text.boot.opening} />;
      break;
    case 'blocked':
      screen = <BlockedScreen reason={phase.reason} />;
      break;
    case 'signedOut':
      screen = <LoginScreen onSubmit={login} onLocale={setLocale} />;
      break;
    case 'ready':
      screen =
        phase.view === 'queue' && actions ? (
          <QueueScreen
            load={actions.events}
            send={actions.send}
            onBack={() => setPhase({ ...phase, view: 'home' })}
          />
        ) : actions ? (
          <HomeScreen
            tenantName={phase.workspace.profile.tenant.name}
            email={phase.workspace.profile.user.email}
            loadSites={actions.loadSites}
            refreshPack={actions.refreshPack}
            summary={actions.summary}
            onOpenQueue={() => setPhase({ ...phase, view: 'queue' })}
            onLocale={chooseLocale}
            logout={{ pendingCount: actions.pendingCount, onLogout: logout }}
          />
        ) : null;
      break;
  }

  return (
    <SafeAreaProvider>
      <I18nProvider locale={locale}>
        <SafeAreaView style={styles.root}>
          <StatusBar style="dark" />
          {screen}
        </SafeAreaView>
      </I18nProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.background },
});
