// Connecting Claude: the screen Supabase's sign-in for apps opens (?authorization_id=…) when Claude asks to use your
// semester through the semester connector. You sign in as usual, see what is asking, choose what it may do (the same
// setting as Settings → Claude, prefs.claudeAccess), and allow it or not. Only Claude can be allowed: the screen
// refuses any request whose sign-in would be sent anywhere but Claude (claude.ai, claude.com) or an app on this
// computer (Claude Code). The calls are in data.js (connectRequest, connectAnswer); the router shows this instead of
// the app while CONNECT_ID is set.
'use strict';

// ---------- Model ----------
const Connect = { asked: null, level: null, error: '', busy: false };
/// Who would get the sign-in: 'claude', 'local' (an app on this computer), or null for anything else.
function connectTarget(uri) {
  let u; try { u = new URL(uri); } catch { return null; }
  if (u.protocol === 'https:' && ['claude.ai', 'claude.com', 'www.claude.ai', 'www.claude.com'].includes(u.hostname)) return 'claude';
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return 'local';
  return null;
}
async function loadConnect() {
  if (Connect.asked || Connect.busy) return;
  Connect.busy = true;
  try {
    const asked = await connectRequest();
    // Already allowed before: Supabase only says where to go back to (it checks the address it registered).
    if (asked.redirect_url && !asked.client) return location.assign(asked.redirect_url);
    Connect.asked = asked;
  } catch (e) { Connect.error = e.message; }
  Connect.busy = false; render();
}
const chooseConnectLevel = level => { Connect.level = level; render(); };
async function answerConnect(allow) {
  Connect.busy = true; render();
  try {
    if (allow) {
      // Save what Claude may do first, so it holds from Claude's very first request.
      const level = Connect.level || (S.prefs.claudeAccess === 'change' ? 'change' : 'read');
      if (S.prefs.claudeAccess !== level) { edit('settings', 'prefs', p => { p.claudeAccess = level; return p; }); const saved = (await push()) && (!pending() || (await push())); if (!saved) throw new Error('Couldn’t save your choice. Check your connection and try again.'); }
    }
    const r = await connectAnswer(allow);
    if (r.redirect_url) return location.assign(r.redirect_url);
    Connect.error = 'Supabase didn’t say where to go back to.';
  } catch (e) { Connect.error = e.message; }
  Connect.busy = false; render();
}

// ---------- View ----------
function connectScreen() {
  $('#tabs').classList.add('hidden');
  const a = Connect.asked, target = a && connectTarget(a.redirect_uri), dis = Connect.busy ? 'disabled' : '';
  const no = `<button class="pill wide" style="width:100%;margin-top:10px" data-connect="deny" ${dis}>Don’t allow</button>`;
  let body;
  if (Connect.error) body = `<div class="err">${esc(Connect.error)}</div><p style="color:var(--label2)">Go back to Claude and connect again.</p>`;
  else if (!a || !S.loaded) { loadConnect(); body = '<p style="color:var(--label2)">Checking what is asking…</p>'; }
  else if (!target) {
    let host = ''; try { host = new URL(a.redirect_uri).host; } catch { /* no address at all */ }
    body = `<p style="margin:0 0 12px"><b>This isn’t Claude.</b> It calls itself “${esc(a.client?.name || 'an app')}”, but your sign-in would go to <b>${esc(host || 'an unknown address')}</b>.</p>
      <p style="color:var(--label2);margin:0 0 20px">Only Claude can connect to your semester. If you didn’t start this from Claude, someone may be trying to trick you.</p>${no}`;
  } else {
    const level = Connect.level || (S.prefs.claudeAccess === 'change' ? 'change' : 'read');
    const opt = (v, title, sub) => `<button class="row" style="text-align:left;width:100%" data-connect-level="${v}"><span class="grow"><b>${title}</b><br><span style="color:var(--label2);font-size:14px">${sub}</span></span>${level === v ? '<span style="color:var(--accent)">✓</span>' : ''}</button>`;
    body = `<p style="margin:0 0 14px"><b>${target === 'claude' ? 'Claude' : 'An app on this computer (Claude Code)'}</b> wants to use your semester${S.user?.email ? ` as <b>${esc(S.user.email)}</b>` : ''}.</p>
      <div class="group" style="text-align:left;margin-bottom:12px">
        ${opt('read', 'Read only', 'Courses, tasks, lectures, recording links, Moodle announcements, how caught up you are.')}
        ${opt('change', 'Read and change', 'Also mark things done, set importance, hide things and add tasks when you ask. Each change shows in Updates with Undo. Nothing can be deleted.')}
      </div>
      <p style="color:var(--label2);margin:0 0 20px;font-size:14px">You can change this, or switch Claude off, any time in Settings → Claude.</p>
      <button class="pill primary wide" style="width:100%" data-connect="allow" ${dis}>Allow</button>${no}`;
  }
  $('#app').innerHTML = `<div class="auth"><img src="icons/icon-192.png" alt="" width="72" height="72" style="border-radius:16px"><h1 style="margin:12px 0 14px">Connect Claude</h1>${body}</div>`;
}
