// The semester connector: a read-only MCP server that lets Claude (the Claude apps, Claude Duet, Claude Code) read a
// student's semester: courses, tasks, lectures, recordings and Moodle announcements, everything the syncs already
// brought in. It never writes.
//
// Signing in is Supabase Auth's own OAuth 2.1 server: Claude registers itself, the student signs in on the web app
// and taps Allow (features/connect.js), and Claude gets a token for that student only. This server checks the token
// with Supabase Auth and reads with it, so row level security keeps every student to their own rows. It holds no
// service key. Setup and deploying: README.md next to this file.
//
// MCP over Streamable HTTP, stateless: every POST is one JSON-RPC message (or a batch) answered with JSON.
import { callTool, TOOLS } from './tools.ts';
import { readSemester, whoIs, type Env } from './semester.ts';

const env: Env = { url: Deno.env.get('SUPABASE_URL')!, anonKey: Deno.env.get('SUPABASE_ANON_KEY')! };
/// This server's own address, which the student pastes into Claude. CONNECTOR_URL overrides it when testing locally.
const BASE = (Deno.env.get('CONNECTOR_URL') ?? `${env.url}/functions/v1/semester-connector`).replace(/\/$/, '');
const RESOURCE_METADATA = `${BASE}/.well-known/oauth-protected-resource`;
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const INSTRUCTIONS = 'The student\'s semester at the Hebrew University, as their Semester Catch-Up app has it: courses, ' +
  'tasks with due dates and weights, lectures and tutorials with recording links, and Moodle announcements, kept up to date ' +
  'every hour. Read-only. Times are Israel time. Start with get_today for "what should I do now".';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/// Asks Claude to sign in: the header tells it where to learn how (RFC 9728).
const signInNeeded = (why: string) =>
  json({ error: 'invalid_token', error_description: why }, 401, { 'WWW-Authenticate': `Bearer resource_metadata="${RESOURCE_METADATA}"` });

/// Where to sign in for this server: Supabase Auth, which serves its own metadata (RFC 8414).
const protectedResource = () => json({
  resource: BASE,
  authorization_servers: [`${env.url}/auth/v1`],
  bearer_methods_supported: ['header'],
  resource_name: 'Semester Catch-Up',
});

type Message = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: any };
const reply = (id: Message['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const failure = (id: Message['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/// One JSON-RPC message: its answer, or null for a notification (which gets none).
async function handle(m: Message, token: string): Promise<unknown | null> {
  if (m?.jsonrpc !== '2.0' || typeof m.method !== 'string') return failure(m?.id, -32600, 'Not a JSON-RPC 2.0 request.');
  if (m.id === undefined) return null;
  switch (m.method) {
    case 'initialize': {
      const asked = m.params?.protocolVersion;
      return reply(m.id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'semester-catch-up', title: 'Semester Catch-Up', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return reply(m.id, {});
    case 'tools/list':
      return reply(m.id, {
        tools: TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } })),
      });
    case 'tools/call': {
      const semester = await readSemester(env, token);
      return reply(m.id, callTool(semester, String(m.params?.name ?? ''), m.params?.arguments ?? {}));
    }
    default: return failure(m.id, -32601, `No method "${m.method}".`);
  }
}

export async function serve(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (path.endsWith('/.well-known/oauth-protected-resource')) return protectedResource();
  if (req.method !== 'POST') return json({ error: 'Send MCP requests as POST.' }, 405, { Allow: 'POST' });

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return signInNeeded('Sign in to read your semester.');
  if (!(await whoIs(env, token))) return signInNeeded('The sign-in has run out or is not valid.');

  let body: Message | Message[];
  try { body = await req.json(); } catch { return json(failure(null, -32700, 'The request is not JSON.'), 400); }
  try {
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map(m => handle(m, token)))).filter(x => x !== null);
      return out.length ? json(out) : new Response(null, { status: 202 });
    }
    const out = await handle(body, token);
    return out === null ? new Response(null, { status: 202 }) : json(out);
  } catch (e) {
    console.error(e);
    return json(failure((body as Message)?.id, -32603, 'Couldn\'t read the semester just now. Try again in a moment.'), 500);
  }
}

if (import.meta.main) Deno.serve(serve);
