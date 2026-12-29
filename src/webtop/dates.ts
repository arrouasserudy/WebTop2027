/** Today's calendar date in Israel, as YYYY-MM-DD, whatever the phone's time zone. */
export function israelToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The year the school year ends in: 2026-27 is 2027. It starts on 1 September. */
export function studyYear(today: string): number {
  const [y, m] = today.split('-').map(Number);
  return m >= 9 ? y + 1 : y;
}

/** The server sends Israel local time with no offset, so the date is read as text, never converted. */
export function serverDate(value: unknown): string | null {
  const m = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value) : null;
  return m ? m[1] : null;
}
