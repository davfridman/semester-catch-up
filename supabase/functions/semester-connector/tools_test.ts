// The connector's tools against the shared sample documents (contract/fixtures/docs.json), offline. Changes are
// saved to the web app's in-memory store (Sync.MemoryStore), through the same engine the apps use.
//   deno test --allow-read supabase/functions/semester-connector/
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import Sync from './sync.gen.js';
import { findCourse, visibleItems, type Semester } from './tools.ts';
import { accessOf, callTool, TOOLS, toolsFor } from './catalog.ts';
import { saveChange } from './changes.ts';
import { israelNow } from './semester.ts';

const docs: { col: string; id: string; data: any }[] = JSON.parse(
  await Deno.readTextFile(new URL('../../../contract/fixtures/docs.json', import.meta.url)),
);
const of = (col: string) => docs.filter(d => d.col === col).map(d => ({ ...d.data, id: d.data?.id ?? d.id }));
const prefsDoc = docs.find(d => d.col === 'settings' && d.id === 'prefs')?.data ?? {};
function semester(access = 'change', now = new Date(2026, 10, 4, 12, 0)): Semester {
  return { courses: of('course'), items: of('item'), updates: of('update'), prefs: { ...prefsDoc, claudeAccess: access }, now };
}
/// A store holding the sample documents, as the server would.
const storeOf = () => new Sync.MemoryStore(Object.fromEntries(docs.map(d => [Sync.key(d.col, d.id), d.data])));
/// Calls a tool the way the server does; changes go to `store`.
async function call(name: string, args = {}, { access = 'change', store = storeOf() } = {}) {
  const r = await callTool(semester(access), name, args, c => saveChange(store, c, new Date('2026-11-04T10:00:00Z')));
  return { ...r, store, value: r.isError ? undefined : JSON.parse(r.content[0].text) };
}
/// The What's new entries a test's changes added (not the sample ones).
const sample = new Set(docs.map(d => Sync.key(d.col, d.id)));
const updates = (store: any) => [...store.docs.values()].filter((d: any) => d.key.startsWith('update\u0000') && !sample.has(d.key)).map((d: any) => d.data);

// ---------- Reading ----------
Deno.test('every reading tool answers without arguments it doesn\'t need', async () => {
  for (const t of TOOLS.filter(t => !t.changes && !t.inputSchema.required?.length)) {
    const r = await call(t.name, {}, { access: 'read' });
    assert(!r.isError, `${t.name}: ${r.content[0].text}`);
  }
});

Deno.test('tools are described for Claude and take only what they declare', () => {
  for (const t of TOOLS) {
    assert(t.description.length > 40, t.name);
    for (const req of t.inputSchema.required ?? []) assert(req in t.inputSchema.properties, `${t.name}.${req}`);
  }
  assertEquals(new Set(TOOLS.map(t => t.name)).size, TOOLS.length);
});

Deno.test('a course is found by its short name, number or part of its name', async () => {
  const s = semester(), c = s.courses[0];
  assertEquals(findCourse(s, c.short.toLowerCase()).id, c.id);
  assertEquals(findCourse(s, c.code).id, c.id);
  const r = await call('get_course', { course: 'no such course' });
  assert(r.isError);
  assertMatch(r.content[0].text, /No course/);
});

Deno.test('hidden items and hidden courses never show', async () => {
  const s = semester();
  s.courses[0] = { ...s.courses[0], profile: { ...s.courses[0].profile, hidden: true } };
  assert(visibleItems(s).every(i => i.c !== s.courses[0].id));
  const read = async (name: string) => JSON.parse((await callTool(s, name, {}, async () => {})).content[0].text);
  assert(!(await read('list_courses')).courses.some((c: any) => c.short === s.courses[0].short));
  assert(!(await read('list_tasks')).tasks.some((t: any) => t.course === s.courses[0].short));
});

Deno.test('tasks come in the apps\' order, with what the apps say about them', async () => {
  const tasks = (await call('list_tasks', { days: 120 })).value.tasks;
  assert(tasks.length > 0);
  for (const t of tasks) { assert(t.status, t.id); assert(!['Lecture', 'Tutorial', 'Online unit'].includes(t.type), t.id); }
});

Deno.test('an unknown tool says so', async () => assert((await call('delete_everything')).isError));

// ---------- The student's setting ----------
Deno.test('the setting: missing or unknown is off; off lists nothing and answers nothing', async () => {
  assertEquals(accessOf({}), 'off');
  assertEquals(accessOf({ claudeAccess: 'everything' }), 'off');
  assertEquals(toolsFor('off'), []);
  const r = await call('get_today', {}, { access: 'off' });
  assert(r.isError);
  assertMatch(r.content[0].text, /switched off/);
});

Deno.test('read only: reading works, every changing tool refuses and writes nothing', async () => {
  assert(toolsFor('read').every(t => !t.changes));
  assert(toolsFor('change').some(t => t.changes));
  const store = storeOf(), before = store.writes;
  const r = await call('set_status', { item: 'm-1', status: 'done' }, { access: 'read', store });
  assert(r.isError);
  assertMatch(r.content[0].text, /read only/);
  assertEquals(store.writes, before);
});

// ---------- Changes ----------
Deno.test('set_status marks it like the app, with a What\'s new entry whose Undo puts it back', async () => {
  const r = await call('set_status', { item: 'm-1', status: 'done' });
  assert(!r.isError, r.content[0].text);
  const it = r.store.data(Sync.key('item', 'm-1'));
  assertEquals([it.status, it.doneAt], ['done', '2026-11-04']);
  const [u] = updates(r.store);
  assertEquals([u.kind, u.source, u.item, u.course, u.seen], ['claude', 'claude', 'm-1', 'A', false]);
  assertEquals(u.undo, [{ col: 'item', id: 'm-1', set: { status: 'todo' } }]);
  // Back to to-do clears the day it was done, as the app does.
  const now = semester();
  now.items = now.items.map(i => (i.id === 'm-1' ? r.store.data(Sync.key('item', 'm-1')) : i));
  const back = await callTool(now, 'set_status', { item: 'm-1', status: 'todo' }, c => saveChange(r.store, c));
  assert(!back.isError);
  assertEquals(r.store.data(Sync.key('item', 'm-1')).doneAt, undefined);
});

Deno.test('Undo only ever touches what the apps can put back', async () => {
  const store = storeOf();
  await call('set_status', { item: 'm-1', status: 'skip' }, { store });
  await call('set_importance', { item: 'm-1', importance: 'more' }, { store });
  await call('hide_item', { item: 'x-1-final' }, { store });
  await call('hide_course', { course: 'CRSA' }, { store });
  await call('add_task', { course: 'CRSA', title: 'Read chapter 4', type: 'Reading', date: '2026-11-10' }, { store });
  const all = updates(store);
  assertEquals(all.length, 5);
  for (const u of all) for (const p of u.undo) {
    if (p.col === 'item') assert(Object.keys(p.set).every(k => ['status', 'myImportance', 'hidden'].includes(k)), JSON.stringify(p));
    else { assertEquals(p.col, 'course'); assert(p.profile && !p.set, JSON.stringify(p)); }
  }
});

Deno.test('a change merges with what someone else changed in between (merge-on-save)', async () => {
  const store = storeOf();
  // The student edits the note on the iPhone right after Claude read the task.
  store.onLoad = (s: any) => s.put(Sync.key('item', 'm-1'), { ...s.data(Sync.key('item', 'm-1')), note: 'from the phone' });
  const r = await call('set_importance', { item: 'm-1', importance: 'less' }, { store });
  assert(!r.isError, r.content[0].text);
  const it = store.data(Sync.key('item', 'm-1'));
  assertEquals([it.myImportance, it.note], [-1, 'from the phone']);
});

Deno.test('add_task adds a numbered task, marked as Claude\'s, and Undo hides it', async () => {
  const r = await call('add_task', { course: 'crsa', title: 'Problem set 2', type: 'Exercise', date: '2026-11-12', time: '23:59', weight: 4 });
  assert(!r.isError, r.content[0].text);
  const added = r.value.added, it = r.store.data(Sync.key('item', added.id));
  assertMatch(added.id, /^u-[0-9a-f]{8}$/);
  assertEquals([it.c, it.type, it.n, it.date, it.time, it.weight, it.status, it.source], ['A', 'Exercise', 2, '2026-11-12', '23:59', 4, 'todo', 'claude']);
  assertEquals(updates(r.store)[0].undo, [{ col: 'item', id: added.id, set: { hidden: true } }]);
  for (const bad of [{ date: '12/11' }, { type: 'Lecture' }, { time: '25:00' }, { weight: 140 }, { title: ' ' }]) {
    const x = await call('add_task', { course: 'CRSA', title: 'X', type: 'Quiz', date: '2026-11-12', ...bad });
    assert(x.isError, JSON.stringify(bad));
  }
});

Deno.test('hiding a course sets profile.hidden, the field the apps read; showing it again finds it', async () => {
  const store = storeOf();
  assert(!(await call('hide_course', { course: 'CRSA' }, { store })).isError);
  assertEquals(store.data(Sync.key('course', 'A')).profile.hidden, true);
  assertEquals(store.data(Sync.key('course', 'A')).hidden, undefined);
  const s = semester();
  s.courses[0] = store.data(Sync.key('course', 'A'));
  const again = await callTool(s, 'hide_course', { course: 'CRSA', hidden: false }, c => saveChange(store, c));
  assert(!again.isError, again.content[0].text);
  assertEquals(store.data(Sync.key('course', 'A')).profile.hidden, undefined);
});

Deno.test('a change to something that isn\'t there, or is already so, says why and writes nothing', async () => {
  const store = storeOf(), before = store.writes;
  for (const [name, args] of [['set_status', { item: 'nope', status: 'done' }], ['set_status', { item: 'L-1', status: 'done' }], ['hide_course', { course: 'zzz' }]] as const) {
    const r = await call(name, args, { store });
    assert(r.isError, name);
  }
  assertEquals(store.writes, before);
});

Deno.test('Israel time: the wall clock in Jerusalem, whatever the server\'s zone', () => {
  const d = israelNow(new Date('2026-12-14T22:30:00Z'));   // 00:30 on 15 Dec in Israel (winter, UTC+2)
  assertEquals([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()], [2026, 12, 15, 0, 30]);
});
