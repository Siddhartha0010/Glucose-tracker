export const slots = Object.freeze([
  'Morning (fasting)', 'After breakfast', 'After lunch', 'After dinner',
]);

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

export function todayInZone(zone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [fields.year.padStart(4, '0'), fields.month, fields.day].join('-');
}

export function reportWindows(date) {
  const first = date.slice(0, 7) + '-01';
  const lastPrevious = new Date(new Date(first + 'T00:00:00Z').getTime() - 86_400_000).toISOString().slice(0, 10);
  return {
    daily: [date, date],
    monthToDate: [first, date],
    monthly: [lastPrevious.slice(0, 7) + '-01', lastPrevious],
  };
}
