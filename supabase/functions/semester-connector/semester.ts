// Reading one student's semester for the connector. Every read goes to the database with the student's own sign-in
// (the token Claude got when they approved it), so row level security returns their rows and nobody else's. Read-only:
// this file only sends GET requests, and the connector holds no key that could write.
import type { Semester } from './tools.ts';

export interface Env { url: string; anonKey: string }

/// The signed-in student for this token, or null when the token isn't a valid sign-in.
export async function whoIs(env: Env, token: string): Promise<{ id: string; email?: string } | null> {
  const r = await fetch(`${env.url}/auth/v1/user`, { headers: { apikey: env.anonKey, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u?.id ? { id: u.id, email: u.email } : null;
}

/// Every row of one collection, a page at a time (the database returns at most 1000 rows per request).
async function rows(env: Env, token: string, query: string) {
  const out: { id: string; data: Record<string, unknown> }[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${env.url}/rest/v1/docs?select=id,data&${query}&order=id`, {
      headers: { apikey: env.anonKey, Authorization: `Bearer ${token}`, Range: `${from}-${from + 999}` },
    });
    if (!r.ok) throw new Error(`The database said ${r.status}.`);
    const page = await r.json();
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
/// A document as the apps hold it: with its row id when data.id is missing (shape() in data.js).
const shape = (r: { id: string; data: Record<string, unknown> }) => ({ ...(r.data || {}), id: (r.data as any)?.id ?? r.id });

/// The student's wall clock: Israel time, whatever time zone the server runs in. The rules read local time.
export function israelNow(at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map(x => [x.type, x.value]));
  return new Date(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
}

/// The student's courses, items, updates and settings, as of now.
export async function readSemester(env: Env, token: string): Promise<Semester> {
  const [courses, items, updates, prefs] = await Promise.all([
    rows(env, token, 'col=eq.course'),
    rows(env, token, 'col=eq.item'),
    rows(env, token, 'col=eq.update'),
    rows(env, token, 'col=eq.settings&id=eq.prefs'),
  ]);
  return { courses: courses.map(shape), items: items.map(shape), updates: updates.map(shape), prefs: prefs[0]?.data ?? {}, now: israelNow() };
}
