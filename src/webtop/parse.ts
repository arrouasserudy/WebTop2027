import { WebtopError } from './bridge.ts';
import { serverDate } from './dates.ts';

type Obj = Record<string, unknown>;
export type Child = { id: string; firstName: string; lastName: string; classCode: unknown; classNum: unknown; institutionCode: unknown };
export type HomeworkItem = { date: string; subject: string; teacher: string; topic: string; text: string; fileCount: number };
export type DisciplineEvent = {
  key: string;
  type: string;
  date: string;
  subject: string;
  teacher: string;
  hour: string;
  remark: string;
  justified: boolean | null;
  justifiedReason: string;
  justifiedRemark: string;
};

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** A list that is missing or malformed is a failure, never "nothing to show". */
function list(v: unknown): Obj[] {
  if (!Array.isArray(v) || !v.every(isObj)) throw new WebtopError('unexpected');
  return v;
}
function date(v: unknown): string {
  const d = serverDate(v);
  if (!d) throw new WebtopError('unexpected');
  return d;
}

export function parseChildren(data: unknown): Child[] {
  return list(isObj(data) ? data.childrens : undefined).map((c) => {
    if (!text(c.id)) throw new WebtopError('unexpected');
    return { id: text(c.id), firstName: text(c.firstName), lastName: text(c.lastName), classCode: c.classCode, classNum: c.classNum, institutionCode: c.institutionCode ?? (data as Obj).institutionCode };
  });
}

export function parseHomework(data: unknown): HomeworkItem[] {
  const items: HomeworkItem[] = [];
  const seen = new Set<string>();
  for (const day of list(data)) {
    const hours = day.hoursData == null ? [] : list(day.hoursData);
    for (const hour of hours) {
      for (const l of hour.scheduale == null ? [] : list(hour.scheduale)) {
        const files = Array.isArray(l.files) ? l.files.length : 0;
        if (!text(l.homeWork) && files === 0) continue;
        const item = {
          date: date(day.date),
          subject: text(l.subject_name),
          teacher: text(l.teacher),
          topic: text(l.descClass),
          text: text(l.homeWork),
          fileCount: files,
        };
        // A double lesson repeats the same assignment.
        const key = JSON.stringify(item);
        if (!seen.has(key)) items.push(item);
        seen.add(key);
      }
    }
  }
  return items;
}

function parseEvents(events: unknown): DisciplineEvent[] {
  return list(events)
    .map((e) => {
      const event = {
        type: text(e.eventType),
        date: date(e.eventDate),
        subject: text(e.subjectName),
        teacher: text(e.teacherName),
        hour: text(e.hourName),
        remark: text(e.remark),
        justified: typeof e.isJustified === 'boolean' ? e.isJustified : null,
        justifiedReason: text(e.justifiedReason),
        justifiedRemark: text(e.justifiedRemark),
      };
      // eventID reportedly changes between requests, so it is not used.
      return { key: JSON.stringify([event.date, event.type, event.subject, event.teacher, event.hour]), ...event };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

export const parseDisciplineCard = (data: unknown) => parseEvents(isObj(data) ? data.diciplineEvents : undefined);
export const parseDisciplineDashboard = (data: unknown) =>
  parseEvents(isObj(data) && isObj(data.dataTable) ? data.dataTable.diciplineEvents : undefined);

/** Compares the two discipline routes without revealing how many events there are. */
export function compareRoutes(dashboard: DisciplineEvent[], card: DisciplineEvent[]): string {
  const count = (events: DisciplineEvent[]) => {
    const m = new Map<string, number>();
    for (const e of events) m.set(e.key, (m.get(e.key) ?? 0) + 1);
    return m;
  };
  const missing = (from: DisciplineEvent[], other: DisciplineEvent[]) => {
    const o = count(other);
    return [...count(from)].some(([k, n]) => (o.get(k) ?? 0) < n);
  };
  if (dashboard.length === 0 && card.length === 0) return 'both empty';
  const d = missing(dashboard, card);
  const c = missing(card, dashboard);
  return d && c ? 'each has events the other lacks' : d ? 'dashboard has more' : c ? 'PupilCard has more' : 'same events';
}
