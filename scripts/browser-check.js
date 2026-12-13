import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import bcrypt from 'bcrypt';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';

const native = process.env.TEST_DATABASE_URL;
const db = native ? new pg.Pool({ connectionString: native }) : new PGlite();
const screenshotDir = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
let server, browser;
try {
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  await (native ? db.query(schema) : db.exec(schema));
  const today = '2026-10-15';
  const clock = () => new Date(today + 'T12:00:00Z');
  const { rows: [demo] } = await db.query(
    'INSERT INTO app_user (name, email, password_hash) VALUES ($1,$2,$3) RETURNING id',
    ['Sweety Demo', 'sweety-browser@example.test', await bcrypt.hash('fake-demo-password', 12)],
  );
  for (const [date, slot, value] of [
    ['2026-09-01', 1, 102], ['2026-09-19', 2, 153], ['2026-09-30', 3, 142],
    ['2026-10-01', 1, 99], ['2026-10-11', 3, 147], [today, 1, 104], [today, 3, 151],
  ]) {
    await db.query('INSERT INTO reading (user_id, reading_date, slot, value) VALUES ($1,$2,$3,$4)', [demo.id, date, slot, value]);
  }
  const app = express();
  app.use(createApp(db, { clock }));
  app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const options = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  browser = await chromium.launch({ ...options, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const faults = [];
  page.on('pageerror', (error) => faults.push(error.message));
  await mkdir(screenshotDir, { recursive: true });

  const check = async (locator, text) => {
    await locator.waitFor();
    if (text) assert.match(await locator.innerText(), text);
  };
  await page.goto(url);
  await check(page.getByRole('heading', { name: 'Welcome back' }));
  await page.screenshot({ path: screenshotDir + '01-login.png', fullPage: true });
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Browser test user');
  await page.getByLabel('Email').fill('sweety-new@example.test');
  await page.getByLabel('Password').fill('fake-demo-password');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await check(page.getByRole('status'), /Account created/);

  await page.getByLabel('Email').fill('sweety-browser@example.test');
  await page.getByLabel('Password').fill('fake-demo-password');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await check(page.getByRole('heading', { name: 'Glucose overview' }));
  await check(page.getByRole('heading', { name: 'Previous month' }));
  await check(page.getByText('127.5', { exact: true }));
  await page.screenshot({ path: screenshotDir + '02-dashboard.png', fullPage: true });
  await page.getByRole('button', { name: 'Add reading', exact: true }).click();
  await check(page.getByRole('alert'), /Please enter a glucose value/);
  await page.screenshot({ path: screenshotDir + '03-validation.png', fullPage: true });

  await page.getByLabel('Time slot').selectOption('2');
  await page.getByLabel('Glucose value (mg/dl)').fill('138');
  await page.getByRole('button', { name: 'Add reading', exact: true }).click();
  await check(page.getByRole('status'), /Reading added/);
  await page.getByRole('button', { name: 'Edit After breakfast reading' }).click();
  await page.getByLabel('Glucose value (mg/dl)').fill('135');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await check(page.getByRole('status'), /Reading updated/);
  await check(page.getByText('135 mg/dl', { exact: true }));
  await page.getByRole('button', { name: 'Delete After breakfast reading' }).click();
  await page.getByRole('button', { name: 'Delete reading', exact: true }).click();
  await check(page.getByRole('status'), /Reading deleted/);
  await check(page.getByText('127.5', { exact: true }));
  assert.equal(await page.getByRole('button', { name: 'Edit After breakfast reading' }).count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: screenshotDir + '04-mobile.png', fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.getByRole('button', { name: 'Log out' }).click();
  await check(page.getByRole('heading', { name: 'Welcome back' }));
  assert.deepEqual(faults, []);
  console.log('Chromium browser check passed: sign up, login, reports, validation, add, edit, delete, mobile layout and logout.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await (native ? db.end() : db.close());
}
