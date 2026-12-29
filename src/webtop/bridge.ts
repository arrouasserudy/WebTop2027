import { buildCallScript, buildInstallScript, SITE_ORIGIN } from './pageScript.ts';

/** The only calls this app can make. All of them read; none changes anything in SmartSchool. */
export const READ_ONLY_PATHS = {
  checkToken: '/server/api/dashboard/CheckToken',
  initDashboard: '/server/api/dashboard/InitDashboard',
  homeworkByWeek: '/server/api/PupilCard/GetPupilLessonsAndHomework',
  homeworkToday: '/server/api/dashboard/GetHomeWork',
  disciplineDashboard: '/server/api/dashboard/GetPupilDiciplineEvents',
  disciplineCard: '/server/api/PupilCard/GetPupilDiciplineEvents',
  weekSchedule: '/server/api/shotef/ShotefSchedualeData',
} as const;
export type ReadOnlyCall = keyof typeof READ_ONLY_PATHS;

export type FailureKind = 'offline' | 'expired' | 'blocked' | 'denied' | 'unexpected' | 'timeout' | 'page';

/** Carries no server text, because that could contain personal data. */
export class WebtopError extends Error {
  kind: FailureKind;
  http?: number;
  shape?: unknown;
  constructor(kind: FailureKind, http?: number, shape?: unknown) {
    super(`Webtop: ${kind}`);
    this.kind = kind;
    this.http = http;
    this.shape = shape;
  }
}

export type SeenCall = {
  screen: string;
  path: string;
  method: string;
  http: number;
  headers: string[];
  request?: unknown;
  response?: unknown;
};
/** How the last call of each kind went. Safe to share: no values. */
export type CallLog = { call: ReadOnlyCall; outcome: 'ok' | FailureKind; http?: number; shape?: unknown };
/** Who a student account belongs to, as the website itself states it in its requests. */
export type Student = { id: string; classCode: unknown; classNum: unknown; institutionCode: unknown };
export type Reply = { data: unknown; http: number; shape: unknown };

type ResultMessage = {
  kind: 'result';
  id: number;
  failed?: 'refused' | 'unreachable';
  http: number;
  json: boolean;
  body: unknown;
  shape: unknown;
};
type Pending = { resolve: (r: Reply) => void; reject: (e: WebtopError) => void; timer: ReturnType<typeof setTimeout> };

export function isSiteUrl(url: string): boolean {
  return url === SITE_ORIGIN || url.startsWith(`${SITE_ORIGIN}/`);
}

export function isSmartSchoolUrl(url: string): boolean {
  const host = /^https:\/\/([^/?#\\@:]+)(?::443)?(?:[/?#]|$)/i.exec(url)?.[1]?.toLowerCase();
  return host === 'smartschool.co.il' || !!host?.endsWith('.smartschool.co.il');
}

/** Turns a raw reply into data or a typed failure. */
export function interpret(msg: ResultMessage): Reply {
  if (msg.failed === 'unreachable') throw new WebtopError('offline');
  if (msg.failed === 'refused') throw new WebtopError('blocked');
  if (msg.http === 401) throw new WebtopError('expired', msg.http, msg.shape);
  // The firewall answers 403 with an HTML page. JSON means SmartSchool itself says no to this account.
  if (msg.http === 403) throw new WebtopError(msg.json ? 'denied' : 'blocked', msg.http, msg.shape);
  const body = msg.body as { status?: unknown; data?: unknown } | null;
  const good = msg.http >= 200 && msg.http < 300 && msg.json && body !== null && typeof body === 'object';
  if (!good || body.status === false || !('data' in body)) {
    throw new WebtopError('unexpected', msg.http, msg.shape);
  }
  return { data: body.data, http: msg.http, shape: msg.shape };
}

export class WebtopBridge {
  /** True on the working page, false while the user logs in. Set before the page loads. */
  keepSession = true;
  readonly log = new Map<ReadOnlyCall, CallLog>();
  private readonly nonce: string;
  private readonly inject: (script: string) => void;
  private readonly onSeen: (call: SeenCall) => void;
  private readonly timeoutMs: number;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private known: Student | null = null;
  private studentWaiting: ((s: Student) => void)[] = [];

  constructor(o: { nonce: string; inject: (script: string) => void; onSeen: (c: SeenCall) => void; timeoutMs?: number }) {
    this.nonce = o.nonce;
    this.inject = o.inject;
    this.onSeen = o.onSeen;
    this.timeoutMs = o.timeoutMs ?? 25_000;
  }

  installScript(): string {
    return buildInstallScript(this.nonce, this.keepSession);
  }

  async call(name: ReadOnlyCall, body: object = {}): Promise<Reply> {
    try {
      const reply = await this.send(name, body);
      this.log.set(name, { call: name, outcome: 'ok', http: reply.http, shape: reply.shape });
      return reply;
    } catch (e) {
      if (e instanceof WebtopError) this.log.set(name, { call: name, outcome: e.kind, http: e.http, shape: e.shape });
      throw e;
    }
  }

  private send(name: ReadOnlyCall, body: object): Promise<Reply> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new WebtopError('timeout'));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.inject(buildCallScript(this.nonce, this.keepSession, id, READ_ONLY_PATHS[name], body));
    });
  }

  /** The page sends this shortly after it loads, so wait a little for it. */
  student(): Promise<Student> {
    if (this.known) return Promise.resolve(this.known);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new WebtopError('unexpected')), this.timeoutMs);
      this.studentWaiting.push((s) => {
        clearTimeout(timer);
        resolve(s);
      });
    });
  }

  /** The page is being replaced, so replies to running calls can never arrive. */
  abandonAll(): void {
    // The next page may belong to another account.
    this.known = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new WebtopError('page'));
    }
    this.pending.clear();
  }

  /** Handles a WebView message. Ignores anything not from the Webtop site or without our nonce. */
  receive(pageUrl: string, raw: string): void {
    if (!isSiteUrl(pageUrl)) return;
    let msg: ({ nonce?: string } & (ResultMessage | { kind: 'seen'; entry: SeenCall } | { kind: 'student'; student: Student })) | null;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || msg.nonce !== this.nonce) return;
    if (msg.kind === 'seen') {
      this.onSeen(msg.entry);
      return;
    }
    if (msg.kind === 'student') {
      const student = msg.student;
      this.known = student;
      this.studentWaiting.splice(0).forEach((w) => w(student));
      return;
    }
    const waiting = this.pending.get(msg.id);
    if (!waiting) return;
    this.pending.delete(msg.id);
    clearTimeout(waiting.timer);
    try {
      waiting.resolve(interpret(msg));
    } catch (e) {
      waiting.reject(e instanceof WebtopError ? e : new WebtopError('unexpected'));
    }
  }
}
