import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const slots = ['Morning (fasting)', 'After breakfast', 'After lunch', 'After dinner'];
const prettyDate = (date) => new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
}).format(new Date(date + 'T00:00:00Z'));
const errorText = (error) => error.message || 'Something went wrong. Please try again.';

async function api(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch('/api' + path, {
    method, signal, credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return null;
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error || 'Something went wrong.'), { status: response.status });
  return payload;
}

function Brand() {
  return <div className="brand"><span aria-hidden="true" className="drop">
    <svg viewBox="0 0 24 24" fill="none"><path d="M12 2.5c3.6 4.9 7 8.3 7 12.1a7 7 0 1 1-14 0c0-3.8 3.4-7.2 7-12.1Z" fill="currentColor"/><path d="M8.7 15a3.3 3.3 0 0 0 3.3 3.3" stroke="#16473e" strokeWidth="1.5" strokeLinecap="round"/></svg>
  </span>Sweety</div>;
}

function Auth({ onLogin }) {
  const [register, setRegister] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setFeedback('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (register) {
        const result = await api('/auth/register', { method: 'POST', body: values });
        setFeedback(result.message);
        setRegister(false);
      } else onLogin(await api('/auth/login', { method: 'POST', body: values }));
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <main className="auth-page">
    <div className="auth-card">
      <Brand />
      <span className="eyebrow">YOUR GLUCOSE JOURNAL</span>
      <h1>{register ? 'Create your account' : 'Welcome back'}</h1>
      <p className="muted">Log your readings and keep a clear record of how they change over time.</p>
      <form onSubmit={submit} className="fields">
        {register && <label>Name<input name="name" autoComplete="name" required maxLength="100" placeholder="Your name" /></label>}
        <label>Email<input name="email" type="email" autoComplete="email" required placeholder="you@example.com" /></label>
        <label>Password<input key={register ? 'new' : 'current'} name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 8 : undefined} placeholder={register ? 'At least 8 characters' : 'Your password'} /></label>
        {error && <p className="message error" role="alert">{error}</p>}
        {feedback && <p className="message success" role="status">{feedback}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Log in'}</button>
      </form>
      <p className="auth-footer">{register ? 'Already have an account?' : 'New to Sweety?'} <button className="text-button" type="button" onClick={() => { setRegister(!register); setError(''); setFeedback(''); }} disabled={busy}>{register ? 'Log in' : 'Create an account'}</button></p>
    </div>
  </main>;
}

function ReadingForm({ today, date, initial, onSaved, onCancel }) {
  const [values, setValues] = useState({ date: initial?.date ?? date, slot: initial?.slot ?? '', value: initial?.value ?? '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setValues((v) => ({ ...v, [key]: event.target.value }));
  async function save(event) {
    event.preventDefault();
    setError('');
    if (values.value === '') return setError('Please enter a glucose value.');
    if (!/^\d+$/.test(String(values.value)) || Number(values.value) < 40 || Number(values.value) > 600) return setError('Value must be a whole number between 40 and 600 mg/dl.');
    if (!values.date) return setError('Please enter a valid date.');
    if (values.date > today) return setError('Date cannot be in the future.');
    if (!values.slot) return setError('Please choose one of the four time slots.');
    setBusy(true);
    try {
      const saved = await api(initial ? '/readings/' + initial.id : '/readings', {
        method: initial ? 'PATCH' : 'POST', body: { date: values.date, slot: Number(values.slot), value: Number(values.value) },
      });
      onSaved(saved.reading.date, initial ? 'Reading updated.' : 'Reading added.');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <form className="fields" onSubmit={save} noValidate>
    <label>Reading date<input aria-label="Reading date" type="date" value={values.date} onChange={set('date')} max={today} /></label>
    <label>Time slot<select value={values.slot} onChange={set('slot')}>
      <option value="">Choose a time slot</option>
      {slots.map((s, i) => <option value={i + 1} key={s}>{s}</option>)}
    </select></label>
    <label>Glucose value (mg/dl)<input type="text" inputMode="numeric" value={values.value} onChange={set('value')} placeholder="e.g. 108" aria-describedby="range-guide" /></label>
    <div id="range-guide" className="field-note">Enter a whole number from 40 to 600 mg/dl.</div>
    {error && <p className="message error" role="alert">{error}</p>}
    <div className="buttons"><button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Add reading'}</button>{initial && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button>}</div>
  </form>;
}

function ReportCard({ name, report }) {
  return <section className="report-card">
    <h3>{name}</h3>
    <p className="muted range">{report.start === report.end ? prettyDate(report.start) : prettyDate(report.start) + ' to ' + prettyDate(report.end)}</p>
    {!report.count ? <p className="empty">No readings in this period yet.</p> : <dl className="metrics">
      <div><dt>Highest</dt><dd>{report.highest}</dd></div>
      <div><dt>Lowest</dt><dd>{report.lowest}</dd></div>
      <div><dt>Average</dt><dd>{report.average.toFixed(1)}</dd></div>
      <div><dt>Readings</dt><dd>{report.count}</dd></div>
    </dl>}
  </section>;
}

function Dashboard({ session, onLogout }) {
  const [date, setDate] = useState(session.today);
  const [edit, setEdit] = useState(null);
  const [version, setVersion] = useState(0);
  const [reports, setReports] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setReports(null);
    setError('');
    api('/reports?date=' + encodeURIComponent(date), { signal: controller.signal })
      .then(setReports)
      .catch((e) => {
        if (e.name === 'AbortError') return;
        if (e.status === 401) return onLogout();
        setError(errorText(e));
      });
    return () => controller.abort();
  }, [date, version, onLogout]);

  function saved(nextDate, message) {
    setEdit(null);
    setDate(nextDate);
    setFeedback(message);
    setVersion((n) => n + 1);
  }
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api('/readings/' + pendingDelete.id, { method: 'DELETE' });
      if (edit?.id === pendingDelete.id) setEdit(null);
      setPendingDelete(null);
      setFeedback('Reading deleted.');
      setVersion((n) => n + 1);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  async function logOut() {
    try { await api('/auth/logout', { method: 'POST' }); onLogout(); }
    catch (e) { setError(errorText(e)); }
  }

  return <>
    <header className="topbar"><div className="shell top-inner"><Brand /><button type="button" className="secondary logout" onClick={logOut}>Log out</button></div></header>
    <main className="shell">
      <div className="hero">
        <div><span className="eyebrow">YOUR GLUCOSE JOURNAL</span><h1>Glucose overview</h1><p>Your readings, one day at a time.</p></div>
        <label>Report date<input aria-label="Report date" type="date" value={date} max={session.today} onChange={(e) => {
          const next = e.target.value;
          if (next && next <= session.today) { setDate(next); setEdit(null); setFeedback(''); setPendingDelete(null); }
        }} /></label>
      </div>
      {feedback && <div className="message success" role="status">{feedback}</div>}
      {error && <div className="message error" role="alert">{error}</div>}
      <section aria-labelledby="report-title" className="report-area">
        <div className="section-title"><h2 id="report-title">Reports</h2><span className="muted">Glucose values in mg/dl</span></div>
        {reports ? <div className="report-grid">
          <ReportCard name="Daily" report={reports.daily} />
          <ReportCard name="Month to date" report={reports.monthToDate} />
          <ReportCard name="Previous month" report={reports.monthly} />
        </div> : !error && <p className="muted">Loading reports…</p>}
      </section>
      <div className="main-grid">
        <section className="panel" aria-labelledby="daily-title">
          <div className="section-title"><h2 id="daily-title">Daily readings</h2><span className="muted">{prettyDate(date)}</span></div>
          {reports?.daily.readings.length ? <ul className="readings">
            {reports.daily.readings.map((r) => <li key={r.id}>
              <div><strong>{slots[r.slot - 1]}</strong><p className="muted">{r.value} mg/dl</p></div>
              <div className="buttons action-buttons"><button className="text-button" type="button" aria-label={'Edit ' + slots[r.slot - 1] + ' reading'} onClick={() => { setEdit(r); setFeedback(''); setPendingDelete(null); }}>Edit</button><button className="text-button danger" type="button" aria-label={'Delete ' + slots[r.slot - 1] + ' reading'} onClick={() => setPendingDelete(r)}>Delete</button></div>
            </li>)}
          </ul> : reports && <p className="empty">Nothing logged for this date yet. Add a reading to get started.</p>}
          {pendingDelete && <div className="confirm"><p>Delete the {slots[pendingDelete.slot - 1]} reading?</p><div className="buttons"><button type="button" className="danger-button" disabled={busy} onClick={remove}>Delete reading</button><button type="button" className="secondary" disabled={busy} onClick={() => setPendingDelete(null)}>Cancel</button></div></div>}
        </section>
        <section className="panel" aria-labelledby="entry-title">
          <h2 id="entry-title">{edit ? 'Edit reading' : 'Add a reading'}</h2>
          <p className="muted">Log one reading per slot, up to four per day.</p>
          <ReadingForm key={(edit?.id ?? 'new') + ':' + date + ':' + version} today={session.today} date={date} initial={edit} onSaved={saved} onCancel={() => setEdit(null)} />
        </section>
      </div>
      <footer className="muted">Sweety is a personal log, not medical advice.</footer>
    </main>
  </>;
}

function App() {
  const [session, setSession] = useState(undefined);
  const logout = React.useCallback(() => setSession(null), []);
  useEffect(() => {
    const controller = new AbortController();
    api('/auth/session', { signal: controller.signal }).then(setSession)
      .catch((e) => { if (e.name !== 'AbortError') setSession(null); });
    return () => controller.abort();
  }, []);
  if (session === undefined) return <main className="auth-page"><p className="muted">Loading Sweety…</p></main>;
  if (!session) return <Auth onLogin={setSession} />;
  return <Dashboard session={session} onLogout={logout} />;
}

createRoot(document.getElementById('root')).render(<App />);
