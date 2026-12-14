// The connector's tools against the shared sample documents (contract/fixtures/docs.json), offline.
//   deno test supabase/functions/semester-connector/
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { callTool, findCourse, TOOLS, visibleItems, type Semester } from './tools.ts';
import { israelNow } from './semester.ts';

const docs: { col: string; id: string; data: any }[] = JSON.parse(
  await Deno.readTextFile(new URL('../../../contract/fixtures/docs.json', import.meta.url)),
);
const of = (col: string) => docs.filter(d => d.col === col).map(d => ({ ...d.data, id: d.data?.id ?? d.id }));
function semester(now = new Date(2026, 10, 4, 12, 0)): Semester {
  return { courses: of('course'), items: of('item'), updates: of('update'), prefs: docs.find(d => d.col === 'settings' && d.id === 'prefs')?.data ?? {}, now };
}
const call = (name: string, args = {}) => {
  const r = callTool(semester(), name, args);
  return { ...r, value: r.isError ? undefined : JSON.parse(r.content[0].text) };
};

Deno.test('every tool answers without arguments it doesn\'t need, as JSON', () => {
  for (const t of TOOLS) {
    if (t.inputSchema.required?.length) continue;
    const r = call(t.name);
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

Deno.test('a course is found by its short name, number or part of its name', () => {
  const s = semester(), c = s.courses[0];
  assertEquals(findCourse(s, c.short.toLowerCase()).id, c.id);
  assertEquals(findCourse(s, c.code).id, c.id);
  const r = call('get_course', { course: 'no such course' });
  assert(r.isError);
  assertMatch(r.content[0].text, /No course/);
});

Deno.test('hidden items and hidden courses never show', () => {
  const s = semester();
  s.courses[0] = { ...s.courses[0], profile: { ...s.courses[0].profile, hidden: true } };
  assert(visibleItems(s).every(i => i.c !== s.courses[0].id));
  const listed = JSON.parse(callTool(s, 'list_courses').content[0].text).courses.map((c: any) => c.short);
  assert(!listed.includes(s.courses[0].short));
  assert(!JSON.parse(callTool(s, 'list_tasks').content[0].text).tasks.some((t: any) => t.course === s.courses[0].short));
});

Deno.test('tasks come in the apps\' order, with what the apps say about them', () => {
  const tasks = call('list_tasks', { days: 120 }).value.tasks;
  assert(tasks.length > 0);
  for (const t of tasks) { assert(t.status, t.id); assert(!['Lecture', 'Tutorial', 'Online unit'].includes(t.type), t.id); }
});

Deno.test('an unknown tool says so', () => {
  const r = callTool(semester(), 'delete_everything', {});
  assert(r.isError);
});

Deno.test('Israel time: the wall clock in Jerusalem, whatever the server\'s zone', () => {
  const d = israelNow(new Date('2026-12-14T22:30:00Z'));   // 00:30 on 15 Dec in Israel (winter, UTC+2)
  assertEquals([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()], [2026, 12, 15, 0, 30]);
});
