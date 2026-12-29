import { WebtopError, type FailureKind } from '../webtop/bridge.ts';
import type { WebtopApi } from '../webtop/api.ts';
import { addDays, israelToday, sundayOf } from '../webtop/dates.ts';
import type { Child } from '../webtop/parse.ts';
import { childKey, emptySaved, markSeen, readSaved, saveEvents, toggleDone, type Saved } from './saved.ts';

export type State = {
  saved: Saved;
  refreshing: boolean;
  /** A problem that stopped the whole refresh. */
  problem: FailureKind | null;
  /** Problems in one part only, by section key. */
  sectionProblems: Record<string, FailureKind>;
  loadingSections: Record<string, true>;
};
export type Store = { read(): string | null; write(raw: string): void; clear(): void };
type Deps = { api: Pick<WebtopApi, 'isLoggedIn' | 'children' | 'homework' | 'discipline'>; pageReady: () => Promise<void>; store: Store; now?: () => Date };

export const homeworkSection = (child: string, sunday: string) => `homework ${sunday} ${child}`;
export const disciplineSection = (child: string) => `discipline ${child}`;

const kindOf = (e: unknown): FailureKind => (e instanceof WebtopError ? e.kind : 'unexpected');
/** With these, trying the other parts is pointless. */
const stopsEverything = (k: FailureKind) => k === 'offline' || k === 'expired' || k === 'blocked' || k === 'page' || k === 'timeout';

export class Controller {
  private state: State;
  private readonly deps: Deps;
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  /** Increased on logout, so replies that were on their way cannot bring deleted data back. */
  private generation = 0;
  private lastSuccess = 0;

  constructor(deps: Deps) {
    this.deps = deps;
    let raw: string | null = null;
    try {
      raw = deps.store.read();
    } catch {
      // Unreadable storage is the same as no saved data.
    }
    this.state = { saved: readSaved(raw), refreshing: false, problem: null, sectionProblems: {}, loadingSections: {} };
  }

  getState = (): State => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private now = (): Date => this.deps.now?.() ?? new Date();
  today = (): string => israelToday(this.now());

  private set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    if (patch.saved) {
      try {
        this.deps.store.write(JSON.stringify(patch.saved));
      } catch {
        // The data is still shown; it is only not saved for next time.
      }
    }
    this.listeners.forEach((l) => l());
  }

  refresh = (): Promise<void> => {
    if (this.running) return this.running;
    const mine = this.doRefresh(this.generation).finally(() => {
      if (this.running === mine) this.running = null;
    });
    this.running = mine;
    return mine;
  };

  /** For returning to the app: skips when the data is fresh. */
  refreshIfOld = (maxAgeMs = 10 * 60_000): void => {
    if (this.now().getTime() - this.lastSuccess > maxAgeMs) void this.refresh();
  };

  private async doRefresh(gen: number): Promise<void> {
    // Cleared before the first wait: a finished login must not still read as expired.
    this.set({ refreshing: true, problem: this.state.problem === 'expired' ? null : this.state.problem });
    try {
      await this.deps.pageReady();
      if (!(await this.deps.api.isLoggedIn())) throw new WebtopError('expired');
      const children = await this.deps.api.children();
      if (gen !== this.generation) return;
      const s = this.state.saved;
      const keys = children.map(childKey);
      const selected = s.selected && keys.includes(s.selected) ? s.selected : (keys[0] ?? null);
      this.set({ saved: { ...s, children, selected }, problem: null });

      const today = this.today();
      const week = sundayOf(today);
      const ordered = [...children].sort((a, b) => Number(childKey(b) === selected) - Number(childKey(a) === selected));
      for (const child of ordered) {
        await this.loadWeek(child, week, gen);
        await this.loadDiscipline(child, gen);
        // Next week too: on Saturday, "tomorrow" is already in it.
        await this.loadWeek(child, addDays(week, 7), gen);
      }
      if (gen === this.generation) this.lastSuccess = this.now().getTime();
    } catch (e) {
      if (gen === this.generation) this.set({ problem: kindOf(e) });
    } finally {
      if (gen === this.generation) this.set({ refreshing: false });
    }
  }

  /** Runs one part. Its failure is noted for that part, and rethrown if nothing else can work either. */
  private async section(key: string, gen: number, work: () => Promise<(s: Saved) => Saved>): Promise<void> {
    if (gen !== this.generation) return;
    this.set({ loadingSections: { ...this.state.loadingSections, [key]: true } });
    try {
      const apply = await work();
      if (gen !== this.generation) return;
      const { [key]: _, ...others } = this.state.sectionProblems;
      this.set({ saved: apply(this.state.saved), sectionProblems: others, problem: null });
    } catch (e) {
      if (gen !== this.generation) return;
      const kind = kindOf(e);
      this.set({ sectionProblems: { ...this.state.sectionProblems, [key]: kind } });
      if (stopsEverything(kind)) throw e;
    } finally {
      if (gen === this.generation) {
        const { [key]: _, ...others } = this.state.loadingSections;
        this.set({ loadingSections: others });
      }
    }
  }

  private loadWeek(child: Child, sunday: string, gen: number): Promise<void> {
    const c = childKey(child);
    return this.section(homeworkSection(c, sunday), gen, async () => {
      await this.deps.pageReady();
      const items = await this.deps.api.homework(child, sunday, this.today());
      const updatedAt = this.now().getTime();
      return (s) => ({ ...s, homework: { ...s.homework, [c]: { ...s.homework[c], [sunday]: { items, updatedAt } } } });
    });
  }

  private loadDiscipline(child: Child, gen: number): Promise<void> {
    const c = childKey(child);
    return this.section(disciplineSection(c), gen, async () => {
      const events = await this.deps.api.discipline(child, this.today());
      const updatedAt = this.now().getTime();
      return (s) => saveEvents(s, c, events, updatedAt);
    });
  }

  /** Loads a week the user browsed to. */
  openWeek = async (childId: string, sunday: string): Promise<void> => {
    const child = this.state.saved.children.find((c) => childKey(c) === childId);
    if (!child || this.state.loadingSections[homeworkSection(childId, sunday)]) return;
    const gen = this.generation;
    try {
      await this.loadWeek(child, sunday, gen);
    } catch (e) {
      if (gen === this.generation) this.set({ problem: kindOf(e) });
    }
  };

  select = (child: string): void => this.set({ saved: { ...this.state.saved, selected: child } });
  toggleDone = (child: string, key: string): void => this.set({ saved: toggleDone(this.state.saved, child, key) });
  markSeen = (child: string): void => {
    const saved = markSeen(this.state.saved, child);
    if (saved !== this.state.saved) this.set({ saved });
  };

  forgetEverything = (): void => {
    this.generation++;
    this.running = null;
    this.lastSuccess = 0;
    this.set({ saved: emptySaved(), problem: null, sectionProblems: {}, loadingSections: {}, refreshing: false });
    this.deps.store.clear();
  };
}
