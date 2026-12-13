import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { createApp } from '../server/app.js';
import { isDate, reportWindows, todayInZone } from '../server/dates.js';

let db, server, base, pool;
const time = new Date('2026-10-15T08:00:00Z');
const date = '2026-10-15';
const read = (value, slot = 1, day = date) => ({ date: day, slot, value });

before(async () => {
  if (process.env.TEST_DATABASE_URL) {
    pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    db = pool;
  } else db = new PGlite();
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  await (pool ? db.query(schema) : db.exec(schema));
  server = createApp(db, { clock: () => time }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (pool) await pool.end();
  else if (db) await db.close();
});

async function call(route, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + '/api' + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const rawCookie = res.headers.get('set-cookie');
  return { status: res.status, body: res.status === 204 ? null : await res.json(), cookie: rawCookie?.split(';')[0], rawCookie };
}

async function account(name) {
  const credentials = { email: name.toLowerCase() + '@example.test', password: 'pass-demo-123' };
  assert.equal((await call('/auth/register', { method: 'POST', body: { name, ...credentials } })).status, 201);
  const session = await call('/auth/login', { method: 'POST', body: credentials });
  assert.equal(session.status, 200);
  return { ...credentials, ...session };
}

test('dates use the configured day boundary and previous full calendar month', () => {
  assert.equal(todayInZone('Asia/Kolkata', new Date('2026-10-15T19:30:00Z')), '2026-10-16');
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2024-02-29'), true);
  assert.deepEqual(reportWindows('2026-01-02').monthly, ['2025-12-01', '2025-12-31']);
  assert.deepEqual(reportWindows('2024-03-02').monthly, ['2024-02-01', '2024-02-29']);
});

test('password is bcrypt-hashed; session cookies work and logout revokes them', async () => {
  assert.equal((await call('/readings')).status, 401);
  const user = await account('HashAudit');
  assert.match(user.rawCookie, /HttpOnly/);
  assert.match(user.rawCookie, /SameSite=Strict/i);
  assert.equal(user.body.today, date);
  const { rows } = await db.query('SELECT password_hash FROM app_user WHERE email = $1', [user.email]);
  assert.match(rows[0].password_hash, /^\$2[aby]\$12\$/);
  assert.notEqual(rows[0].password_hash, user.password);
  const bad = await call('/auth/login', { method: 'POST', body: { email: user.email, password: 'bad-pass' } });
  assert.equal(bad.status, 401);
  assert.equal((await call('/auth/session', { cookie: user.cookie })).status, 200);
  assert.equal((await call('/auth/logout', { method: 'POST', cookie: user.cookie })).status, 204);
  assert.equal((await call('/auth/session', { cookie: user.cookie })).status, 401);
});

test('reading boundaries, duplicate slots, and the four-per-day cap', async () => {
  const { cookie } = await account('Boundaries');
  const post = (body) => call('/readings', { method: 'POST', cookie, body });
  for (const [input, pattern] of [
    [read(null), /enter a glucose value/],
    [read(39), /between 40 and 600/],
    [read(601), /between 40 and 600/],
    [read(94.3), /whole number/],
    [read(100, 1, '2026-10-16'), /future/],
    [read(100, 1, '2026-02-30'), /valid date/],
    [read(100, 5), /four time slots/],
  ]) {
    const r = await post(input);
    assert.equal(r.status, 400);
    assert.match(r.body.error, pattern);
  }
  assert.equal((await post(read(40, 1))).status, 201);
  const clash = await post(read(41, 1));
  assert.equal(clash.status, 409);
  assert.match(clash.body.error, /already have a Morning/);
  assert.equal((await post(read(600, 2))).status, 201);
  assert.equal((await post(read(110, 3))).status, 201);
  assert.equal((await post(read(115, 4))).status, 201);
  const capped = await post(read(99, 3));
  assert.equal(capped.status, 409);
  assert.match(capped.body.error, /only 4/);
  assert.equal((await call('/readings', { cookie })).body.readings.length, 4);
});

test('reading CRUD and reports stay isolated by user', async () => {
  const a = await account('OwnA');
  const b = await account('OwnB');
  const saved = await call('/readings', { method: 'POST', cookie: a.cookie, body: read(105) });
  const id = saved.body.reading.id;
  for (const method of ['PATCH', 'DELETE']) {
    assert.equal((await call('/readings/' + id, { method, cookie: b.cookie, body: method === 'PATCH' ? read(300) : undefined })).status, 404);
  }
  assert.deepEqual((await call('/readings', { cookie: b.cookie })).body.readings, []);
  assert.equal((await call('/reports', { cookie: b.cookie })).body.daily.count, 0);
  assert.equal((await call('/readings/' + id, { method: 'PATCH', cookie: a.cookie, body: read(108, 2, '2026-10-14') })).body.reading.value, 108);
  assert.equal((await call('/readings?date=2026-10-14', { cookie: a.cookie })).body.readings[0].slot, 2);
  assert.equal((await call('/readings/' + id, { method: 'DELETE', cookie: a.cookie })).status, 204);
  assert.deepEqual((await call('/readings?date=2026-10-14', { cookie: a.cookie })).body.readings, []);
});

test('reports use inclusive date windows, order slots, and round averages once', async () => {
  const { cookie } = await account('Reporter');
  for (const [value, slot, day] of [
    [130, 2, '2026-08-31'], [92, 1, '2026-09-01'], [107, 2, '2026-09-30'],
    [104, 4, '2026-10-01'], [141, 3, date], [99, 1, date], [110, 2, date],
  ]) assert.equal((await call('/readings', { method: 'POST', cookie, body: read(value, slot, day) })).status, 201);
  const r = await call('/reports?date=2026-10-15', { cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.daily.readings.map(x => x.slot), [1, 2, 3]);
  assert.deepEqual([r.body.daily.lowest, r.body.daily.highest, r.body.daily.average, r.body.daily.count], [99, 141, 116.7, 3]);
  assert.deepEqual(r.body.monthToDate, { start: '2026-10-01', end: '2026-10-15', highest: 141, lowest: 99, average: 113.5, count: 4 });
  assert.deepEqual(r.body.monthly, { start: '2026-09-01', end: '2026-09-30', highest: 107, lowest: 92, average: 99.5, count: 2 });
  const empty = await call('/reports?date=2026-10-14', { cookie });
  assert.equal(empty.body.daily.count, 0);
  assert.equal(empty.body.daily.average, null);
  assert.deepEqual(empty.body.daily.readings, []);
});

test('simultaneous writes cannot create duplicate readings', async () => {
  const { cookie } = await account('Concurrent');
  const attempts = await Promise.all([101, 102].map((value) => call('/readings', { method: 'POST', cookie, body: read(value, 2) })));
  assert.deepEqual(attempts.map(x => x.status).sort(), [201, 409]);
});
