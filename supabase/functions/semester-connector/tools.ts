// The connector's tools: what Claude can ask about the student's semester. Pure functions over one snapshot of
// their documents (semester.ts reads it); nothing here writes. The rules (status, ranking, catch-up) are the web
// app's own rules.js, copied in as rules.gen.js by contract/gen_connector_rules.mjs, so the answers match the apps.
import Rules from './rules.gen.js';

type Doc = Record<string, any>;
export interface Semester { courses: Doc[]; items: Doc[]; updates: Doc[]; prefs: Doc; now: Date }

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  run(s: Semester, args: Record<string, unknown>): unknown;
}

// ---------- What the apps show ----------
const profile = (c: Doc) => c.profile || {};
/// Courses the student hasn't hidden, in their order (visibleCourses in models.js and the iPhone app).
export const visibleCourses = (s: Semester) =>
  s.courses.filter(c => !profile(c).hidden)
    .sort((a, b) => (profile(a).rank ?? 1000) - (profile(b).rank ?? 1000) || (a.order ?? 99) - (b.order ?? 99));
/// Items the student hasn't hidden, of courses they haven't hidden.
export function visibleItems(s: Semester) {
  const hidden = new Set(s.courses.filter(c => profile(c).hidden).map(c => c.id));
  return s.items.filter(i => !i.hidden && !hidden.has(i.c));
}

/// The course a name points at: its short name, number, id, or part of its name. Throws when none or several match.
export function findCourse(s: Semester, name: unknown) {
  const q = String(name ?? '').trim().toLowerCase();
  if (!q) throw new Error('Say which course: its short name, number or name.');
  const all = visibleCourses(s);
  const exact = all.filter(c => [c.short, c.code, c.id].some(v => String(v ?? '').toLowerCase() === q));
  if (exact.length === 1) return exact[0];
  const part = all.filter(c => String(c.name ?? '').toLowerCase().includes(q) || String(profile(c).nickname ?? '').toLowerCase().includes(q));
  if (part.length === 1) return part[0];
  const names = all.map(c => `${c.short} (${c.name})`).join(', ');
  throw new Error(part.length ? `"${name}" matches several courses: ${part.map(c => c.short).join(', ')}.` : `No course "${name}". The courses are: ${names}.`);
}

// ---------- How things are described ----------
const shortName = (s: Semester, id: string) => s.courses.find(c => c.id === id)?.short ?? id;
const label = (it: Doc) => it.title || `${it.type}${it.n ? ' ' + it.n : ''}`;
const compact = (o: Doc) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));

/// One task, lecture or exam as Claude sees it: what it is, when, what the apps say about it, and its links.
export function describeItem(s: Semester, it: Doc) {
  return compact({
    id: it.id, course: shortName(s, it.c), type: it.type, title: label(it),
    date: it.date, time: it.time, opens: it.opens,
    status: Rules.state(it, s.now).text,
    weight: it.weight != null ? `${it.weight}%` : undefined,
    importance: Rules.isSession(it) ? undefined : ['', 'normal', 'high', 'top'][Rules.importance(it)],
    topic: it.topic, note: it.note, link: it.link, grade: it.grade,
    recordings: (it.recordings || []).map((r: Doc) => compact({ date: r.date, group: r.group, url: r.url })),
  });
}
function describeUpdate(s: Semester, u: Doc) {
  return compact({ kind: u.kind, at: u.at, course: u.course ? shortName(s, u.course) : undefined, text: u.text, detail: u.detail, link: u.link, item: u.item });
}

const today = (s: Semester) => Rules.iso(s.now);
const ahead = (s: Semester, days: number) => Rules.iso(Rules.addDays(s.now, days));
const days = (v: unknown, fallback: number, max = 120) => Math.min(max, Math.max(1, Math.round(Number(v) || fallback)));
const byDate = (a: Doc, b: Doc) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || String(a.time ?? '').localeCompare(String(b.time ?? ''));
const behind = (s: Semester, items: Doc[]) => items.filter(i => Rules.isSession(i) && Rules.state(i, s.now).key === 'watch').sort(byDate);
const newest = (a: Doc, b: Doc) => String(b.at ?? '').localeCompare(String(a.at ?? ''));
function recentUpdates(s: Semester, n: number, courseId?: string) {
  const since = new Date(s.now.getTime() - n * 864e5).toISOString();
  return s.updates.filter(u => !u.undone && String(u.at ?? '') >= since && (!courseId || u.course === courseId)).sort(newest);
}
/// Open tasks, most important and most urgent first (the apps' ranking), due within `n` days or already open.
function openTasks(s: Semester, items: Doc[], n: number) {
  const until = ahead(s, n);
  return Rules.rankedTasks(items, visibleCourses(s), s.now).filter((i: Doc) => !i.date || i.date <= until);
}
const catchUpText = (items: Doc[], now: Date) => {
  const c = Rules.catchUp(items, now);
  return c.fraction == null ? 'nothing has happened yet' : `${c.percent} of what has happened so far is done`;
};

// ---------- The tools ----------
const courseArg = { type: 'string', description: 'A course: its short name (as the apps show it), its HUJI number, or part of its name.' };

export const TOOLS: Tool[] = [
  {
    name: 'get_today',
    title: 'Today',
    description: 'What needs the student\'s attention now: open tasks due in the next 7 days (most important and most urgent first), how many lectures and tutorials they are behind on with the 10 most recent, today\'s classes, and how caught up they are. Start here for "what should I do", "what\'s due" or "how am I doing". get_course has every lecture behind in one course.',
    inputSchema: { type: 'object', properties: {} },
    run(s) {
      const items = visibleItems(s), t = today(s), late = behind(s, items);
      return {
        today: `${Rules.dow(t)} ${t}`,
        week: Rules.currentWeek(Rules.weeks(s.prefs), s.now).n,
        caughtUp: catchUpText(items, s.now),
        dueSoon: openTasks(s, items, 7).map((i: Doc) => describeItem(s, i)),
        behindCount: late.length,
        behindLatest: late.slice(-10).reverse().map(i => describeItem(s, i)),
        classesToday: items.filter(i => Rules.isSession(i) && i.date === t).sort(byDate).map(i => describeItem(s, i)),
      };
    },
  },
  {
    name: 'list_tasks',
    title: 'Tasks',
    description: 'Open tasks (exercises, quizzes, projects, exams), most important and most urgent first, as the apps rank them. Optionally for one course, and how many days ahead to look.',
    inputSchema: {
      type: 'object',
      properties: { course: courseArg, days: { type: 'integer', description: 'How many days ahead to look (default 30). Tasks already open are always included.', minimum: 1, maximum: 120 } },
    },
    run(s, a) {
      const c = a.course ? findCourse(s, a.course) : null;
      const items = visibleItems(s).filter(i => !c || i.c === c.id);
      return { tasks: openTasks(s, items, days(a.days, 30)).map((i: Doc) => describeItem(s, i)) };
    },
  },
  {
    name: 'list_courses',
    title: 'Courses',
    description: 'The student\'s courses: short name, name, HUJI number, Moodle page, how caught up they are, lectures behind, and the next deadline.',
    inputSchema: { type: 'object', properties: {} },
    run(s) {
      const items = visibleItems(s);
      return {
        courses: visibleCourses(s).map(c => {
          const mine = items.filter(i => i.c === c.id), next = openTasks(s, mine, 120)[0];
          return compact({
            short: c.short, name: c.name, number: c.code, moodle: c.moodle, recordings: c.recordings,
            goal: profile(c).goal, caughtUp: catchUpText(mine, s.now), lecturesBehind: behind(s, mine).length,
            nextDeadline: next ? `${label(next)}, ${Rules.state(next, s.now).text.toLowerCase()} (${next.date})` : undefined,
          });
        }),
      };
    },
  },
  {
    name: 'get_course',
    title: 'One course',
    description: 'Everything about one course: its open tasks, the lectures and tutorials behind with their recording links, the next classes, what was done recently, and its announcements from the last 30 days.',
    inputSchema: { type: 'object', properties: { course: courseArg }, required: ['course'] },
    run(s, a) {
      const c = findCourse(s, a.course), mine = visibleItems(s).filter(i => i.c === c.id), t = today(s);
      return {
        course: compact({ short: c.short, name: c.name, number: c.code, moodle: c.moodle, recordings: c.recordings, goal: profile(c).goal, rules: profile(c).rules, grading: c.grading }),
        caughtUp: catchUpText(mine, s.now),
        openTasks: openTasks(s, mine, 120).map((i: Doc) => describeItem(s, i)),
        behind: behind(s, mine).map(i => describeItem(s, i)),
        nextClasses: mine.filter(i => Rules.isSession(i) && i.date >= t).sort(byDate).slice(0, 4).map(i => describeItem(s, i)),
        recentlyDone: mine.filter(i => Rules.isHandled(i) && i.date && i.date <= t && i.date >= Rules.iso(Rules.addDays(s.now, -14))).sort(byDate).reverse().map(i => describeItem(s, i)),
        announcements: recentUpdates(s, 30, c.id).filter(u => u.kind === 'announcement').map(u => describeUpdate(s, u)),
      };
    },
  },
  {
    name: 'whats_new',
    title: 'What\'s new',
    description: 'What changed lately, newest first: Moodle announcements (with their text), new tasks, changed due dates, new recordings and warnings from the syncs. Optionally for one course.',
    inputSchema: {
      type: 'object',
      properties: { course: courseArg, days: { type: 'integer', description: 'How many days back (default 7).', minimum: 1, maximum: 120 } },
    },
    run(s, a) {
      const c = a.course ? findCourse(s, a.course) : null;
      const hidden = new Set(s.courses.filter(x => profile(x).hidden).map(x => x.id));
      return { updates: recentUpdates(s, days(a.days, 7), c?.id).filter(u => !hidden.has(u.course)).slice(0, 60).map(u => describeUpdate(s, u)) };
    },
  },
  {
    name: 'search',
    title: 'Search',
    description: 'Finds tasks, lectures and announcements whose title, topic, note or text contains the words given (any case). Use it to find a specific exercise, exam or announcement.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'The words to look for.' } }, required: ['query'] },
    run(s, a) {
      const words = String(a.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) throw new Error('Give some words to look for.');
      const hits = (...f: unknown[]) => { const text = f.filter(Boolean).join(' ').toLowerCase(); return words.every(w => text.includes(w)); };
      const hidden = new Set(s.courses.filter(x => profile(x).hidden).map(x => x.id));
      return {
        items: visibleItems(s).filter(i => hits(label(i), i.topic, i.note, shortName(s, i.c))).sort(byDate).slice(0, 40).map(i => describeItem(s, i)),
        updates: s.updates.filter(u => !u.undone && !hidden.has(u.course) && hits(u.text, u.detail)).sort(newest).slice(0, 20).map(u => describeUpdate(s, u)),
      };
    },
  },
];

/// Runs a tool: its result as text for Claude, or the reason it couldn't (a course that doesn't exist, say).
export function callTool(s: Semester, name: string, args: Record<string, unknown> = {}) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) return { isError: true, content: [{ type: 'text', text: `No tool "${name}".` }] };
  try {
    return { content: [{ type: 'text', text: JSON.stringify(tool.run(s, args ?? {})) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] };
  }
}
