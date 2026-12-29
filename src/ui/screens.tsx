import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { disciplineSection, homeworkSection, type Controller, type State } from '../state/controller.ts';
import { byDay, countTypes, homeGroups, homeworkKey, newIds, withIds } from '../state/saved.ts';
import { addDays, dayTitle, shortDate, studyYear, sundayOf, updatedText, weeksBetween } from '../webtop/dates.ts';
import type { FailureKind } from '../webtop/bridge.ts';
import type { DisciplineEvent, HomeworkItem } from '../webtop/parse.ts';
import { Button, Card, Chip, Problem, T, Title, useTheme } from './kit.tsx';

export type ScreenProps = { state: State; app: Controller; child: string; today: string; now: number; onLogin: () => void };

function Updated({ at, now }: { at: number | undefined; now: number }) {
  const t = useTheme();
  return at === undefined ? null : (
    <T size={13} color={t.soft}>
      {updatedText(at, now)}
    </T>
  );
}

/** Shown when a part has never been loaded: loading, or not loaded yet. Never "nothing here". */
function NotLoaded({ loading, problem }: { loading: boolean; problem?: FailureKind }) {
  const t = useTheme();
  return <T color={t.soft}>{problem === 'denied' ? 'לא זמין לחשבון הזה' : loading ? 'טוען...' : 'עדיין לא נטען'}</T>;
}

function Homework({ item, app, child, done, showDay, today }: { item: HomeworkItem; app: Controller; child: string; done: boolean; showDay?: boolean; today: string }) {
  const t = useTheme();
  const files = item.fileNames.length ? item.fileNames.join(', ') : String(item.fileCount);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityHint="סימון כבוצע, נשמר רק בטלפון"
      onPress={() => app.toggleDone(child, homeworkKey(item))}
      style={styles.item}
    >
      <View style={[styles.box, { borderColor: done ? t.accent : t.soft, backgroundColor: done ? t.accent : 'transparent' }]}>
        {done && <T size={14} bold color={t.onAccent}>✓</T>}
      </View>
      <View style={styles.grow}>
        <T bold color={done ? t.soft : t.text}>{item.subject || 'ללא מקצוע'}</T>
        {!!item.text && <T color={done ? t.soft : t.text} style={done && styles.struck}>{item.text}</T>}
        <T size={13} color={t.soft}>{[showDay ? dayTitle(item.date, today) : '', item.teacher].filter(Boolean).join(' · ')}</T>
        {item.fileCount > 0 && <T size={13} color={t.soft}>{`קבצים מצורפים: ${files} (לפתיחה באתר)`}</T>}
      </View>
    </Pressable>
  );
}

function Event({ event, isNew, today }: { event: DisciplineEvent; isNew: boolean; today: string }) {
  const t = useTheme();
  const details = [event.hour, event.subject, event.teacher].filter(Boolean).join(' · ');
  const reason = [event.justifiedReason, event.justifiedRemark].filter(Boolean).join(', ');
  return (
    <Card>
      <View style={styles.between}>
        <View style={styles.grow}>
          <T bold size={16}>{event.type || 'אירוע'}</T>
        </View>
        {isNew && (
          <View style={[styles.badge, { backgroundColor: t.accent }]}>
            <T size={13} bold color={t.onAccent}>חדש</T>
          </View>
        )}
      </View>
      <T color={t.soft}>{dayTitle(event.date, today)}</T>
      {!!details && <T>{details}</T>}
      {!!event.remark && <T>{event.remark}</T>}
      {event.justified === true && <T color={t.accent}>{`מוצדק${reason ? `: ${reason}` : ''}`}</T>}
      {event.justified === false && <T color={t.soft}>לא סומן כמוצדק</T>}
    </Card>
  );
}

export function HomeScreen(p: ScreenProps & { openDiscipline: () => void }) {
  const t = useTheme();
  const { saved } = p.state;
  const week = sundayOf(p.today);
  const done = new Set(saved.done[p.child] ?? []);
  const events = saved.discipline[p.child];
  const fresh = newIds(saved, p.child);
  const loading = p.state.refreshing;
  const hwKey = homeworkSection(p.child, week);
  const hwProblem = p.state.sectionProblems[hwKey];
  const evProblem = p.state.sectionProblems[disciplineSection(p.child)];
  return (
    <>
      <Title>שיעורי בית</Title>
      <Updated at={saved.homework[p.child]?.[week]?.updatedAt} now={p.now} />
      {hwProblem && !p.state.problem && <Problem kind={hwProblem} onRetry={p.app.refresh} onLogin={p.onLogin} busy={loading} />}
      {homeGroups(saved, p.child, p.today).map((g, i) => (
        <Card key={g.title}>
          <T bold color={t.accent}>{i < 2 ? dayTitle(g.days[0], p.today) : g.title}</T>
          {g.items.map((item) => (
            <Homework key={homeworkKey(item)} item={item} app={p.app} child={p.child} done={done.has(homeworkKey(item))} showDay={i === 2} today={p.today} />
          ))}
          {!g.loaded ? <NotLoaded loading={loading} problem={hwProblem} /> : g.items.length === 0 && <T color={t.soft}>אין שיעורי בית</T>}
        </Card>
      ))}

      <Title>{fresh.size ? `משמעת: ${fresh.size === 1 ? 'אירוע חדש אחד' : `${fresh.size} אירועים חדשים`}` : 'משמעת'}</Title>
      <Updated at={events?.updatedAt} now={p.now} />
      {evProblem && !p.state.problem && <Problem kind={evProblem} onRetry={p.app.refresh} onLogin={p.onLogin} busy={loading} />}
      {!events ? (
        <Card><NotLoaded loading={loading} problem={evProblem} /></Card>
      ) : events.events.length === 0 ? (
        <Card><T color={t.soft}>אין אירועי משמעת</T></Card>
      ) : (
        <>
          {withIds(events.events).slice(0, 3).map((e) => <Event key={e.id} event={e.event} isNew={fresh.has(e.id)} today={p.today} />)}
          <Button kind="quiet" label="לכל האירועים" onPress={p.openDiscipline} />
        </>
      )}

      <Title>החופשה הבאה</Title>
      <Card>
        <T color={t.soft}>עדיין לא חובר. לא נמצא עדיין מקור לתאריכי החופשות.</T>
      </Card>
    </>
  );
}

export function HomeworkScreen(p: ScreenProps & { sunday: string; setSunday: (s: string) => void }) {
  const t = useTheme();
  const { saved } = p.state;
  const key = homeworkSection(p.child, p.sunday);
  const data = saved.homework[p.child]?.[p.sunday];
  const problem = p.state.sectionProblems[key];
  const loading = !!p.state.loadingSections[key];
  const done = new Set(saved.done[p.child] ?? []);
  const offset = weeksBetween(sundayOf(p.today), p.sunday);
  const name = offset === 0 ? 'השבוע' : offset === 1 ? 'השבוע הבא' : offset === -1 ? 'השבוע שעבר' : 'שבוע';
  // Stay inside the current school year.
  const canGo = (n: number) => {
    const s = addDays(p.sunday, 7 * n);
    const year = studyYear(p.today);
    return n < 0 ? studyYear(addDays(s, 6)) === year : studyYear(s) === year;
  };
  const go = (n: number) => {
    const next = addDays(p.sunday, 7 * n);
    p.setSunday(next);
    void p.app.openWeek(p.child, next);
  };
  return (
    <>
      <View style={styles.between}>
        <Button kind="quiet" label="הקודם" accessibilityLabel="השבוע הקודם" onPress={() => go(-1)} disabled={!canGo(-1)} />
        <View style={styles.center}>
          <T bold size={17}>{name}</T>
          <T size={13} color={t.soft}>{`${shortDate(p.sunday)} עד ${shortDate(addDays(p.sunday, 6))}`}</T>
        </View>
        <Button kind="quiet" label="הבא" accessibilityLabel="השבוע הבא" onPress={() => go(1)} disabled={!canGo(1)} />
      </View>
      <Updated at={data?.updatedAt} now={p.now} />
      {problem && !p.state.problem && (
        <Problem kind={problem} note={data ? 'מוצגים נתונים שמורים.' : undefined} onRetry={() => void p.app.openWeek(p.child, p.sunday)} onLogin={p.onLogin} busy={loading} />
      )}
      {!data ? (
        <Card><NotLoaded loading={loading || p.state.refreshing} problem={problem} /></Card>
      ) : data.items.length === 0 ? (
        <Card><T color={t.soft}>אין שיעורי בית בשבוע הזה</T></Card>
      ) : (
        byDay(data.items).map((d) => (
          <Card key={d.day}>
            <T bold color={t.accent}>{dayTitle(d.day, p.today)}</T>
            {d.items.map((item) => (
              <Homework key={homeworkKey(item)} item={item} app={p.app} child={p.child} done={done.has(homeworkKey(item))} today={p.today} />
            ))}
          </Card>
        ))
      )}
    </>
  );
}

export function DisciplineScreen(p: ScreenProps) {
  const t = useTheme();
  const [filter, setFilter] = useState<string | null>(null);
  const data = p.state.saved.discipline[p.child];
  const key = disciplineSection(p.child);
  const problem = p.state.sectionProblems[key];
  const events = data?.events ?? [];
  const types = countTypes(events);
  const active = types.some((x) => x.type === filter) ? filter : null;
  const fresh = newIds(p.state.saved, p.child);
  return (
    <>
      <Title>אירועי משמעת</Title>
      <Updated at={data?.updatedAt} now={p.now} />
      {problem && !p.state.problem && (
        <Problem kind={problem} note={data ? 'מוצגים נתונים שמורים.' : undefined} onRetry={p.app.refresh} onLogin={p.onLogin} busy={p.state.refreshing} />
      )}
      {!data ? (
        <Card><NotLoaded loading={p.state.refreshing} problem={problem} /></Card>
      ) : events.length === 0 ? (
        <Card><T color={t.soft}>אין אירועי משמעת</T></Card>
      ) : (
        <>
          <View style={styles.wrap}>
            <Chip label={`הכול ${events.length}`} on={active === null} onPress={() => setFilter(null)} />
            {types.map((x) => (
              <Chip key={x.type} label={`${x.type || 'אירוע'} ${x.count}`} on={active === x.type} onPress={() => setFilter(x.type)} />
            ))}
          </View>
          {withIds(events)
            .filter((e) => active === null || e.event.type === active)
            .map((e) => <Event key={e.id} event={e.event} isNew={fresh.has(e.id)} today={p.today} />)}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', gap: 12, minHeight: 48, paddingVertical: 8 },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  grow: { flex: 1, gap: 2 },
  struck: { textDecorationLine: 'line-through' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  center: { alignItems: 'center', flexShrink: 1 },
  badge: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 2 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
});
