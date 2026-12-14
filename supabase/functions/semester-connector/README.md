# The semester connector

A read-only connector (an MCP server) that lets Claude read a student's semester: the Claude apps, Claude Duet, and
Claude Code. It answers from what the hourly sync already brought in from Moodle, the Moodle calendar and the
Shnaton, so it needs no Moodle sign-in of its own.

| Tool | What it answers |
| --- | --- |
| `get_today` | Tasks due in the next 7 days (most important first), lectures behind, today's classes, how caught up you are |
| `list_tasks` | Open tasks in the apps' order, optionally for one course and how many days ahead |
| `list_courses` | Courses with their Moodle pages, how caught up, lectures behind, the next deadline |
| `get_course` | One course: open tasks, lectures behind with recording links, next classes, its announcements |
| `whats_new` | Announcements (with their text), new tasks, changed dates and new recordings, newest first |
| `search` | Tasks, lectures and announcements containing some words |

## How it keeps data safe

- **Signing in.** Supabase Auth's own OAuth 2.1 server. Claude registers itself and opens the sign-in. The student
  signs in to the web app with their usual account and taps Allow (`features/connect.js`). Claude then gets a token
  for that student only. Claude never sees the password.
- **Reading.** Every read uses that token, so row level security returns the student's own rows and nobody else's.
  The connector has no service key. It only sends GET requests, and it has no tool that changes anything.
- **Hidden things stay hidden.** Courses and items the student hid in the apps never show.
- **Disconnecting.** Remove the connector in Claude's settings.

## Files

- `index.ts`: the server. It handles the OAuth discovery document, checks the token, and answers MCP over Streamable
  HTTP (stateless JSON).
- `semester.ts`: reading the student's documents with their token, and Israel time.
- `tools.ts`: the tools. These are pure functions over one snapshot. The rules come from the web app's `rules.js`.
- `rules.gen.js`: generated from `rules.js` by `node contract/gen_connector_rules.mjs`. Never edit it.
  `contract/run_checks.sh` fails when it is out of date.
- `tools_test.ts`: offline tests on `contract/fixtures/docs.json`. Run them with
  `deno test --allow-read supabase/functions/semester-connector/`.

## Setting it up (once)

1. **Turn on the OAuth server** in the Supabase dashboard:
   - Go to Authentication → OAuth Server and turn it on.
   - Turn on dynamic client registration, because Claude registers itself.
   - Set the authorization path to the web app, so the sign-in opens
     `https://davfridman.github.io/semester-catch-up/?authorization_id=…`.
   - To check that it is on, this should return JSON rather than "OAuth server is disabled":
     `https://<project>.supabase.co/.well-known/oauth-authorization-server/auth/v1`.
2. **Deploy the function:**
   - Run `supabase login` once.
   - Then run `supabase functions deploy semester-connector --project-ref <project> --no-verify-jwt`.
   - `--no-verify-jwt` is needed because the discovery document has to be readable without signing in. The server
     checks every MCP request's token itself.
3. **Release the web app** with `features/connect.js`, through dev → main. GitHub Pages serves main.
4. **In Claude:**
   - Go to Settings → Connectors → Add custom connector.
   - Enter the URL `https://<project>.supabase.co/functions/v1/semester-connector`.
   - Claude opens the sign-in. Sign in, then tap Allow.

## Testing locally

Set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `CONNECTOR_URL=http://localhost:8000/semester-connector`, then run
`deno run --allow-net --allow-env supabase/functions/semester-connector/index.ts`. The server needs a real user token
as `Authorization: Bearer …`.
