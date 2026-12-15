// The semester connector (supabase/functions/semester-connector) runs the web app's own rules and saving code.
// rules.js and sync.js are plain scripts for the page, so this writes each out as a module next to the connector:
// the same text, plus an export. Never edit the copies.
//   node contract/gen_connector_modules.mjs           writes rules.gen.js and sync.gen.js
//   node contract/gen_connector_modules.mjs --check   exits 1 if either is out of date (run_checks.sh runs this)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'supabase/functions/semester-connector');
const MODULES = [['rules.js', 'Rules'], ['sync.js', 'Sync']];
const check = process.argv.includes('--check');
let stale = false;
for (const [file, name] of MODULES) {
  const out = path.join(DIR, file.replace('.js', '.gen.js'));
  const text = `// Generated from ${file} by contract/gen_connector_modules.mjs. Do not edit: change ${file} and run that script.\n`
    + fs.readFileSync(path.join(ROOT, file), 'utf8') + `\nexport default ${name};\n`;
  if (!check) { fs.writeFileSync(out, text); console.log('Wrote ' + path.relative(ROOT, out)); continue; }
  if ((fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '') !== text) { console.error(`${path.basename(out)} is out of date: run  node contract/gen_connector_modules.mjs`); stale = true; }
}
if (stale) process.exit(1);
