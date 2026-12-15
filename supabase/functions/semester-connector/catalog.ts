// Every tool, and what the student's setting lets Claude use (Settings → Claude, prefs.claudeAccess):
// off: nothing; read: the reading tools; change: those and the changing tools. Checked on every request, so
// switching it off in the app cuts Claude off at once, whatever it was allowed when it connected.
import { READ_TOOLS, type Semester, type Tool } from './tools.ts';
import { CHANGE_TOOLS, type Change } from './changes.ts';

export type Access = 'off' | 'read' | 'change';
export const TOOLS: Tool[] = [...READ_TOOLS, ...CHANGE_TOOLS];

/// The student's setting; anything else (missing, unknown) is off.
export const accessOf = (prefs: Record<string, unknown>): Access =>
  prefs?.claudeAccess === 'read' || prefs?.claudeAccess === 'change' ? prefs.claudeAccess : 'off';
export const toolsFor = (access: Access) => access === 'off' ? [] : TOOLS.filter(t => !t.changes || access === 'change');

const text = (t: string, isError = false) => ({ ...(isError ? { isError: true } : {}), content: [{ type: 'text', text: t }] });
export const OFF = 'Claude is switched off for this account. The student can turn it on in the Semester Catch-Up app: Settings → Claude.';

/// Runs a tool for Claude: its answer as JSON text, or why it couldn't. A changing tool's change is written by `save`.
export async function callTool(s: Semester, name: string, args: Record<string, unknown>, save: (c: Change) => Promise<void>) {
  const access = accessOf(s.prefs), tool = TOOLS.find(t => t.name === name);
  if (access === 'off') return text(OFF, true);
  if (!tool) return text(`No tool "${name}".`, true);
  if (tool.changes && access !== 'change')
    return text('The student allowed Claude to read only. They can allow changes in the app: Settings → Claude.', true);
  try {
    const out = tool.run(s, args ?? {});
    if (!tool.changes) return text(JSON.stringify(out));
    await save(out as Change);
    return text(JSON.stringify((out as Change).result));
  } catch (e) {
    return text(e instanceof Error ? e.message : String(e), true);
  }
}
