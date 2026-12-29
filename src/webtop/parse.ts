import { WebtopError, type Student } from './bridge.ts';
import { serverDate } from './dates.ts';

type Obj = Record<string, unknown>;
export type Child = { id: string; firstName: string; lastName: string; classCode: unknown; classNum: unknown; institutionCode: unknown };
export type HomeworkItem = { date: string; subject: string; teacher: string; topic: string; text: string; fileCount: number; fileNames: string[] };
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
const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

/** Teachers' text may contain simple HTML. It is shown as plain text, never rendered. */
export function plainText(s: string): string {
  return s
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n')
    .replace(/<\/?(?:p|div|span|b|i|u|strong|em|ul|ol|li|a|font)(?:\s[^<>]*)?>/gi, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e])
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const text = (v: unknown): string => (typeof v === 'string' ? plainText(v) : typeof v === 'number' ? String(v) : '');

/** The shape of "files" is not known yet, so names are shown only when a name-like field exists. */
function fileNames(files: unknown): string[] {
  if (!Array.isArray(files)) return [];
  return files.flatMap((f) => {
    if (!isObj(f)) return [];
    const key = Object.keys(f).find((k) => /^(file_?name|name|title)$/i.test(k) && typeof f[k] === 'string' && f[k]);
    return key ? [text(f[key])] : [];
  });
}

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

/** What the website offers this account. Only an explicit "false" closes a part. */
export type Access = { homework: boolean; discipline: boolean };
export const parseAccess = (data: unknown): Access => ({
  homework: !(isObj(data) && data.allowGetHomeWork === false),
  discipline: !(isObj(data) && data.allowGetPupilDiciplineEvents === false),
});

/** A student account has the field, but with nothing in it. */
export const isStudentAccount = (data: unknown): boolean => isObj(data) && data.childrens === null;

export const studentAsChild = (s: Student): Child => ({ ...s, firstName: '', lastName: '' });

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
          fileNames: fileNames(l.files),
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
