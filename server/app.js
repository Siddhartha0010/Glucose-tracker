import express from 'express';
import bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';
import { isDate, reportWindows, slots, todayInZone } from './dates.js';

const COOKIE = 'sweety_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const SELECT_READING = "id, to_char(reading_date, 'YYYY-MM-DD') AS date, slot, value";
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const emailOf = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const fail = (res, status, error) => res.status(status).json({ error });
const slotError = (slot) => `You already have an ${slots[slot - 1]} reading for this date.`.replace('an Morning', 'a Morning');
const parseCookie = (req) => req.headers.cookie?.match(/(?:^|;\s*)sweety_session=([a-f0-9]{64})(?=;|$)/)?.[1];

export function createApp(db, { zone = 'Asia/Kolkata', secure = false, clock = () => new Date() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const nowDate = () => todayInZone(zone, clock());
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure, path: '/' };

  function errorForReading({ date, slot, value } = {}) {
    if (value === '' || value == null) return 'Please enter a glucose value.';
    if (!Number.isInteger(value) || value < 40 || value > 600) return 'Value must be a whole number between 40 and 600 mg/dl.';
    if (!isDate(date)) return 'Please enter a valid date.';
    if (date > nowDate()) return 'Date cannot be in the future.';
    if (!Number.isInteger(slot) || !slots[slot - 1]) return 'Please choose one of the four time slots.';
    return '';
  }

  app.post('/api/auth/register', async (req, res) => {
    const { name, email, password } = req.body ?? {};
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanEmail = emailOf(email);
    if (!cleanName || cleanName.length > 100) return fail(res, 400, 'Enter a name between 1 and 100 characters.');
    if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return fail(res, 400, 'Enter a valid email address.');
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) return fail(res, 400, 'Use at least 8 characters and at most 72 UTF-8 bytes for your password.');
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      await db.query('INSERT INTO app_user (name, email, password_hash) VALUES ($1, $2, $3)', [cleanName, cleanEmail, passwordHash]);
    } catch (error) {
      if (error.code === '23505') return fail(res, 409, 'This email is already registered.');
      throw error;
    }
    return res.status(201).json({ message: 'Account created. You can log in now.' });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof password !== 'string' || Buffer.byteLength(password) > 72) return fail(res, 401, 'Email or password is incorrect.');
    const { rows: [row] } = await db.query('SELECT id, name, email, password_hash FROM app_user WHERE email = $1', [emailOf(email)]);
    if (!row || !(await bcrypt.compare(password, row.password_hash))) return fail(res, 401, 'Email or password is incorrect.');
    const old = parseCookie(req);
    if (old) await db.query('DELETE FROM app_session WHERE token_hash = $1', [hashToken(old)]);
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(clock().getTime() + SESSION_MS);
    await db.query('INSERT INTO app_session (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), row.id, expiresAt]);
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
    return res.json({ user: { id: row.id, name: row.name, email: row.email }, today: nowDate() });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = parseCookie(req);
    if (token) await db.query('DELETE FROM app_session WHERE token_hash = $1', [hashToken(token)]);
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });

  const authorized = async (req, res, next) => {
    const token = parseCookie(req);
    if (!token) return fail(res, 401, 'Please log in.');
    const result = await db.query(
      'SELECT u.id, u.name, u.email FROM app_user u JOIN app_session s ON s.user_id = u.id WHERE s.token_hash = $1 AND s.expires_at > $2',
      [hashToken(token), clock()],
    );
    if (!result.rows.length) return fail(res, 401, 'Please log in.');
    req.user = result.rows[0];
    return next();
  };

  app.get('/api/auth/session', authorized, (req, res) => res.json({ user: req.user, today: nowDate() }));

  app.get('/api/readings', authorized, async (req, res) => {
    const date = req.query.date ?? nowDate();
    if (!isDate(date)) return fail(res, 400, 'Please enter a valid date.');
    if (date > nowDate()) return fail(res, 400, 'Date cannot be in the future.');
    const { rows } = await db.query(
      `SELECT ${SELECT_READING} FROM reading WHERE user_id = $1 AND reading_date = $2 ORDER BY slot`,
      [req.user.id, date],
    );
    return res.json({ readings: rows });
  });

  app.post('/api/readings', authorized, async (req, res) => {
    const input = req.body ?? {};
    const message = errorForReading(input);
    if (message) return fail(res, 400, message);
    const { date, slot, value } = input;
    const { rows: [day] } = await db.query(
      'SELECT COUNT(*)::int AS count, COALESCE(bool_or(slot = $3), false) AS occupied FROM reading WHERE user_id = $1 AND reading_date = $2',
      [req.user.id, date, slot],
    );
    if (day.count >= 4) return fail(res, 409, 'You can add only 4 readings per day.');
    if (day.occupied) return fail(res, 409, slotError(slot));
    try {
      const { rows: [reading] } = await db.query(
        `INSERT INTO reading (user_id, reading_date, slot, value) VALUES ($1, $2, $3, $4) RETURNING ${SELECT_READING}`,
        [req.user.id, date, slot, value],
      );
      return res.status(201).json({ reading });
    } catch (error) {
      if (error.code === '23505') return fail(res, 409, slotError(slot));
      throw error;
    }
  });

  const readingId = (value) => /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 2_147_483_647;
  app.patch('/api/readings/:id', authorized, async (req, res) => {
    if (!readingId(req.params.id)) return fail(res, 404, 'Reading not found.');
    const input = req.body ?? {};
    const message = errorForReading(input);
    if (message) return fail(res, 400, message);
    const { date, slot, value } = input;
    try {
      const { rows: [reading] } = await db.query(
        `UPDATE reading SET reading_date = $3, slot = $4, value = $5 WHERE id = $1 AND user_id = $2 RETURNING ${SELECT_READING}`,
        [req.params.id, req.user.id, date, slot, value],
      );
      if (!reading) return fail(res, 404, 'Reading not found.');
      return res.json({ reading });
    } catch (error) {
      if (error.code === '23505') return fail(res, 409, slotError(slot));
      throw error;
    }
  });

  app.delete('/api/readings/:id', authorized, async (req, res) => {
    if (!readingId(req.params.id)) return fail(res, 404, 'Reading not found.');
    const { rows } = await db.query('DELETE FROM reading WHERE id = $1 AND user_id = $2 RETURNING id', [req.params.id, req.user.id]);
    if (!rows.length) return fail(res, 404, 'Reading not found.');
    return res.status(204).end();
  });

  app.get('/api/reports', authorized, async (req, res) => {
    const date = req.query.date ?? nowDate();
    if (!isDate(date) || date < '0001-02-01') return fail(res, 400, 'Please enter a valid date (February 1, 0001 or later).');
    if (date > nowDate()) return fail(res, 400, 'Date cannot be in the future.');
    const windows = reportWindows(date);
    const reports = Object.fromEntries(await Promise.all(Object.entries(windows).map(async ([key, [start, end]]) => {
      const { rows: [row] } = await db.query(
        'SELECT MAX(value) AS highest, MIN(value) AS lowest, ROUND(AVG(value), 1)::float8 AS average, COUNT(*)::int AS count FROM reading WHERE user_id = $1 AND reading_date BETWEEN $2 AND $3',
        [req.user.id, start, end],
      );
      return [key, { start, end, ...row }];
    })));
    const daily = await db.query(`SELECT ${SELECT_READING} FROM reading WHERE user_id = $1 AND reading_date = $2 ORDER BY slot`, [req.user.id, date]);
    reports.daily.readings = daily.rows;
    return res.json(reports);
  });

  app.use('/api', (_req, res) => fail(res, 404, 'API route not found.'));
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return fail(res, 400, 'Please send valid JSON.');
    if (error.type === 'entity.too.large') return fail(res, 413, 'Request is too large.');
    console.error('Application error:', error.code ?? error.name);
    return fail(res, 500, 'Something went wrong. Please try again.');
  });
  return app;
}
