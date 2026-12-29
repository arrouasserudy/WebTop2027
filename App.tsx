import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { childKey, newIds } from './src/state/saved.ts';
import { Button, Chip, Problem, T, useTheme } from './src/ui/kit.tsx';
import { FAILURE_TEXT } from './src/ui/messages.ts';
import { DisciplineScreen, HomeScreen, HomeworkScreen } from './src/ui/screens.tsx';
import { api, app, bridge, gate, openPage, page } from './src/ui/services.ts';
import { isSiteUrl, isSmartSchoolUrl, WebtopError, type FailureKind, type SeenCall } from './src/webtop/bridge.ts';
import { studyYear, sundayOf } from './src/webtop/dates.ts';
import { LOGIN_URL, WORK_URL } from './src/webtop/pageScript.ts';
import { runProbe, type ReportLine } from './src/webtop/probe.ts';

type Tab = 'home' | 'homework' | 'discipline';
/** 'login' and 'site' show the SmartSchool page itself. In 'app' it works out of sight, underneath. */
type View_ = 'app' | 'login' | 'site';
const CLEAR_PAGE_STORAGE = 'try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} true;';

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const t = useTheme();
  const state = useSyncExternalStore(app.subscribe, app.getState);
  const [view, setView] = useState<View_>('app');
  const [tab, setTab] = useState<Tab>('home');
  const [menu, setMenu] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const today = app.today();
  const [sunday, setSunday] = useState(() => sundayOf(today));

  const web = useRef<WebView<object>>(null);
  const canGoBack = useRef(false);
  const [webKey, setWebKey] = useState(0);
  // Turning on "incognito" for one load is how the WebView deletes all its cookies.
  const [wiping, setWiping] = useState(false);
  const [pageProblem, setPageProblem] = useState<FailureKind | null>(null);
  const [siteNote, setSiteNote] = useState<string | null>(null);
  const seen = useRef<Record<string, SeenCall>>({});
  const probe = useRef<ReportLine[]>([]);
  const [probing, setProbing] = useState(false);

  const { saved, problem, refreshing } = state;
  const child = saved.selected;

  useEffect(() => {
    page.inject = (script) => web.current?.injectJavaScript(script);
    page.remount = () => {
      setPageProblem(null);
      setWebKey((k) => k + 1);
    };
    page.onSeen = (c) => {
      seen.current[`${c.screen} ${c.method} ${c.path} ${c.http}`] = c;
    };
    void app.refresh();
  }, []);

  // First use: nothing to show yet, so go straight to the login page.
  useEffect(() => {
    if (problem === 'expired' && saved.children.length === 0 && view === 'app') openLogin();
  }, [problem, saved.children.length, view]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Events count as looked at once the discipline tab is left, so the "new" marks stay while reading.
  const looking = view === 'app' && tab === 'discipline' ? child : null;
  useEffect(() => {
    if (!looking) return;
    return () => app.markSeen(looking);
  }, [looking]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        setNow(Date.now());
        if (view === 'app') app.refreshIfOld();
      } else if (s === 'background' && looking) {
        app.markSeen(looking);
      }
    });
    return () => sub.remove();
  }, [view, looking]);

  // While the login page is open, notice when the login succeeds.
  useEffect(() => {
    if (view !== 'login' || wiping) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const ok = AppState.currentState === 'active' && (await api.isLoggedIn().catch(() => false));
      if (stopped) return;
      if (!ok) {
        timer = setTimeout(check, 4000);
        return;
      }
      // Loading a page makes the WebView write its cookies to disk, so the login survives closing the app.
      openPage('work');
      // Before leaving the login view, because refresh clears "expired", which would reopen it.
      void app.refresh();
      setView('app');
    };
    timer = setTimeout(check, 3000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [view, wiping]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (menu) setMenu(false);
      else if (view !== 'app' && canGoBack.current) web.current?.goBack();
      else if (view !== 'app' && saved.children.length > 0) closeSite();
      else if (view === 'app' && tab !== 'home') setTab('home');
      else return false;
      return true;
    });
    return () => sub.remove();
  });

  const pageFailed = (kind: FailureKind) => {
    setPageProblem(kind);
    gate.failed(kind);
  };
  const openLogin = () => {
    openPage('login');
    setView('login');
  };
  const closeSite = () => {
    setSiteNote(null);
    openPage('work');
    void app.refresh();
    setView('app');
  };
  const openTab = (next: Tab) => {
    setTab(next);
    if (next === 'homework') setSunday(sundayOf(today));
  };

  const logout = () => {
    setMenu(false);
    Alert.alert('התנתקות', 'ההתחברות וכל הנתונים השמורים יימחקו מהטלפון. בסמארטסקול לא יימחק דבר.', [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'התנתקות ומחיקה',
        style: 'destructive',
        onPress: () => {
          app.forgetEverything();
          seen.current = {};
          probe.current = [];
          setTab('home');
          setWiping(true);
          bridge.log.clear();
          openLogin();
        },
      },
    ]);
  };

  const runCheck = async () => {
    setProbing(true);
    setSiteNote('בודק...');
    try {
      await gate.ready();
      if (!(await api.isLoggedIn())) {
        setSiteNote('לא מחוברים. התחברו בדף ונסו שוב.');
        return;
      }
      probe.current = (await runProbe(bridge, studyYear(today))).report;
      const bad = probe.current.filter((r) => r.http !== undefined && r.outcome !== 'ok').length;
      setSiteNote(bad ? `הבדיקה הסתיימה. ${bad} בקשות לא הצליחו. אפשר להעתיק דוח.` : 'הבדיקה הסתיימה בהצלחה. אפשר להעתיק דוח.');
    } catch (e) {
      setSiteNote(FAILURE_TEXT[e instanceof WebtopError ? e.kind : 'unexpected']);
    } finally {
      setProbing(false);
    }
  };
  const copyReport = async () => {
    const report = { version: '1.0.1', problem, parts: Object.values(state.sectionProblems), lastCalls: [...bridge.log.values()], check: probe.current, websiteCalls: Object.values(seen.current) };
    try {
      await Clipboard.setStringAsync(JSON.stringify(report, null, 1));
      setSiteNote('הדוח הועתק. יש בו שמות שדות וסוגים בלבד, בלי נתונים.');
    } catch {
      setSiteNote('ההעתקה לא הצליחה.');
    }
  };

  const screen = child ? { state, app, child, today, now, onLogin: openLogin } : null;
  const newCount = child ? newIds(saved, child).size : 0;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: t.bg }]}>
      <StatusBar style="auto" />

      {view !== 'app' && (
        <View style={styles.siteBar}>
          <T bold>{view === 'login' ? 'התחברות לסמארטסקול' : 'אתר סמארטסקול'}</T>
          {view === 'login' && !pageProblem && <T size={13} color={t.soft}>ההתחברות היא בדף של סמארטסקול. האפליקציה לא רואה ולא שומרת את הסיסמה.</T>}
          {view === 'site' && <T size={13} color={t.soft}>{siteNote ?? 'פתחו את מסכי הלוח והחופשות ואז העתיקו דוח. פתיחת הודעה תסמן אותה כנקראה.'}</T>}
          {pageProblem && <Problem kind={pageProblem} onRetry={() => gate.reload()} onLogin={() => gate.reload()} />}
          <View style={styles.wrap}>
            {view === 'site' && <Button label="בדיקה" onPress={() => void runCheck()} disabled={probing} />}
            {view === 'site' && <Button kind="quiet" label="העתקת דוח" onPress={() => void copyReport()} />}
            {(view === 'site' || saved.children.length > 0) && <Button kind="quiet" label="חזרה" onPress={closeSite} />}
          </View>
        </View>
      )}

      <View style={styles.fill}>
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents={view === 'app' ? 'none' : 'auto'}
          importantForAccessibility={view === 'app' ? 'no-hide-descendants' : 'auto'}
        >
          <WebView<object>
            key={webKey}
            ref={web}
            style={styles.fill}
            source={{ uri: bridge.keepSession ? WORK_URL : LOGIN_URL }}
            incognito={wiping}
            originWhitelist={['https://*']}
            injectedJavaScriptBeforeContentLoaded={bridge.installScript()}
            onMessage={(e) => bridge.receive(e.nativeEvent.url, e.nativeEvent.data)}
            onShouldStartLoadWithRequest={(r) => {
              if (isSmartSchoolUrl(r.url)) return true;
              setSiteNote('קישור מחוץ לסמארטסקול לא נפתח.');
              return false;
            }}
            onNavigationStateChange={(n) => {
              canGoBack.current = n.canGoBack;
            }}
            onLoadEnd={(e) => {
              if (wiping) {
                web.current?.injectJavaScript(CLEAR_PAGE_STORAGE);
                setTimeout(() => {
                  setWiping(false);
                  gate.reload();
                }, 400);
              } else if (isSiteUrl(e.nativeEvent.url)) {
                gate.loaded();
              }
            }}
            onHttpError={(e) => {
              const code = e.nativeEvent.statusCode;
              if (code === 403) pageFailed('blocked');
              else if (code >= 500) pageFailed('unexpected');
            }}
            onError={() => pageFailed('offline')}
            onRenderProcessGone={() => pageFailed('page')}
            allowFileAccess={false}
            saveFormDataDisabled
            setSupportMultipleWindows={false}
          />
        </View>

        {view === 'app' && (
          <View style={[StyleSheet.absoluteFill, styles.rtl, { backgroundColor: t.bg }]}>
            <View style={styles.header}>
              <View style={styles.childRow}>
                {saved.children.length > 1
                  ? saved.children.map((c) => <Chip key={childKey(c)} label={c.firstName} on={childKey(c) === child} onPress={() => app.select(childKey(c))} />)
                  : <T bold size={20}>{saved.children[0]?.firstName ?? 'Webtop'}</T>}
              </View>
              {refreshing && <ActivityIndicator color={t.accent} accessibilityLabel="מתעדכן" />}
              <Button kind="quiet" label="⋮" accessibilityLabel="תפריט" onPress={() => setMenu(!menu)} />
            </View>
            {menu && (
              <View style={[styles.menu, { backgroundColor: t.card, borderColor: t.line }]}>
                <Button kind="quiet" label="אתר סמארטסקול ובדיקת חיבור" onPress={() => { setMenu(false); setView('site'); }} />
                <Button kind="quiet" label="התנתקות ומחיקת הנתונים" onPress={logout} />
              </View>
            )}

            <ScrollView
              key={`${tab} ${child} ${sunday}`}
              contentContainerStyle={styles.content}
              refreshControl={<RefreshControl refreshing={false} onRefresh={() => void app.refresh()} colors={[t.accent]} progressBackgroundColor={t.card} />}
            >
              {problem && <Problem kind={problem} note={child ? 'מוצגים נתונים שמורים.' : undefined} onRetry={() => void app.refresh()} onLogin={openLogin} busy={refreshing} />}
              {!screen ? (
                <T color={t.soft}>{refreshing ? 'טוען...' : problem ? '' : 'לא נמצאו ילדים בחשבון הזה.'}</T>
              ) : tab === 'home' ? (
                <HomeScreen {...screen} openDiscipline={() => openTab('discipline')} />
              ) : tab === 'homework' ? (
                <HomeworkScreen {...screen} sunday={sunday} setSunday={setSunday} />
              ) : (
                <DisciplineScreen {...screen} />
              )}
            </ScrollView>

            <View accessibilityRole="tablist" style={[styles.tabs, { borderColor: t.line, backgroundColor: t.card }]}>
              <TabButton label="בית" on={tab === 'home'} onPress={() => openTab('home')} />
              <TabButton label="שיעורי בית" on={tab === 'homework'} onPress={() => openTab('homework')} />
              <TabButton label={newCount ? `משמעת (${newCount})` : 'משמעת'} on={tab === 'discipline'} onPress={() => openTab('discipline')} />
            </View>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

function TabButton(p: { label: string; on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected: p.on }} onPress={p.onPress} style={[styles.tab, { borderColor: p.on ? t.accent : 'transparent' }]}>
      <T bold={p.on} color={p.on ? t.accent : t.soft}>{p.label}</T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  rtl: { direction: 'rtl' },
  fill: { flex: 1 },
  siteBar: { direction: 'rtl', padding: 12, gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 8 },
  childRow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  menu: { marginHorizontal: 16, padding: 10, gap: 8, borderRadius: 14, borderWidth: 1 },
  content: { padding: 16, paddingTop: 4, gap: 10, paddingBottom: 32 },
  tabs: { flexDirection: 'row', borderTopWidth: 1 },
  tab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', borderTopWidth: 3 },
});
