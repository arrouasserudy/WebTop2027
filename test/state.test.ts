// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Controller, disciplineSection, homeworkSection } from '../src/state/controller.ts';
import { PageGate } from '../src/state/pageGate.ts';
import { childKey, countTypes, emptySaved, homeGroups, homeworkKey, newIds, readSaved } from '../src/state/saved.ts';
import { WebtopApi } from '../src/webtop/api.ts';
import { WebtopError, type FailureKind } from '../src/webtop/bridge.ts';
import { addDays, dayTitle, serverDate, sundayOf, updatedText, weeksBetween } from '../src/webtop/dates.ts';
import { plainText, type Child, type DisciplineEvent, type HomeworkItem } from '../src/webtop/parse.ts';

const NOW = new Date('2026-12-29T10:00:00Z'); // A Tuesday
const kids: Child[] = ['אלף', 'בית'].map((n, i) => ({ id: `id${i}`, firstName: n, lastName: 'בדיקה', classCode: 7, classNum: i, institutionCode: 1 }));
const [A, B] = kids.map(childKey);
const hw = (date: string, text = 'עמוד 5'): HomeworkItem => ({ date, subject: 'אנגלית', teacher: 'מורה', topic: '', text, fileCount: 0, fileNames: [] });
const ev = (date: string, type = 'איחור'): DisciplineEvent => ({ key: `${date}${type}`, type, date, subject: '', teacher: '', hour: '', remark: '', justified: false, justifiedReason: '', justifiedRemark: '' });
const fail = (k: FailureKind) => async () => { throw new WebtopError(k); };
const noStudent = async () => { throw new WebtopError('unexpected'); };
const kind = (k: string) => (e: unknown) => e instanceof WebtopError && e.kind === k;

function setup(over: object = {}, raw: string | null = null) {
  let disk = raw;
  const api = { isLoggedIn: async () => true, children: async () => kids, homework: async (_: Child, s: string) => [hw(addDays(s, 2))], discipline: async () => [ev('2026-12-20')], ...over };
  const app = new Controller({
    api: api as never,
    pageReady: async () => {},
    now: () => NOW,
    store: { read: () => disk, write: (r) => { disk = r; }, clear: () => { disk = null; } },
  });
  return { app, api, disk: () => disk };
}

test('dates: weeks start on Sunday and daylight saving does not shift them', () => {
  assert.equal(sundayOf('2026-12-29'), '2026-12-27');
  assert.equal(sundayOf('2026-12-27'), '2026-12-27');
  assert.equal(sundayOf('2027-01-02'), '2026-12-27');
  assert.equal(addDays('2027-03-25', 7), '2027-04-01');
  assert.equal(weeksBetween('2027-03-21', '2027-03-28'), 1);
  assert.equal(weeksBetween('2026-12-27', '2026-12-20'), -1);
  assert.equal(dayTitle('2026-12-30', '2026-12-29'), 'מחר, יום רביעי 30.12');
  assert.equal(serverDate('2026-12-19T22:00:00Z'), '2026-12-20');
  assert.equal(updatedText(NOW.getTime() - 3_600_000, NOW.getTime()), 'עודכן לאחרונה ב-11:00');
  assert.match(updatedText(NOW.getTime() - 86_400_000, NOW.getTime()), /28\.12, 12:00/);
});

test('teacher text with HTML becomes plain text', () => {
  assert.equal(plainText('<p>עמוד 5&nbsp;ו-6<br/>תרגיל 2</p>'), 'עמוד 5 ו-6\nתרגיל 2');
  assert.equal(plainText('x < 5 ו-y > 3'), 'x < 5 ו-y > 3');
});

test('a refresh loads every child and is there after a restart', async () => {
  const s = setup();
  await s.app.refresh();
  assert.equal(s.app.getState().problem, null);
  const again = setup({}, s.disk()).app.getState().saved;
  assert.equal(again.selected, A);
  assert.equal(again.homework[B]['2026-12-27'].items.length, 1);
  assert.equal(again.discipline[A].events.length, 1);
});

test('offline keeps saved data and names the problem', async () => {
  const first = setup();
  await first.app.refresh();
  const { app } = setup({ isLoggedIn: fail('offline') }, first.disk());
  await app.refresh();
  assert.equal(app.getState().problem, 'offline');
  assert.equal(app.getState().refreshing, false);
  assert.equal(app.getState().saved.discipline[A].events.length, 1);
});

test('one failing part does not stop the others, and never looks empty', async () => {
  const { app } = setup({ discipline: fail('unexpected') });
  await app.refresh();
  const s = app.getState();
  assert.equal(s.problem, null);
  assert.equal(s.sectionProblems[disciplineSection(A)], 'unexpected');
  assert.equal(s.saved.discipline[A], undefined);
  assert.ok(s.saved.homework[B]);
});

test('an expired login stops the refresh', async () => {
  const { app } = setup({ isLoggedIn: async () => false });
  await app.refresh();
  assert.equal(app.getState().problem, 'expired');
});

test('new events: none on first load, marked later, cleared after looking', async () => {
  const s = setup();
  await s.app.refresh();
  assert.equal(newIds(s.app.getState().saved, A).size, 0);
  // The second one has the same details as the first, so it must still count.
  s.api.discipline = async () => [ev('2026-12-20'), ev('2026-12-20')];
  await s.app.refresh();
  assert.equal(newIds(s.app.getState().saved, A).size, 1);
  s.app.markSeen(A);
  assert.equal(newIds(s.app.getState().saved, A).size, 0);
  assert.equal(newIds(s.app.getState().saved, B).size, 1);
});

test('logout deletes everything, even with a reply still on its way', async () => {
  let release = () => {};
  const s = setup();
  await s.app.refresh();
  s.api.children = () => new Promise((r) => { release = () => r(kids); });
  const running = s.app.refresh();
  await new Promise((r) => setTimeout(r, 5));
  s.app.forgetEverything();
  release();
  await running;
  assert.deepEqual(s.app.getState().saved, emptySaved());
  assert.equal(s.disk(), null);
  assert.equal(s.app.getState().refreshing, false);
});

test('browsing to a week loads it; done ticks stay', async () => {
  const { app } = setup();
  await app.refresh();
  await app.openWeek(A, '2026-12-13');
  assert.equal(app.getState().saved.homework[A]['2026-12-13'].items[0].date, '2026-12-15');
  assert.equal(app.getState().loadingSections[homeworkSection(A, '2026-12-13')], undefined);
  const key = homeworkKey(hw('2026-12-15'));
  app.toggleDone(A, key);
  await app.refresh();
  assert.deepEqual(app.getState().saved.done[A], [key]);
  app.toggleDone(A, key);
  assert.deepEqual(app.getState().saved.done[A], []);
});

test('home groups: today, tomorrow, rest of the week, and not-loaded is not empty', () => {
  const s = { ...emptySaved(), homework: { [A]: { '2026-12-27': { items: [hw('2026-12-29'), hw('2026-12-31'), hw('2026-12-28')], updatedAt: 1 } } } };
  assert.deepEqual(homeGroups(s, A, '2026-12-29').map((g) => [g.items.length, g.loaded]), [[1, true], [0, true], [1, true]]);
  const saturday = homeGroups(s, A, '2027-01-02');
  assert.equal(saturday.length, 2);
  assert.equal(saturday[1].loaded, false);
});

test('damaged saved data is dropped, types are counted', () => {
  for (const raw of [null, '{bad', 'null', '{"version":9}']) assert.deepEqual(readSaved(raw), emptySaved());
  assert.deepEqual(countTypes([ev('1', 'א'), ev('2', 'ב'), ev('3', 'ב')]), [{ type: 'ב', count: 2 }, { type: 'א', count: 1 }]);
});

test('an empty reply is believed only while logged in', async () => {
  const api = (valid: boolean) => new WebtopApi({ student: noStudent, call: async (n) => ({ http: 200, shape: 0, data: n === 'initDashboard' ? { childrens: [] } : n === 'checkToken' ? valid : [] }) });
  assert.deepEqual(await api(true).homework(kids[0], '2026-12-27', '2026-12-29'), []);
  await assert.rejects(api(false).homework(kids[0], '2026-12-27', '2026-12-29'), kind('expired'));
});

test('homework is asked for by the right week and school year', async () => {
  const bodies: Record<string, unknown>[] = [];
  const api = new WebtopApi({ student: noStudent, call: async (n, b) => { if (n === 'homeworkByWeek') bodies.push(b as never); return { http: 200, shape: 0, data: n === 'initDashboard' ? { childrens: [] } : n === 'checkToken' ? true : [] }; } });
  await api.homework(kids[0], '2026-12-20', '2026-12-29');
  await api.homework(kids[0], '2027-01-03', '2026-12-29');
  assert.deepEqual(bodies.map((b) => [b.weekIndex, b.studyYear, b.studentID]), [[-1, 2027, 'id0'], [1, 2027, 'id0']]);
});

test('discipline: an empty or failed main route is checked against the other one', async () => {
  const other = { dataTable: { diciplineEvents: [{ eventType: 'איחור', eventDate: '2026-12-20T00:00:00' }] } };
  const api = (card: unknown, dashboard: unknown) => new WebtopApi({ student: noStudent, call: async (n) => ({ http: 200, shape: 0, data: n === 'initDashboard' ? { childrens: [] } : n === 'checkToken' ? true : n === 'disciplineCard' ? card : dashboard }) });
  assert.equal((await api({ diciplineEvents: [] }, other).discipline(kids[0], '2026-12-29')).length, 1);
  assert.equal((await api(null, other).discipline(kids[0], '2026-12-29')).length, 1);
  assert.deepEqual(await api({ diciplineEvents: [] }, { dataTable: { diciplineEvents: [] } }).discipline(kids[0], '2026-12-29'), []);
  await assert.rejects(api({ diciplineEvents: [] }, null).discipline(kids[0], '2026-12-29'), kind('unexpected'));
});

test('waiting for the page always ends', async () => {
  let reloads = 0;
  const g = new PageGate(() => { reloads++; }, 30);
  await assert.rejects(g.ready(), kind('timeout'));
  const second = g.ready(); // Retrying reloads the page.
  assert.equal(reloads, 1);
  g.failed('offline');
  g.loaded(); // The WebView also reports "loaded" after a failure.
  await assert.rejects(second, kind('offline'));
  const third = g.ready();
  g.loaded();
  await third;
  await g.ready();
});

test('after a login, "expired" is gone as soon as the refresh starts', async () => {
  const s = setup({ isLoggedIn: async () => false });
  await s.app.refresh();
  s.api.isLoggedIn = async () => true;
  const running = s.app.refresh();
  assert.equal(s.app.getState().problem, null);
  await running;
  assert.equal(s.app.getState().saved.children.length, 2);
});

test('a part the website closes is never requested, and does not stop the rest', async () => {
  const asked: string[] = [];
  const api = new WebtopApi({ student: async () => ({ id: 's', classCode: 7, classNum: '2', institutionCode: 1 }), call: async (n) => {
    asked.push(n);
    return { http: 200, shape: 0, data: n === 'checkToken' ? true : n === 'initDashboard' ? { childrens: null, allowGetHomeWork: false } : { diciplineEvents: [{ eventType: 'איחור', eventDate: '2026-12-20T00:00:00' }] } };
  } });
  const { app } = setup({ isLoggedIn: () => api.isLoggedIn(), children: () => api.children(), homework: (c: Child, s: string, t: string) => api.homework(c, s, t), discipline: (c: Child, t: string) => api.discipline(c, t) });
  await app.refresh();
  const s = app.getState();
  const me = s.saved.selected!;
  assert.equal(s.problem, null);
  assert.equal(s.sectionProblems[homeworkSection(me, '2026-12-27')], 'denied');
  assert.equal(s.saved.homework[me], undefined);
  assert.equal(s.saved.discipline[me].events.length, 1);
  assert.ok(!asked.includes('homeworkByWeek'));
});
