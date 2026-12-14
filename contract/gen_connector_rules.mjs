// The semester connector (supabase/functions/semester-connector) uses the web app's rules. rules.js is a plain script
// for the page, so this writes it out as a module next to the connector: the same text, plus an export.
//   node contract/gen_connector_rules.mjs           writes rules.gen.js
//   node contract/gen_connector_rules.mjs --check   exits 1 if rules.gen.js is out of date (run_checks.sh runs this)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'supabase/functions/semester-connector/rules.gen.js');
const text = '// Generated from rules.js by contract/gen_connector_rules.mjs. Do not edit: change rules.js and run that script.\n'
  + fs.readFileSync(path.join(ROOT, 'rules.js'), 'utf8') + '\nexport default Rules;\n';

if (process.argv.includes('--check')) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (now !== text) { console.error('rules.gen.js is out of date: run  node contract/gen_connector_rules.mjs'); process.exit(1); }
} else {
  fs.writeFileSync(OUT, text);
  console.log('Wrote ' + path.relative(ROOT, OUT));
}
