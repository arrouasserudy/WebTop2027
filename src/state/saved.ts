import { addDays, sundayOf } from '../webtop/dates.ts';
import type { Child, DisciplineEvent, HomeworkItem } from '../webtop/parse.ts';

/** Everything kept on the phone. Keyed by child name, because the server's ids may change. */
export type Saved = {
  version: 1;
  children: Child[];
  selected: string | null;
  /** child -> Sunday of the week -> that week's homework */
  homework: Record<string, Record<string, { items: HomeworkItem[]; updatedAt: number }>>;
  discipline: Record<string, { events: DisciplineEvent[]; updatedAt: number }>;
  /** Events already looked at. Missing means this child was never loaded. */
  seen: Record<string, string[]>;
  done: Record<string, string[]>;
};

export const emptySaved = (): Saved => ({
  version: 1,
  children: [],
  selected: null,
  homework: {},
  discipline: {},
  seen: {},
  done: {},
});

/** Unreadable or old data is dropped; it can always be fetched again. */
export function readSaved(raw: string | null): Saved {
  if (!raw) return emptySaved();
  try {
    const v = JSON.parse(raw) as Partial<Saved> | null;
    return v?.version === 1 ? { ...emptySaved(), ...v } : emptySaved();
  } catch {
    return emptySaved();
  }
}

/** A student account gives no name, so its class stands in. */
export const childKey = (c: Child): string =>
  JSON.stringify(c.firstName || c.lastName ? [c.firstName, c.lastName] : ['student', c.institutionCode ?? null, c.classCode ?? null, c.classNum ?? null]);
export const homeworkKey = (h: HomeworkItem): string => JSON.stringify([h.date, h.subject, h.teacher, h.text]);

/** Identical events (same day, type, subject, teacher and hour) are numbered, so each has its own id. */
export function withIds(events: DisciplineEvent[]): { id: string; event: DisciplineEvent }[] {
  const n = new Map<string, number>();
  return events.map((event) => {
    const i = (n.get(event.key) ?? 0) + 1;
    n.set(event.key, i);
    return { id: i === 1 ? event.key : `${event.key}#${i}`, event };
  });
}

/** On the first load nothing is new: everything counts as already seen. */
export function saveEvents(s: Saved, child: string, events: DisciplineEvent[], updatedAt: number): Saved {
  const first = s.seen[child] === undefined;
  return {
    ...s,
    discipline: { ...s.discipline, [child]: { events, updatedAt } },
    seen: first ? { ...s.seen, [child]: withIds(events).map((e) => e.id) } : s.seen,
  };
}

export function markSeen(s: Saved, child: string): Saved {
  const saved = s.discipline[child];
  if (!saved || newIds(s, child).size === 0) return s;
  return { ...s, seen: { ...s.seen, [child]: withIds(saved.events).map((e) => e.id) } };
}

export function newIds(s: Saved, child: string): Set<string> {
  const seen = new Set(s.seen[child] ?? []);
  return new Set(withIds(s.discipline[child]?.events ?? []).map((e) => e.id).filter((id) => !seen.has(id)));
}

export function toggleDone(s: Saved, child: string, key: string): Saved {
  const now = s.done[child] ?? [];
  const next = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
  return { ...s, done: { ...s.done, [child]: next } };
}

export function countTypes(events: DisciplineEvent[]): { type: string; count: number }[] {
  const m = new Map<string, number>();
  for (const e of events) m.set(e.type, (m.get(e.type) ?? 0) + 1);
  return [...m].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
}

export function byDay(items: HomeworkItem[]): { day: string; items: HomeworkItem[] }[] {
  const m = new Map<string, HomeworkItem[]>();
  for (const i of items) m.set(i.date, [...(m.get(i.date) ?? []), i]);
  return [...m].map(([day, list]) => ({ day, items: list })).sort((a, b) => a.day.localeCompare(b.day));
}

export type HomeGroup = { title: string; days: string[]; items: HomeworkItem[]; loaded: boolean };

/** Today, tomorrow, and the days left in this week. A group is "loaded" only if all its weeks were fetched. */
export function homeGroups(s: Saved, child: string, today: string): HomeGroup[] {
  const weeks = s.homework[child] ?? {};
  const tomorrow = addDays(today, 1);
  const end = addDays(sundayOf(today), 6);
  const rest: string[] = [];
  for (let d = addDays(today, 2); d <= end; d = addDays(d, 1)) rest.push(d);
  const group = (title: string, days: string[]): HomeGroup => ({
    title,
    days,
    items: days.flatMap((d) => (weeks[sundayOf(d)]?.items ?? []).filter((i) => i.date === d)),
    loaded: days.every((d) => weeks[sundayOf(d)] !== undefined),
  });
  const groups = [group('היום', [today]), group('מחר', [tomorrow])];
  return rest.length ? [...groups, group('בהמשך השבוע', rest)] : groups;
}
