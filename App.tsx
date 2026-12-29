/** Step 1: proves the connection. This screen is temporary and is not the real app. */
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { isSmartSchoolUrl, isSiteUrl, WebtopBridge, WebtopError, type FailureKind, type SeenCall } from './src/webtop/bridge.ts';
import { israelToday, studyYear } from './src/webtop/dates.ts';
import { SITE_ORIGIN } from './src/webtop/pageScript.ts';
import type { DisciplineEvent, HomeworkItem } from './src/webtop/parse.ts';
import { isLoggedIn, runProbe, type ProbeResult } from './src/webtop/probe.ts';

const MESSAGES: Record<FailureKind, string> = {
  offline: 'No connection to SmartSchool. Check the internet and try again.',
  expired: 'The login has expired. Log in again.',
  blocked: 'SmartSchool refused the request (possibly its firewall).',
  unexpected: 'SmartSchool replied in a form the app did not expect.',
  timeout: 'SmartSchool did not answer in time. Try again.',
  page: 'The page did not load. Check the internet and reload.',
};
const failureText = (e: unknown) =>
  e instanceof WebtopError ? MESSAGES[e.kind] + (e.http ? ` (HTTP ${e.http})` : '') : 'Something went wrong in the app.';

export default function App() {
  const web = useRef<WebView<object>>(null);
  const canGoBack = useRef(false);
  const busyRef = useRef(false);
  const loadFailed = useRef(false);
  const [seen, setSeen] = useState<Record<string, SeenCall>>({});
  const [status, setStatus] = useState('Loading the SmartSchool page...');
  const [busy, setBusy] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [pageProblem, setPageProblem] = useState<string | null>(null);

  const bridge = useMemo(
    () =>
      new WebtopBridge({
        nonce: `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
        inject: (script) => web.current?.injectJavaScript(script),
        onSeen: (c) => setSeen((all) => ({ ...all, [`${c.screen} ${c.method} ${c.path} ${c.http}`]: c })),
      }),
    [],
  );

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showResults) setShowResults(false);
      else if (canGoBack.current) web.current?.goBack();
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [showResults]);

  async function exclusive(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setStatus(failureText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const checkLogin = () =>
    exclusive(async () => {
      setStatus((await isLoggedIn(bridge)) ? '✓ Logged in. Tap "Test".' : 'Not logged in yet. Log in on the page below.');
    });

  const test = () =>
    exclusive(async () => {
      setStatus('Checking the login...');
      if (!(await isLoggedIn(bridge))) {
        setStatus('Not logged in yet. Log in below, then tap "Test".');
        return;
      }
      setStatus('Fetching homework and discipline events...');
      const r = await runProbe(bridge, studyYear(israelToday()));
      setResult(r);
      setShowResults(true);
      setStatus(r.children.length ? '✓ Test finished.' : 'Could not read the list of children. Copy the report.');
    });

  const copyReport = async () => {
    const report = { app: 'step 1', page: pageProblem ?? 'ok', ourCalls: result?.report ?? 'not run', websiteCalls: Object.values(seen) };
    try {
      await Clipboard.setStringAsync(JSON.stringify(report, null, 1));
      setStatus('✓ Report copied. It has field names and types only.');
    } catch {
      setStatus('Could not copy the report.');
    }
  };

  const pageFailed = (what: string) => {
    loadFailed.current = true;
    setPageProblem(what);
    setStatus(`The page did not load: ${what}. Tap "Reload".`);
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.screen}>
        <StatusBar style="dark" />
        <Text style={styles.status}>{status}</Text>
        <View style={styles.bar}>
          <Button label={busy ? 'Working...' : 'Test'} onPress={test} disabled={busy} />
          <Button label={showResults ? 'Website' : 'Results'} onPress={() => setShowResults(!showResults)} disabled={!result} />
          <Button label={`Copy report (${Object.keys(seen).length})`} onPress={copyReport} />
          <Button
            label="Reload"
            onPress={() => {
              setPageProblem(null);
              web.current?.reload();
            }}
          />
        </View>
        <View style={styles.fill}>
          <WebView<object>
            ref={web}
            style={styles.fill}
            source={{ uri: `${SITE_ORIGIN}/account/login` }}
            originWhitelist={['https://*']}
            injectedJavaScriptBeforeContentLoaded={bridge.installScript}
            onMessage={(e) => bridge.receive(e.nativeEvent.url, e.nativeEvent.data)}
            onShouldStartLoadWithRequest={(r) => {
              if (r.isTopFrame === false || isSmartSchoolUrl(r.url)) return true;
              setStatus('A link outside SmartSchool was not opened.');
              return false;
            }}
            onNavigationStateChange={(n) => {
              canGoBack.current = n.canGoBack;
            }}
            onLoadStart={() => {
              loadFailed.current = false;
            }}
            onLoadEnd={(e) => {
              if (!loadFailed.current && isSiteUrl(e.nativeEvent.url)) void checkLogin();
            }}
            onHttpError={(e) => pageFailed(`HTTP ${e.nativeEvent.statusCode}`)}
            onError={() => pageFailed('no connection')}
            onRenderProcessGone={() => pageFailed('the page crashed')}
            allowFileAccess={false}
            saveFormDataDisabled
            setSupportMultipleWindows={false}
          />
          {showResults && result && <Results result={result} />}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Button(p: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={p.onPress} disabled={p.disabled} style={[styles.button, p.disabled && styles.off]}>
      <Text style={styles.buttonText}>{p.label}</Text>
    </Pressable>
  );
}

function Results({ result }: { result: ProbeResult }) {
  return (
    <ScrollView style={styles.results} contentContainerStyle={styles.resultsBody}>
      {result.children.length === 0 && <Text style={styles.bad}>The list of children could not be read.</Text>}
      {result.children.map((c) => (
        <View key={c.child.id}>
          <Text style={styles.h1}>{`${c.child.firstName} ${c.child.lastName}`}</Text>
          <Section title="Homework, last week and this week" data={c.homework} empty="Loaded: no homework." row={homeworkRow} />
          <Section title="Discipline events (dashboard route)" data={c.disciplineDashboard} empty="Loaded: no events." row={eventRow} />
          <Section title="Discipline events (PupilCard route)" data={c.disciplineCard} empty="Loaded: no events." row={eventRow} />
        </View>
      ))}
    </ScrollView>
  );
}

const homeworkRow = (h: HomeworkItem) =>
  [h.date, h.subject, h.teacher, h.text, h.fileCount ? `קבצים: ${h.fileCount}` : ''].filter(Boolean).join(' · ');
const eventRow = (e: DisciplineEvent) =>
  [e.date, e.type, e.hour, e.subject, e.teacher, e.remark, e.justified ? 'מוצדק' : ''].filter(Boolean).join(' · ');

function Section<T>(p: { title: string; data: { items: T[] } | { failure: WebtopError }; empty: string; row: (item: T) => string }) {
  return (
    <View>
      <Text style={styles.h2}>{'items' in p.data ? `${p.title}: ${p.data.items.length}` : p.title}</Text>
      {'failure' in p.data ? (
        <Text style={styles.bad}>{`Could not load. ${failureText(p.data.failure)}`}</Text>
      ) : p.data.items.length === 0 ? (
        <Text>{p.empty}</Text>
      ) : (
        p.data.items.map((item, i) => (
          <Text key={i} style={styles.row}>
            {p.row(item)}
          </Text>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  fill: { flex: 1 },
  status: { paddingHorizontal: 12, paddingVertical: 8, fontSize: 15, color: '#111' },
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 8, paddingBottom: 8 },
  button: { backgroundColor: '#1d4ed8', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 12 },
  off: { opacity: 0.4 },
  buttonText: { color: '#fff', fontWeight: '600' },
  results: { ...StyleSheet.absoluteFill, backgroundColor: '#fff' },
  resultsBody: { padding: 14, paddingBottom: 40 },
  h1: { fontSize: 20, fontWeight: '700', marginTop: 12 },
  h2: { fontSize: 15, fontWeight: '600', marginTop: 14, marginBottom: 4 },
  row: { writingDirection: 'rtl', textAlign: 'right', paddingVertical: 6, borderBottomWidth: 1, borderColor: '#e5e7eb' },
  bad: { color: '#b91c1c' },
});
