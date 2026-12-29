/**
 * JavaScript that runs inside the logged-in Webtop page.
 *
 * It does three jobs:
 *  1. call(): makes a request the way the website does, with the page's own session cookie.
 *  2. records which API paths the website itself calls. Only field names and types are
 *     recorded, and never anything for login calls. The one exception is the student id and class
 *     of a student account, which the app needs for its own calls; they never enter the report.
 *  3. on the working page, holds back a LogOut that the page sends before anyone touched it.
 *     The website does that whenever it shows its login screen, which would end the session.
 *     A logout the user taps still goes through.
 *
 * Kept as plain ES2017 text because it is injected as source.
 */
export const API_ORIGIN = 'https://webtopserver.smartschool.co.il';
export const SITE_ORIGIN = 'https://webtop.smartschool.co.il';
/** Opening the login page makes the website call LogOut, so it is opened only to log in. */
export const LOGIN_URL = `${SITE_ORIGIN}/account/login`;
export const WORK_URL = `${SITE_ORIGIN}/dashboard`;

function installer(nonce: string, keepSession: boolean): string {
  return `
if (!window.__wtCall && window.ReactNativeWebView && location.origin === ${JSON.stringify(SITE_ORIGIN)}) {
  var API = ${JSON.stringify(API_ORIGIN)};
  var NONCE = ${JSON.stringify(nonce)};
  var KEEP_SESSION = ${JSON.stringify(keepSession)};
  var realFetch = window.fetch.bind(window);

  var unaskedLogout = function (url) {
    try {
      var u = new URL(url, location.href);
      return KEEP_SESSION && u.origin === API && /\\/logout$/i.test(u.pathname) &&
        !(navigator.userActivation && navigator.userActivation.hasBeenActive);
    } catch (e) { return false; }
  };

  // The website adds these to every API call. Our calls reuse the page's own values, inside the page.
  var MIRRORED = ['language', 'rememberme', 'x-xsrf-token'];
  var siteHeaders = {};
  var callHeaders = function () {
    var h = { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json, text/plain, */*' };
    Object.keys(siteHeaders).forEach(function (n) { h[n] = siteHeaders[n]; });
    var m = /(?:^|; )XSRF-TOKEN=([^;]*)/.exec(document.cookie);
    if (m && h['x-xsrf-token']) h['x-xsrf-token'] = decodeURIComponent(m[1]);
    return h;
  };

  var send = function (msg) {
    msg.nonce = NONCE;
    window.ReactNativeWebView.postMessage(JSON.stringify(msg));
  };

  // A key can itself be data (a name, an id), so only plain identifiers are kept.
  var safeKey = function (k) {
    return /^[A-Za-z_][A-Za-z0-9_]{0,40}$/.test(k) && (k.match(/[0-9]/g) || []).length < 3 ? k : '<key>';
  };
  var safePath = function (p) {
    return p.split('/').map(function (s) {
      return s === '' || (/^[A-Za-z][A-Za-z_-]{0,50}$/.test(s)) ? s : '<id>';
    }).join('/');
  };

  var merge = function (a, b) {
    if (a === undefined) return b;
    if (b === undefined) return a;
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === 0 ? b : b.length === 0 ? a : [merge(a[0], b[0])];
    }
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      var out = {};
      Object.keys(a).concat(Object.keys(b)).forEach(function (k) { out[k] = merge(a[k], b[k]); });
      return out;
    }
    if (typeof a === 'string' && typeof b === 'string') {
      var parts = a.split('|');
      b.split('|').forEach(function (p) { if (parts.indexOf(p) < 0) parts.push(p); });
      return parts.sort().join('|');
    }
    if (a === 'null') return b;
    if (b === 'null') return a;
    return typeof a === 'string' ? b : a;
  };

  var shape = function (v, depth) {
    if (v === null) return 'null';
    if (typeof v === 'string') {
      if (v === '') return 'string(empty)';
      if (/^\\d{4}-\\d{2}-\\d{2}T/.test(v)) return 'string(ISO date-time)';
      if (/^\\d{1,2}[\\/.]\\d{1,2}[\\/.]\\d{2,4}/.test(v)) return 'string(d/m/y date)';
      return 'string';
    }
    if (typeof v !== 'object') return typeof v;
    if (depth > 9) return '...';
    if (Array.isArray(v)) {
      var item;
      v.slice(0, 300).forEach(function (x) { item = merge(item, shape(x, depth + 1)); });
      return item === undefined ? [] : [item];
    }
    var out = {};
    Object.keys(v).forEach(function (k) {
      var key = safeKey(k);
      out[key] = merge(out[key], shape(v[k], depth + 1));
    });
    return out;
  };

  var parse = function (text) {
    try { return { ok: true, value: JSON.parse(text) }; } catch (e) { return { ok: false }; }
  };

  // ---- 1. Our own calls ----
  window.__wtCall = function (nonce, id, path, body) {
    if (nonce !== NONCE) return;
    realFetch(API + path, {
      method: 'POST',
      credentials: 'include',
      headers: callHeaders(),
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (text) {
        var p = parse(text);
        send({
          kind: 'result', id: id, http: res.status, json: p.ok,
          body: p.ok ? p.value : null,
          shape: p.ok ? shape(p.value, 0) : 'not JSON'
        });
      });
    }).catch(function () {
      // The browser hides why a cross-origin call failed. An opaque request still tells
      // "server unreachable" (rejects) apart from "server answered but refused" (resolves).
      realFetch(API + '/', { mode: 'no-cors', credentials: 'omit', cache: 'no-store' }).then(
        function () { send({ kind: 'result', id: id, failed: 'refused' }); },
        function () { send({ kind: 'result', id: id, failed: 'unreachable' }); }
      );
    });
  };

  // ---- 2. Recorder for the website's calls ----
  // A student account has no list of children. The website sends its own id and class with its
  // requests, so they are taken from there.
  var noteStudent = function (url, body) {
    try {
      if (new URL(url, location.href).origin !== API || typeof body !== 'string') return;
      var b = JSON.parse(body);
      var id = b.studentId || b.studentID;
      if (typeof id !== 'string' || !id) return;
      var pair = typeof b.selectedValue === 'string' ? b.selectedValue.split('|') : [];
      var student = {
        id: id,
        classCode: b.ClassCode !== undefined ? b.ClassCode : b.classCode !== undefined ? b.classCode : pair[0],
        classNum: pair[1], institutionCode: b.institutionCode
      };
      if (student.classCode !== undefined) send({ kind: 'student', student: student });
    } catch (e) { /* not a request we understand */ }
  };

  var record = function (url, method, headers, reqBody, status, readValue) {
    try {
      var u = new URL(url, location.href);
      if (u.origin !== API) return;
      var login = /login|password|token|otp|sms/i.test(u.pathname) && !/\\/CheckToken$/.test(u.pathname);
      var entry = {
        screen: safePath(location.pathname), path: safePath(u.pathname), method: method,
        http: status, headers: headers.map(function (h) { return h.toLowerCase(); }).filter(function (h) { return safePath(h) === h; })
      };
      if (!login) {
        var req = typeof reqBody === 'string' ? parse(reqBody) : { ok: false };
        entry.request = req.ok ? shape(req.value, 0) : 'none or not JSON';
        var value = readValue();
        entry.response = value === undefined ? 'not JSON' : shape(value, 0);
      }
      send({ kind: 'seen', entry: entry });
    } catch (e) { /* recording must never disturb the site */ }
  };

  var X = XMLHttpRequest.prototype, open = X.open, setHeader = X.setRequestHeader, xsend = X.send;
  X.open = function (method, url) {
    this.__wt = { method: String(method), url: String(url), headers: [] };
    return open.apply(this, arguments);
  };
  X.setRequestHeader = function (name, value) {
    if (this.__wt) {
      this.__wt.headers.push(String(name));
      var n = String(name).toLowerCase();
      if (MIRRORED.indexOf(n) >= 0 && this.__wt.url.indexOf(API + '/') === 0) siteHeaders[n] = String(value);
    }
    return setHeader.apply(this, arguments);
  };
  X.send = function (body) {
    var xhr = this, info = this.__wt;
    if (info && unaskedLogout(info.url)) return;
    if (info) noteStudent(info.url, body);
    if (info) xhr.addEventListener('load', function () {
      record(info.url, info.method, info.headers, body, xhr.status, function () {
        if (xhr.responseType === 'json') return xhr.response === null ? undefined : xhr.response;
        if (xhr.responseType !== '' && xhr.responseType !== 'text') return undefined;
        var p = parse(xhr.responseText);
        return p.ok ? p.value : undefined;
      });
    });
    return xsend.apply(this, arguments);
  };

  var pageFetch = window.fetch;
  window.fetch = function (input, init) {
    if (unaskedLogout(typeof input === 'string' ? input : input.url || String(input))) return new Promise(function () {});
    var result = pageFetch.apply(window, arguments);
    try {
      var url = typeof input === 'string' ? input : input.url || String(input);
      var method = (init && init.method) || (input && input.method) || 'GET';
      var names = [];
      new Headers((init && init.headers) || (input && input.headers) || {}).forEach(function (_, n) { names.push(n); });
      noteStudent(url, init && init.body);
      result.then(function (res) {
        if (new URL(url, location.href).origin !== API) return;
        return res.clone().text().then(function (text) {
          record(url, method, names, init && init.body, res.status, function () {
            var p = parse(text);
            return p.ok ? p.value : undefined;
          });
        });
      }).catch(function () {});
    } catch (e) { /* as above */ }
    return result;
  };
}
`;
}

export function buildInstallScript(nonce: string, keepSession: boolean): string {
  return `(function () {${installer(nonce, keepSession)}})(); true;`;
}

/** Installs first if needed, so a call works even if the early injection was missed. */
export function buildCallScript(nonce: string, keepSession: boolean, id: number, path: string, body: unknown): string {
  // U+2028/2029 are valid JSON but have not always been valid in script source.
  const args = [nonce, id, path, body]
    .map((a) => JSON.stringify(a))
    .join(', ')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `${buildInstallScript(nonce, keepSession)}
(function () { if (window.__wtCall) window.__wtCall(${args}); })(); true;`;
}
