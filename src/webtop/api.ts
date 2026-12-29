import { WebtopError, type ReadOnlyCall, type Reply, type Student } from './bridge.ts';
import { addDays, studyYear, sundayOf, weeksBetween } from './dates.ts';
import {
  isStudentAccount,
  parseAccess,
  parseChildren,
  parseDisciplineCard,
  parseDisciplineDashboard,
  parseHomework,
  studentAsChild,
  type Access,
  type Child,
  type DisciplineEvent,
  type HomeworkItem,
} from './parse.ts';

export type Caller = { call(name: ReadOnlyCall, body?: object): Promise<Reply>; student(): Promise<Student> };

export async function isLoggedIn(api: Caller): Promise<boolean> {
  try {
    return (await api.call('checkToken')).data === true;
  } catch (e) {
    // A refused token can also come back as status:false or 401.
    if (e instanceof WebtopError && (e.kind === 'expired' || (e.kind === 'unexpected' && e.http === 200))) return false;
    throw e;
  }
}

/**
 * An expired session can look like an empty or odd reply instead of an error.
 * So before believing "nothing here", make sure we are still logged in.
 */
async function guarded<T>(api: Caller, load: () => Promise<T[]>): Promise<T[]> {
  let items: T[] = [];
  let failure: unknown;
  try {
    items = await load();
    if (items.length > 0) return items;
  } catch (e) {
    if (!(e instanceof WebtopError) || e.kind !== 'unexpected') throw e;
    failure = e;
  }
  if (!(await isLoggedIn(api))) throw new WebtopError('expired');
  if (failure) throw failure;
  return items;
}

export class WebtopApi {
  private readonly caller: Caller;
  private access: Access | null = null;
  constructor(caller: Caller) {
    this.caller = caller;
  }

  isLoggedIn(): Promise<boolean> {
    return isLoggedIn(this.caller);
  }

  children(): Promise<Child[]> {
    return guarded(this.caller, async () => {
      const { data } = await this.caller.call('initDashboard');
      this.access = parseAccess(data);
      return isStudentAccount(data) ? [studentAsChild(await this.caller.student())] : parseChildren(data);
    });
  }

  /** The website is the authority: what it does not offer this account, the app does not request. */
  private async require(part: keyof Access): Promise<void> {
    if (!this.access) await this.children();
    if (this.access && !this.access[part]) throw new WebtopError('denied');
  }

  async homework(child: Child, sunday: string, today: string): Promise<HomeworkItem[]> {
    await this.require('homework');
    return guarded(this.caller, async () => {
      const body = {
        weekIndex: weeksBetween(sundayOf(today), sunday),
        viewType: 0,
        studyYear: studyYear(addDays(sunday, 6)),
        studentID: child.id,
        classCode: child.classCode,
        moduleID: 10,
      };
      return parseHomework((await this.caller.call('homeworkByWeek', body)).data);
    });
  }

  /**
   * PupilCard is the main route. We don't know yet whether periodID -1 is right for this school,
   * and a wrong one could look like "no events". So an empty or failed reply is checked against
   * the dashboard route before it is believed.
   */
  async discipline(child: Child, today: string): Promise<DisciplineEvent[]> {
    await this.require('discipline');
    return guarded(this.caller, async () => {
      try {
        const body = { studentID: child.id, studyYear: studyYear(today), periodID: -1, moduleID: 4 };
        const events = parseDisciplineCard((await this.caller.call('disciplineCard', body)).data);
        if (events.length > 0) return events;
      } catch (e) {
        if (!(e instanceof WebtopError) || e.kind !== 'unexpected') throw e;
      }
      const reply = await this.caller.call('disciplineDashboard', { id: child.id, ClassCode: child.classCode });
      return parseDisciplineDashboard(reply.data);
    });
  }
}
