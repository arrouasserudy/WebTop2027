import { WebtopError, type ReadOnlyCall, type Reply } from './bridge.ts';
import {
  compareRoutes,
  parseChildren,
  parseDisciplineCard,
  parseDisciplineDashboard,
  parseHomework,
  type Child,
  type DisciplineEvent,
  type HomeworkItem,
} from './parse.ts';

type Caller = { call(name: ReadOnlyCall, body?: object): Promise<Reply> };
type Section<T> = { items: T[] } | { failure: WebtopError };
export type ChildResult = {
  child: Child;
  homework: Section<HomeworkItem>;
  disciplineDashboard: Section<DisciplineEvent>;
  disciplineCard: Section<DisciplineEvent>;
};
/** Safe to share: call names, statuses, field names and types. No values. */
export type ReportLine = { call: string; outcome: string; http?: number; shape?: unknown };
export type ProbeResult = { children: ChildResult[]; report: ReportLine[] };

export async function isLoggedIn(api: Caller): Promise<boolean> {
  try {
    return (await api.call('checkToken')).data === true;
  } catch (e) {
    // A refused token can also come back as status:false or 401.
    if (e instanceof WebtopError && (e.kind === 'expired' || (e.kind === 'unexpected' && e.http === 200))) return false;
    throw e;
  }
}

export async function runProbe(api: Caller, studyYear: number): Promise<ProbeResult> {
  const report: ReportLine[] = [];

  async function step<T>(label: string, name: ReadOnlyCall, body: object, parse: (d: unknown) => T): Promise<T> {
    let reply: Reply | undefined;
    try {
      reply = await api.call(name, body);
      const value = parse(reply.data);
      report.push({ call: label, outcome: 'ok', http: reply.http, shape: reply.shape });
      return value;
    } catch (e) {
      const err = e instanceof WebtopError ? e : new WebtopError('unexpected');
      report.push({
        call: label,
        outcome: reply ? 'reply arrived but was not in the expected form' : err.kind,
        http: reply?.http ?? err.http,
        shape: reply?.shape ?? err.shape,
      });
      throw err;
    }
  }
  const section = async <T>(p: Promise<T[]>): Promise<Section<T>> =>
    p.then(
      (items) => ({ items }),
      (failure: WebtopError) => ({ failure }),
    );

  let children: Child[];
  try {
    children = await step('InitDashboard', 'initDashboard', {}, parseChildren);
  } catch {
    return { children: [], report };
  }

  const results: ChildResult[] = [];
  for (const [i, child] of children.entries()) {
    const n = `child ${i + 1}`;
    const week = (weekIndex: number) =>
      step(
        `${n}: GetPupilLessonsAndHomework week ${weekIndex}`,
        'homeworkByWeek',
        { weekIndex, viewType: 0, studyYear, studentID: child.id, classCode: child.classCode, moduleID: 10 },
        parseHomework,
      );
    // One at a time, to be gentle on the server.
    const homework = await section(week(-1).then(async (last) => [...last, ...(await week(0))]));
    const disciplineDashboard = await section(
      step(`${n}: dashboard/GetPupilDiciplineEvents`, 'disciplineDashboard', { id: child.id, ClassCode: child.classCode }, parseDisciplineDashboard),
    );
    const disciplineCard = await section(
      step(
        `${n}: PupilCard/GetPupilDiciplineEvents`,
        'disciplineCard',
        { studentID: child.id, studyYear, periodID: -1, moduleID: 4 },
        parseDisciplineCard,
      ),
    );
    if ('items' in disciplineDashboard && 'items' in disciplineCard) {
      report.push({ call: `${n}: discipline comparison`, outcome: compareRoutes(disciplineDashboard.items, disciplineCard.items) });
    }
    // Looked at only for its "events" field, as a possible source of days off.
    await section(
      step(
        `${n}: ShotefSchedualeData, class "code|number"`,
        'weekSchedule',
        { institutionCode: child.institutionCode, selectedValue: `${child.classCode}|${child.classNum}`, typeView: 1 },
        () => [],
      ),
    );
    results.push({ child, homework, disciplineDashboard, disciplineCard });
  }
  return { children: results, report };
}
