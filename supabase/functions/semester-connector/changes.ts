// The connector's changing tools: the changes a student makes in the apps, made by Claude when the student asks,
// and only when they allowed changes in Settings (prefs.claudeAccess "change"). Each one is exactly what the apps'
// Undo on a Claude change can put back (an item's status, importance and hidden, a course's profile), so every
// change shows in What's new as "Claude changed…" with Undo. Nothing is deleted: removing means hiding.
//
// A tool only works out the change (pure, from the snapshot); saveChange writes it with the web app's own
// merge-on-save engine (sync.js, copied in as sync.gen.js), so Claude never overwrites what the student, the apps or
// the syncs changed in the meantime.
import Rules from './rules.gen.js';
import Sync from './sync.gen.js';
import { describeItem, findCourse, label, shortName, type Doc, type Semester, type Tool } from './tools.ts';

/// One document to change: `apply` edits a copy of the stored version (or makes it, when `create`).
export interface Edit { col: 'item' | 'course'; id: string; create?: boolean; apply(doc: Doc): Doc }
/// A change a tool worked out: the edits, what What's new says about it, how Undo puts it back, and the answer for Claude.
export interface Change { edits: Edit[]; text: string; course?: string; item?: string; undo: Doc[]; result: unknown }

const findItem = (s: Semester, id: unknown) => {
  const it = s.items.find(i => i.id === String(id ?? ''));
  if (!it) throw new Error(`No task or lecture "${id}". Find its id with get_today, list_tasks, get_course or search.`);
  return it;
};
/// The value Undo puts back: the old one, or null to remove a field that wasn't there.
const old = (v: unknown) => (v === undefined ? null : v);
const asked = ', as you asked in Claude.';

// What the apps call each status (setStatus in features/item.js).
function statusWords(it: Doc, value: string) {
  const s = Rules.isSession(it);
  return ({ done: s ? 'watched' : 'done', attended: 'attended', progress: 'in progress', reviewed: s ? 'skimmed' : 'went over it',
    skip: s ? 'won’t watch' : 'won’t do', todo: s ? 'back to to watch' : 'back to to do' } as Record<string, string>)[value];
}
const STATUSES = ['done', 'todo', 'progress', 'skip', 'reviewed', 'attended'];
const TASK_TYPES = ['Exercise', 'Quiz', 'Lab', 'Exam', 'Project', 'Reading'];
const itemArg = { type: 'string', description: 'The task or lecture\'s id, as the reading tools give it.' };

export const CHANGE_TOOLS: Tool[] = [
  {
    name: 'set_status',
    title: 'Mark a task or lecture',
    changes: true,
    description: 'Marks a task or lecture: done (watched, for a lecture), attended, in progress, went over it (skimmed), won\'t do (won\'t watch), or back to to-do. The student sees it in What\'s new with Undo.',
    inputSchema: {
      type: 'object',
      properties: { item: itemArg, status: { type: 'string', enum: STATUSES, description: 'done, attended (a class they went to), progress, reviewed (went over it), skip (won\'t do), todo.' } },
      required: ['item', 'status'],
    },
    run(s, a): Change {
      const it = findItem(s, a.item), value = String(a.status);
      if (!STATUSES.includes(value)) throw new Error(`The status is one of ${STATUSES.join(', ')}.`);
      if (Rules.status(it) === value) throw new Error(`"${label(it)}" is already ${statusWords(it, value)}.`);
      const today = Rules.iso(s.now);
      return {
        edits: [{ col: 'item', id: it.id, apply: d => { d.status = value; if (value === 'done' || value === 'attended') d.doneAt = today; else delete d.doneAt; return d; } }],
        text: `Marked ${shortName(s, it.c)} ${label(it)} ${statusWords(it, value)}${asked}`,
        course: it.c, item: it.id,
        undo: [{ col: 'item', id: it.id, set: { status: old(it.status) } }],
        result: { done: `${label(it)} is now ${statusWords(it, value)}.` },
      };
    },
  },
  {
    name: 'set_importance',
    title: 'Make a task more or less important',
    changes: true,
    description: 'Nudges how important a task is, the same as More / Less in the apps: it moves the task up or down the ranking.',
    inputSchema: {
      type: 'object',
      properties: { item: itemArg, importance: { type: 'string', enum: ['less', 'normal', 'more'] } },
      required: ['item', 'importance'],
    },
    run(s, a): Change {
      const it = findItem(s, a.item), value = ({ less: -1, normal: null, more: 1 } as Record<string, number | null>)[String(a.importance)];
      if (value === undefined) throw new Error('The importance is less, normal or more.');
      return {
        edits: [{ col: 'item', id: it.id, apply: d => { if (value == null) delete d.myImportance; else d.myImportance = value; return d; } }],
        text: `Made ${shortName(s, it.c)} ${label(it)} ${a.importance === 'normal' ? 'normally' : a.importance} important${asked}`,
        course: it.c, item: it.id,
        undo: [{ col: 'item', id: it.id, set: { myImportance: old(it.myImportance) } }],
        result: { done: `${label(it)} is now ${a.importance} important.` },
      };
    },
  },
  {
    name: 'hide_item',
    title: 'Hide or show a task or lecture',
    changes: true,
    description: 'Hides a task or lecture from the apps (hidden: true), or shows it again (hidden: false). Nothing is deleted.',
    inputSchema: { type: 'object', properties: { item: itemArg, hidden: { type: 'boolean', description: 'true to hide, false to show again. Default true.' } }, required: ['item'] },
    run(s, a): Change {
      const it = findItem(s, a.item), hide = a.hidden !== false;
      if (!!it.hidden === hide) throw new Error(`"${label(it)}" is already ${hide ? 'hidden' : 'shown'}.`);
      return {
        edits: [{ col: 'item', id: it.id, apply: d => { if (hide) d.hidden = true; else delete d.hidden; return d; } }],
        text: `${hide ? 'Hid' : 'Showed again'} ${shortName(s, it.c)} ${label(it)}${asked}`,
        course: it.c, item: it.id,
        undo: [{ col: 'item', id: it.id, set: { hidden: old(it.hidden) } }],
        result: { done: `${label(it)} is ${hide ? 'hidden' : 'shown again'}.` },
      };
    },
  },
  {
    name: 'hide_course',
    title: 'Hide or show a course',
    changes: true,
    description: 'Hides a whole course from the apps, with its tasks and lectures (hidden: true), or shows it again (hidden: false). Nothing is deleted.',
    inputSchema: {
      type: 'object',
      properties: { course: { type: 'string', description: 'The course: short name, HUJI number or part of its name.' }, hidden: { type: 'boolean', description: 'true to hide, false to show again. Default true.' } },
      required: ['course'],
    },
    run(s, a): Change {
      const c = findCourse(s, a.course, { includeHidden: true }), hide = a.hidden !== false, was = c.profile?.hidden;
      if (!!was === hide) throw new Error(`${c.short} is already ${hide ? 'hidden' : 'shown'}.`);
      return {
        edits: [{ col: 'course', id: c.id, apply: d => { d.profile = { ...(d.profile || {}) }; if (hide) d.profile.hidden = true; else delete d.profile.hidden; return d; } }],
        text: `${hide ? 'Hid' : 'Showed again'} the course ${c.short} (${c.name})${asked}`,
        course: c.id,
        undo: [{ col: 'course', id: c.id, profile: { hidden: old(was) } }],
        result: { done: `${c.short} is ${hide ? 'hidden' : 'shown again'}.` },
      };
    },
  },
  {
    name: 'add_task',
    title: 'Add a task',
    changes: true,
    description: 'Adds a task to a course: an exercise, quiz, lab, exam, project or reading, with its due date. Undo hides it again.',
    inputSchema: {
      type: 'object',
      properties: {
        course: { type: 'string', description: 'The course: short name, HUJI number or part of its name.' },
        title: { type: 'string' },
        type: { type: 'string', enum: TASK_TYPES },
        date: { type: 'string', description: 'Due date, YYYY-MM-DD.' },
        time: { type: 'string', description: 'Due time, HH:MM (24-hour), if there is one.' },
        weight: { type: 'number', description: 'Share of the final grade in percent, if known.' },
        note: { type: 'string' },
      },
      required: ['course', 'title', 'type', 'date'],
    },
    run(s, a): Change {
      const c = findCourse(s, a.course), title = String(a.title ?? '').trim(), type = String(a.type), date = String(a.date ?? '');
      if (!title) throw new Error('Give the task a title.');
      if (!TASK_TYPES.includes(type)) throw new Error(`The type is one of ${TASK_TYPES.join(', ')}.`);
      if (!Rules.parse(date)) throw new Error('The date is YYYY-MM-DD.');
      if (a.time != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(a.time))) throw new Error('The time is HH:MM.');
      const weight = a.weight == null ? null : Number(a.weight);
      if (weight != null && !(weight >= 0 && weight <= 100)) throw new Error('The weight is a percentage, 0 to 100.');
      const id = 'u-' + crypto.randomUUID().slice(0, 8);
      const n = Math.max(0, ...s.items.filter(i => i.c === c.id && i.type === type).map(i => Number(i.n) || 0)) + 1;
      const task: Doc = { id, c: c.id, type, n, title, date, time: a.time ? String(a.time) : '', weight, note: a.note ? String(a.note) : '', status: 'todo', source: 'claude' };
      return {
        edits: [{ col: 'item', id, create: true, apply: () => ({ ...task }) }],
        text: `Added ${c.short} ${title}, due ${Rules.dm(date)}${asked}`,
        course: c.id, item: id,
        undo: [{ col: 'item', id, set: { hidden: true } }],
        result: { added: describeItem(s, task) },
      };
    },
  },
];

/// Writes a change: the edits on top of what's stored now (merge-on-save, retried if someone writes in between),
/// then the What's new entry with its Undo. `store` is a Sync store: SupabaseStore with the student's sign-in, or
/// MemoryStore in the tests.
export async function saveChange(store: any, change: Change, now = new Date()) {
  const keys = change.edits.map(e => Sync.key(e.col, e.id));
  const stored: Map<string, { key: string; data: Doc; stamp: string }> = await store.load(keys);
  const engine = new Sync.SyncEngine(store);
  engine.adopt([...stored.values()]);
  const local = new Map<string, Doc>();
  for (const e of change.edits) {
    const k = Sync.key(e.col, e.id), cur = stored.get(k);
    if (e.create && cur) throw new Error('That already exists; try again.');
    if (!e.create && !cur) throw new Error('It isn’t there any more.');
    local.set(k, e.apply(Sync.clone(cur?.data ?? {})));
  }
  const id = `c-${now.toISOString().replace(/\D/g, '').slice(0, 14)}-${crypto.randomUUID().slice(0, 4)}`;
  local.set(Sync.key('update', id), {
    id, kind: 'claude', text: change.text, course: change.course ?? '', item: change.item ?? '',
    at: now.toISOString(), seen: false, source: 'claude', undo: change.undo,
  });
  await engine.push(local);
}
