import 'dotenv/config';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';
import { createApp } from './app.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required. Copy .env.example to .env first.');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const root = express();
const zone = process.env.APP_TIME_ZONE || 'Asia/Kolkata';
new Intl.DateTimeFormat('en', { timeZone: zone }).format();
const port = Number(process.env.PORT || 3000);
root.use(createApp(db, { zone, secure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production' }));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
if (existsSync(dist)) {
  root.use(express.static(dist));
  root.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: dist }));
}
await db.query('SELECT 1 FROM app_user LIMIT 1');
const server = root.listen(port, () => console.log(`Sweety running on port ${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.end().catch(console.error)));
}
