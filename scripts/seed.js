import 'dotenv/config';
import bcrypt from 'bcrypt';
import pg from 'pg';
import { reportWindows, todayInZone } from '../server/dates.js';
if (!process.env.DATABASE_URL || !process.env.SEED_PASSWORD || !process.env.SEED_EMAIL) throw new Error('Set DATABASE_URL, SEED_EMAIL and SEED_PASSWORD first.');
if (process.env.NODE_ENV === 'production') throw new Error('Demo seed is disabled in production.');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = await pool.connect();
try {
  const date = todayInZone(process.env.APP_TIME_ZONE || 'Asia/Kolkata');
  const { monthToDate: [first], monthly: [prevFirst, prevLast] } = reportWindows(date);
  const email = process.env.SEED_EMAIL.trim().toLowerCase();
  await db.query('BEGIN');
  const { rows: [existing] } = await db.query('SELECT id, name FROM app_user WHERE email = $1', [email]);
  if (existing && existing.name !== 'Sweety Demo') throw new Error('SEED_EMAIL is already used by a non-demo account.');
  const passwordHash = await bcrypt.hash(process.env.SEED_PASSWORD, 12);
  const { rows: [user] } = await db.query(
    'INSERT INTO app_user (name, email, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id',
    ['Sweety Demo', email, passwordHash],
  );
  for (const [day, slot, value] of [[prevFirst,1,98],[prevLast,3,142],[first,2,136],[date,1,104],[date,3,151]]) {
    await db.query('INSERT INTO reading (user_id, reading_date, slot, value) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, reading_date, slot) DO NOTHING', [user.id, day, slot, value]);
  }
  await db.query('COMMIT');
  console.log('Synthetic demo user and readings are ready.');
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  db.release();
  await pool.end();
}
