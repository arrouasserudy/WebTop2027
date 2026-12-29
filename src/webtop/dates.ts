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

/**
 * The server is documented to send Israel local time with no offset, so the date is read as text.
 * If an offset ever does appear, it is a real instant and is converted.
 */
export function serverDate(value: unknown): string | null {
  if (typeof value === 'string' && /T.*(Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const instant = new Date(value);
    return Number.isNaN(instant.getTime()) ? null : israelToday(instant);
  }
  const m = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value) : null;
  return m ? m[1] : null;
}

// Calendar arithmetic is done in UTC on date-only strings, so daylight saving cannot shift a day.
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, n: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 is Sunday. */
export const weekday = (day: string): number => utc(day).getUTCDay();
export const sundayOf = (day: string): string => addDays(day, -weekday(day));
export const weeksBetween = (fromSunday: string, toSunday: string): number =>
  Math.round((utc(toSunday).getTime() - utc(fromSunday).getTime()) / 604_800_000);

const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const shortDate = (day: string): string => {
  const [, m, d] = day.split('-').map(Number);
  return `${d}.${m}`;
};
export function dayTitle(day: string, today: string): string {
  const name = weekday(day) === 6 ? 'שבת' : `יום ${DAYS[weekday(day)]}`;
  const prefix = day === today ? 'היום, ' : day === addDays(today, 1) ? 'מחר, ' : '';
  return `${prefix}${name} ${shortDate(day)}`;
}

/** When data was last updated, in words. */
export function updatedText(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'עודכן עכשיו';
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(at);
  const day = israelToday(new Date(at));
  return day === israelToday(new Date(now)) ? `עודכן לאחרונה ב-${time}` : `עודכן לאחרונה ב-${shortDate(day)}, ${time}`;
}
