// All data here is made up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

import { interpret, isSiteUrl, isSmartSchoolUrl, WebtopBridge, WebtopError, type SeenCall } from '../src/webtop/bridge.ts';
import { israelToday, serverDate, studyYear } from '../src/webtop/dates.ts';
import { API_ORIGIN, SITE_ORIGIN } from '../src/webtop/pageScript.ts';
import { compareRoutes, parseChildren, parseDisciplineCard, parseDisciplineDashboard, parseHomework } from '../src/webtop/parse.ts';
import { isLoggedIn } from '../src/webtop/api.ts';
import { runProbe } from '../src/webtop/probe.ts';

const SECRET = 'סוד-Secret';
const event = { eventID: 1, eventType: 'איחור', eventDate: '2026-12-20T00:00:00', subjectName: 'מתמטיקה', teacherName: 'מורה א', hourName: 'שעה 1', remark: null, isJustified: false };
const lesson = { subject_name: 'אנגלית', teacher: 'מורה ב', descClass: 'נושא', homeWork: 'עמוד 5', files: [] };

type Handler = (url: string, init: RequestInit) => Promise<Response>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

/** A stand-in for the page: runs the real injected script against a fake server. */
function setup(handler: Handler, timeoutMs = 500, keepSession = true) {
  const seen: SeenCall[] = [];
  const messages: string[] = [];
  const scripts: string[] = [];
  let bridge: WebtopBridge;
  class XMLHttpRequest {
    open() {}
    setRequestHeader() {}
    send() {}
  }
  const window: Record<string, unknown> = {
    fetch: (url: string, init: RequestInit = {}) => handler(url, init),
    ReactNativeWebView: {
      postMessage: (raw: string) => {
        messages.push(raw);
        bridge.receive(SITE_ORIGIN, raw);
      },
    },
  };
  const context = vm.createContext({ window, document: { cookie: "" }, navigator: {}, XMLHttpRequest, URL, Headers, location: { origin: SITE_ORIGIN, pathname: '/dashboard', href: `${SITE_ORIGIN}/dashboard` } });
  bridge = new WebtopBridge({
    nonce: 'n',
    onSeen: (c) => seen.push(c),
    timeoutMs,
    inject: (s) => {
      scripts.push(s);
      vm.runInContext(s, context);
    },
  });
  bridge.keepSession = keepSession;
  vm.runInContext(bridge.installScript(), context);
  return { bridge, seen, messages, scripts, page: window as { fetch: (u: string, i?: RequestInit) => Promise<Response> } };
}
const kind = (k: string) => (e: unknown) => e instanceof WebtopError && e.kind === k;
const settle = () => new Promise((r) => setTimeout(r, 20));

test('a call sends JSON with the session cookie and returns data', async () => {
  let request: RequestInit = {};
  const { bridge } = setup(async (_, init) => ((request = init), json({ status: true, data: true })));
  assert.equal(await isLoggedIn(bridge), true);
  assert.equal(request.credentials, 'include');
  assert.equal(request.method, 'POST');
});

test('each failure is told apart', async () => {
  const call = (h: Handler) => setup(h, 50).bridge.call('initDashboard');
  await assert.rejects(call(async () => { throw new TypeError(); }), kind('offline'));
  await assert.rejects(call(async (_, i) => { if (i.mode === 'no-cors') return new Response(''); throw new TypeError(); }), kind('blocked'));
  await assert.rejects(call(async () => new Response('<html>Request blocked</html>', { status: 403 })), kind('blocked'));
  await assert.rejects(call(async () => json({}, 401)), kind('expired'));
  await assert.rejects(call(async () => new Response('<html>')), kind('unexpected'));
  await assert.rejects(call(async () => json({ status: false, errorDescription: SECRET })), kind('unexpected'));
  await assert.rejects(call(() => new Promise(() => {})), kind('timeout'));
});

test('an invalid token means logged out, but a network failure does not', async () => {
  assert.equal(await isLoggedIn(setup(async () => json({ status: false, data: null })).bridge), false);
  assert.equal(await isLoggedIn(setup(async () => json({ status: true, data: false })).bridge), false);
  await assert.rejects(isLoggedIn(setup(async () => { throw new TypeError(); }).bridge), kind('offline'));
});

test('the recorder keeps field names and types but never values', async () => {
  const { page, seen, messages } = setup(async () =>
    json({ status: true, data: [{ name: SECRET, when: '2026-12-01T08:00:00', [SECRET]: 1, a12345: 2 }, { name: null, extra: 5 }] }),
  );
  await page.fetch(`${API_ORIGIN}/server/api/Calendar/Get/987654321?id=${SECRET}`, { method: 'POST', body: JSON.stringify({ studentID: SECRET }), headers: { language: 'Secret' } });
  await settle();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, '/server/api/Calendar/Get/<id>');
  assert.deepEqual(seen[0].headers, ['language']);
  assert.deepEqual(seen[0].request, { studentID: 'string' });
  assert.deepEqual(seen[0].response, { status: 'boolean', data: [{ name: 'null|string', when: 'string(ISO date-time)', '<key>': 'number', extra: 'number' }] });
  assert.ok(!messages.join().includes('ecret') && !messages.join().includes('987654321'));
});

test('login calls are recorded without any body, and other hosts are ignored', async () => {
  const { page, seen } = setup(async () => json({ status: true, data: { token: SECRET } }));
  await page.fetch(`${API_ORIGIN}/server/api/user/LoginByUserNameAndPassword`, { method: 'POST', body: JSON.stringify({ Password: SECRET }) });
  await page.fetch('https://example.com/x');
  await settle();
  assert.equal(seen.length, 1);
  assert.ok(!('request' in seen[0]) && !('response' in seen[0]));
});

test('messages without the nonce or from another site are ignored', async () => {
  const { bridge, seen } = setup(async () => json({}));
  bridge.receive(SITE_ORIGIN, JSON.stringify({ kind: 'seen', nonce: 'x', entry: {} }));
  bridge.receive('https://webtop.smartschool.co.il.evil.com', JSON.stringify({ kind: 'seen', nonce: 'n', entry: {} }));
  bridge.receive(SITE_ORIGIN, 'null');
  assert.equal(seen.length, 0);
});

test('only SmartSchool addresses may open', () => {
  assert.ok(isSmartSchoolUrl('https://webtop.smartschool.co.il/x') && isSiteUrl(`${SITE_ORIGIN}/x`));
  for (const bad of ['http://webtop.smartschool.co.il', 'https://evilsmartschool.co.il', 'https://smartschool.co.il@evil.com/', 'https://evil.com/?a=.smartschool.co.il', 'javascript:1'])
    assert.equal(isSmartSchoolUrl(bad), false, bad);
});

test('dates use Israel time and the school year', () => {
  assert.equal(israelToday(new Date('2026-12-28T22:30:00Z')), '2026-12-29');
  assert.equal(israelToday(new Date('2026-07-01T21:30:00Z')), '2026-07-02');
  assert.equal(studyYear('2026-12-29'), 2027);
  assert.equal(studyYear('2027-06-20'), 2027);
  assert.equal(studyYear('2027-09-01'), 2028);
  assert.equal(serverDate('2026-12-20T23:59:00'), '2026-12-20');
  assert.equal(serverDate('20/12/2026'), null);
});

test('homework: double lessons merge, empty is empty, malformed fails', () => {
  const day = { date: '2026-12-29T00:00:00', hoursData: [{ scheduale: [lesson] }, { scheduale: [lesson, { ...lesson, homeWork: '' }] }, { scheduale: null }] };
  assert.equal(parseHomework([day]).length, 1);
  assert.deepEqual(parseHomework([]), []);
  assert.throws(() => parseHomework(null), kind('unexpected'));
  assert.throws(() => parseHomework({ other: [] }), kind('unexpected'));
});

test('discipline: newest first, stable key, malformed fails', () => {
  const events = parseDisciplineCard({ diciplineEvents: [event, { ...event, eventDate: '2026-12-22T00:00:00' }] });
  assert.deepEqual(events.map((e) => e.date), ['2026-12-22', '2026-12-20']);
  const again = parseDisciplineDashboard({ dataTable: { diciplineEvents: [{ ...event, eventID: 999 }] } });
  assert.equal(again[0].key, events[1].key);
  assert.throws(() => parseDisciplineCard({}), kind('unexpected'));
  assert.equal(compareRoutes(again, events), 'PupilCard has more');
  assert.equal(compareRoutes(again, again), 'same events');
  assert.throws(() => parseChildren({ childrens: null }), kind('unexpected'));
});

test('the full test run: one failing part does not hide the rest, and the report holds no data', async () => {
  const { bridge, scripts } = setup(async (url) => {
    if (url.endsWith('InitDashboard')) return json({ status: true, data: { childrens: [{ id: `${SECRET}\u2028`, firstName: SECRET, lastName: 'x', classCode: '7', classNum: 2 }] } });
    if (url.endsWith('GetPupilLessonsAndHomework')) return json({ status: true, data: [{ date: '2026-12-29T00:00:00', hoursData: [{ scheduale: [{ ...lesson, homeWork: SECRET }] }] }] });
    if (url.endsWith('dashboard/GetPupilDiciplineEvents')) return json({ status: false, errorDescription: SECRET }, 500);
    if (url.endsWith('PupilCard/GetPupilDiciplineEvents')) return json({ status: true, data: { diciplineEvents: [{ ...event, remark: SECRET }] } });
    return json({ status: true, data: [] });
  });
  const { children, report } = await runProbe(bridge, 2027);
  assert.equal(children.length, 1);
  assert.ok('items' in children[0].homework && children[0].homework.items.length === 2);
  assert.ok('failure' in children[0].disciplineDashboard);
  assert.ok('items' in children[0].disciplineCard && children[0].disciplineCard.items.length === 1);
  assert.ok(!JSON.stringify(report).includes('ecret'));
  assert.ok(scripts.every((s) => !s.includes('\u2028')));
});

test('interpret needs a data field', () => {
  assert.throws(() => interpret({ kind: 'result', id: 1, http: 200, json: true, body: { status: true }, shape: {} }), kind('unexpected'));
});

test('the log for the report holds outcomes and shapes, not values', async () => {
  const { bridge } = setup(async () => json({ status: true, data: [{ name: SECRET }] }));
  await bridge.call('initDashboard');
  assert.equal(bridge.log.get('initDashboard')?.outcome, 'ok');
  assert.ok(!JSON.stringify([...bridge.log.values()]).includes('ecret'));
});

test('a LogOut sent by the working page itself is held back, but not on the login page', async () => {
  for (const [keep, sent] of [[true, 0], [false, 1]] as const) {
    let calls = 0;
    const { bridge, page } = setup(async () => (calls++, json({ status: true, data: null })));
    assert.equal(bridge.keepSession, true);
    if (keep) void page.fetch(`${API_ORIGIN}/server/api/user/LogOut`, { method: 'POST' });
    else {
      const other = setup(async () => (calls++, json({ status: true, data: null })), 500, false);
      void other.page.fetch(`${API_ORIGIN}/server/api/user/LogOut`, { method: 'POST' });
    }
    await settle();
    assert.equal(calls, sent);
  }
});

test('a student account is taken from the website\'s own request, and stays out of the report', async () => {
  const bodies: string[] = [];
  const { bridge, page, seen } = setup(async (url, init) => {
    if (url.includes('PupilCard')) bodies.push(String(init.body));
    if (url.endsWith('InitDashboard')) return json({ status: true, data: { childrens: null } });
    return json({ status: true, data: url.includes('Dicipline') ? { diciplineEvents: [], dataTable: { diciplineEvents: [] } } : [] });
  });
  const running = runProbe(bridge, 2027);
  await settle(); // The website's request may come after ours.
  await page.fetch(`${API_ORIGIN}/server/api/dashboard/ChangesAndMessagesDataForToday`, { method: 'POST', body: JSON.stringify({ institutionCode: 1, selectedValue: '7|2', studentId: SECRET, ClassCode: 7 }) });
  const { children, report } = await running;
  await settle();
  assert.deepEqual([children[0].child.id, children[0].child.classCode, children[0].child.classNum], [SECRET, 7, '2']);
  assert.ok(bodies[0].includes(SECRET));
  assert.ok(!JSON.stringify([report, seen, [...bridge.log.values()]]).includes('ecret'));
});

test('403 from SmartSchool itself is not the firewall', async () => {
  await assert.rejects(setup(async () => json({ blocked: true, gradeCode: 1 }, 403)).bridge.call('homeworkByWeek'), kind('denied'));
});
