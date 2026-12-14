// Connecting Claude: the screen Supabase's sign-in for apps opens (?authorization_id=…) when Claude asks to read
// your semester through the semester connector. You sign in as usual, see what is asking, and allow it or not.
// The calls are in data.js (connectRequest, connectAnswer); the router shows this instead of the app while CONNECT_ID is set.
'use strict';

// ---------- Model ----------
const Connect = { asked: null, error: '', busy: false };
async function loadConnect() {
  if (Connect.asked || Connect.busy) return;
  Connect.busy = true;
  try {
    const asked = await connectRequest();
    // Already allowed before: Supabase only says where to go back to.
    if (asked.redirect_url && !asked.client) return location.assign(asked.redirect_url);
    Connect.asked = asked;
  } catch (e) { Connect.error = e.message; }
  Connect.busy = false; render();
}
async function answerConnect(allow) {
  Connect.busy = true; render();
  try { const r = await connectAnswer(allow); if (r.redirect_url) return location.assign(r.redirect_url); Connect.error = 'Supabase didn’t say where to go back to.'; }
  catch (e) { Connect.error = e.message; }
  Connect.busy = false; render();
}

// ---------- View ----------
function connectScreen() {
  $('#tabs').classList.add('hidden');
  const a = Connect.asked, who = a?.client?.name || a?.client?.client_name || 'Claude';
  let body;
  if (Connect.error) body = `<div class="err">${esc(Connect.error)}</div><p style="color:var(--label2)">Go back to Claude and connect again.</p>`;
  else if (!a) { loadConnect(); body = '<p style="color:var(--label2)">Checking what is asking…</p>'; }
  else body = `<p style="margin:0 0 6px"><b>${esc(who)}</b> wants to read your semester${S.user?.email ? ` as <b>${esc(S.user.email)}</b>` : ''}:</p>
    <ul style="color:var(--label2);margin:0 0 18px;padding-left:20px;line-height:1.5;display:inline-block;text-align:left"><li>your courses, tasks, lectures and recording links</li><li>Moodle announcements and what’s new</li><li>how caught up you are</li></ul>
    <p style="color:var(--label2);margin:0 0 20px">It can only read. It can’t change, add or remove anything. You can disconnect it in Claude at any time.</p>
    <button class="pill primary wide" style="width:100%" data-connect="allow" ${Connect.busy ? 'disabled' : ''}>Allow</button>
    <button class="pill wide" style="width:100%;margin-top:10px" data-connect="deny" ${Connect.busy ? 'disabled' : ''}>Don’t allow</button>`;
  $('#app').innerHTML = `<div class="auth"><img src="icons/icon-192.png" alt="" width="72" height="72" style="border-radius:16px"><h1 style="margin:12px 0 14px">Connect Claude</h1>${body}</div>`;
}
