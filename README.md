# Sweety

Sweety is a small glucose journal. You can record one reading per time slot, correct or delete entries, and see how your readings change across a day or a month. It is a personal log, not a diagnostic tool.

**Stack:** React and Vite on the client, Node.js and Express on the server, and PostgreSQL for users, sessions, and readings.

## Run it locally

You need Node.js 22 or newer, npm, and PostgreSQL. Docker Compose is optional; it starts a local PostgreSQL 16 database if you do not already have one.

```sh
npm ci
cp .env.example .env
docker compose up -d --wait db
npm run db:migrate
npm run db:seed
```

If you already have PostgreSQL, skip Docker. Create an empty database for Sweety and set `DATABASE_URL` in `.env` before running the migration. The seed is optional; it creates the fake demo account and readings for today, this month, and the previous month. The default demo login is `demo@example.test`; the local demo password is configured in `.env.example`. Do not reuse it outside development.

Run the server and web client in separate terminals:

```sh
npm run server
```

```sh
npm run dev
```

Open the URL printed by Vite (normally `http://localhost:5173`). It proxies `/api` to port 3000. If you change the server port during development, change the proxy in `vite.config.js` too.

To serve the API and built client through Express instead:

```sh
npm run build
npm start
```

For a local production build, keep the development environment if using HTTP. In a real deployment use HTTPS and `NODE_ENV=production` so the session cookie is secure.

## Run the checks

```sh
npm test
npx playwright install chromium --only-shell
npm run test:browser
```

The six API tests cover real SQL constraints using the PostgreSQL engine in-process, password hashing and session revocation, validation, ownership, reporting dates and rounding, and simultaneous duplicate writes. The browser smoke test checks sign-up, login, report rendering, validation, edit, delete, mobile layout, and logout. It saves screenshots using generated sample data only.

If you want either check to use a running PostgreSQL server through the normal `pg` driver, set `TEST_DATABASE_URL` to a separate **disposable, empty database** before running it. Use a different disposable database for each suite if rerunning; the suites write fixed synthetic fixture accounts. Never point either suite at development or production data. Set `CHROMIUM_PATH` only if you want to use your own installed Chromium executable.

## What to look at

- [Login](docs/screenshots/01-login.png)
- [Dashboard and reports](docs/screenshots/02-dashboard.png)
- [Validation message](docs/screenshots/03-validation.png)
- [Mobile layout](docs/screenshots/04-mobile.png)

## Notes

- All report windows use the configured application time zone (default: Asia/Kolkata). A reading date is a calendar date, not a UTC instant. The selected date belongs to the daily and month-to-date reports; the monthly report always covers the whole **previous** calendar month.
- The database only permits the four known slots and enforces uniqueness for each user, date, and slot. That protects the daily cap even if two requests arrive together. Empty reports have a count of zero and do not show a made-up average.
- Passwords use bcrypt. The browser receives a random, HttpOnly session cookie; PostgreSQL stores only its hash. Every reading query is scoped to the authenticated user.
- I would add rate limits for authentication, automatic cleanup for expired sessions, and per-account time zones before putting this on the public internet. No real patient data belongs in this demo or its screenshots.
- AI disclosure: OpenAI’s Panda assistant generated the implementation, tests, and documentation for this take-home. The repository does not present the work as independently authored by the candidate.
