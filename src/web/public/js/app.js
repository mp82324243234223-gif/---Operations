const state = {
  user: null,
  isManagement: false,
  currentPage: 'overview',
  channels: [],
  roles: [],
  refreshTimer: null,
};

const PAGE_TITLES = {
  overview: 'Overview',
  'bot-status': 'Bot Status',
  erlc: 'Live ER:LC Server',
  sessions: 'Session Management',
  commands: 'Command Configuration',
  moderation: 'Moderation Records',
  infractions: 'Staff Infractions',
  staff: 'Staff Management',
  tickets: 'Support Tickets',
  applications: 'Applications',
  loas: 'LOA Management',
  community: 'Feedback & Suggestions',
  audit: 'Audit Logs',
  config: 'Server Configuration',
};

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

function fmtUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${d}d ${h}h ${m}m ${s}s`;
}

function toast(msg, type = 'success') {
  const box = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function openModal(title, html) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = html;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}

function channelOptions(selectedId) {
  const opts = ['<option value="">-- Not Set --</option>'];
  for (const c of state.channels) {
    const prefix = c.type === 4 ? '[Category] ' : '#';
    opts.push(`<option value="${esc(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${prefix}${esc(c.name)}</option>`);
  }
  return opts.join('');
}

function roleOptions(selectedId) {
  const opts = ['<option value="">-- Not Set --</option>'];
  for (const r of state.roles) {
    opts.push(`<option value="${esc(r.id)}" ${r.id === selectedId ? 'selected' : ''}>@${esc(r.name)}</option>`);
  }
  return opts.join('');
}

async function refreshTopbarStatus() {
  try {
    const [bot, ov] = await Promise.all([api('/api/bot-status'), api('/api/overview')]);
    state.channels = bot.channels || [];
    state.roles = bot.roles || [];

    const botPill = document.getElementById('top-bot-pill');
    botPill.textContent = bot.online ? `Bot: Online (${bot.wsPing}ms)` : 'Bot: Offline';
    botPill.className = `pill ${bot.online ? 'pill-success' : 'pill-danger'}`;

    const erlcPill = document.getElementById('top-erlc-pill');
    if (ov.erlc?.online) {
      erlcPill.textContent = `ER:LC: ${ov.erlc.currentPlayers}/${ov.erlc.maxPlayers} Players`;
      erlcPill.className = 'pill pill-info';
    } else {
      erlcPill.textContent = ov.erlc?.configured ? 'ER:LC: Offline/Idle' : 'ER:LC: Key Not Set';
      erlcPill.className = 'pill pill-warning';
    }
  } catch (_) {}
}

// ===========================================
// PAGE RENDERERS (ALL 14 SECTIONS)
// ===========================================

async function renderOverview(el) {
  const d = await api('/api/overview');
  el.innerHTML = `
    <div class="grid grid-4">
      <div class="card"><div class="stat-label">Bot Status</div><div class="stat-value">${d.botOnline ? 'Online' : 'Offline'}</div><div class="stat-sub">${esc(d.botTag)}</div></div>
      <div class="card"><div class="stat-label">Live ER:LC Players</div><div class="stat-value">${d.erlc.online ? `${d.erlc.currentPlayers}/${d.erlc.maxPlayers}` : 'Offline'}</div><div class="stat-sub">${esc(d.erlc.error || d.erlc.serverName || 'Toronto Roleplay')}</div></div>
      <div class="card"><div class="stat-label">Open Tickets</div><div class="stat-value">${d.stats.openTickets}</div><div class="stat-sub">Pending Apps: ${d.stats.pendingApplications} • LOAs: ${d.stats.pendingLoas}</div></div>
      <div class="card"><div class="stat-label">Active Cases / Inf.</div><div class="stat-value">${d.stats.activeModCases} / ${d.stats.activeInfractions}</div><div class="stat-sub">Moderation / Staff Infractions</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card">
        <h3>Active Session</h3>
        ${
          d.activeSession
            ? `<p>Session <strong>#${d.activeSession.id}</strong> is <span class="pill pill-success">${esc(d.activeSession.status)}</span></p>
               <p class="stat-sub">Host: ${esc(d.activeSession.host_tag)} • Players: ${d.activeSession.player_count}/${d.activeSession.max_players} • Started: ${fmtDate(d.activeSession.started_at)}</p>`
            : '<p class="stat-sub">No active session is currently running.</p>'
        }
      </div>
      <div class="card">
        <h3>Recent Audit Activity</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Action</th><th>Actor</th><th>Source</th><th>Time</th></tr></thead>
            <tbody>
              ${d.recentAudit.map((a) => `<tr><td>${esc(a.action)}</td><td>${esc(a.actor_tag)}</td><td>${esc(a.source)}</td><td>${fmtDate(a.created_at)}</td></tr>`).join('') || '<tr><td colspan="4">No audit entries yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

async function renderBotStatus(el) {
  const b = await api('/api/bot-status');
  el.innerHTML = `
    <div class="grid grid-4">
      <div class="card"><div class="stat-label">Discord Gateway</div><div class="stat-value">${b.online ? 'Connected' : 'Offline'}</div><div class="stat-sub">${esc(b.tag)}</div></div>
      <div class="card"><div class="stat-label">WebSocket Latency</div><div class="stat-value">${b.wsPing !== null ? `${b.wsPing}ms` : 'N/A'}</div></div>
      <div class="card"><div class="stat-label">Process Uptime</div><div class="stat-value">${fmtUptime(b.uptimeSeconds)}</div></div>
      <div class="card"><div class="stat-label">PostgreSQL</div><div class="stat-value">${b.databaseConnected ? 'Healthy' : 'Error'}</div><div class="stat-sub">${esc(b.guildName)} (${b.memberCount} members)</div></div>
    </div>
  `;
}

async function renderErlc(el) {
  const d = await api('/api/erlc/live');
  if (!d.online) {
    el.innerHTML = `<div class="card"><div class="alert alert-danger">${esc(d.error || 'ER:LC server is offline or unreachable.')}</div></div>`;
    return;
  }
  el.innerHTML = `
    <div class="grid grid-4">
      <div class="card"><div class="stat-label">Server Name</div><div class="stat-value" style="font-size:20px">${esc(d.name)}</div></div>
      <div class="card"><div class="stat-label">Live Players</div><div class="stat-value">${d.currentPlayers} / ${d.maxPlayers}</div><div class="stat-sub">Queue: ${d.queue.length}</div></div>
      <div class="card"><div class="stat-label">Join Code</div><div class="stat-value">${esc(d.joinKey || 'N/A')}</div></div>
      <div class="card"><div class="stat-label">Spawned Vehicles</div><div class="stat-value">${d.vehicles.length}</div></div>
    </div>
    ${
      state.isManagement
        ? `<div class="card">
            <h3>Execute Remote ER:LC Command</h3>
            <form id="erlc-cmd-form" class="btn-row">
              <input id="erlc-cmd-input" placeholder=":h Welcome to Toronto Roleplay!" style="flex:1;min-width:240px" required />
              <button class="btn btn-primary" type="submit">Send Command</button>
            </form>
          </div>`
        : ''
    }
    <div class="grid grid-2">
      <div class="card">
        <h3>Online Players (${d.players.length})</h3>
        <div class="table-wrap"><table><thead><tr><th>Player</th><th>Team</th><th>Callsign</th><th>Permission</th></tr></thead><tbody>
          ${d.players.map((p) => `<tr><td>${esc(p.Player)}</td><td>${esc(p.Team)}</td><td>${esc(p.Callsign || '—')}</td><td>${esc(p.Permission || 'Normal')}</td></tr>`).join('') || '<tr><td colspan="4">No players online.</td></tr>'}
        </tbody></table></div>
      </div>
      <div class="card">
        <h3>Spawned Vehicles (${d.vehicles.length})</h3>
        <div class="table-wrap"><table><thead><tr><th>Vehicle</th><th>Owner</th><th>Texture</th></tr></thead><tbody>
          ${d.vehicles.map((v) => `<tr><td>${esc(v.Name)}</td><td>${esc(v.Owner)}</td><td>${esc(v.Texture || 'Default')}</td></tr>`).join('') || '<tr><td colspan="3">No vehicles spawned.</td></tr>'}
        </tbody></table></div>
      </div>
    </div>
  `;
  const form = document.getElementById('erlc-cmd-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/erlc/command', { method: 'POST', body: JSON.stringify({ command: document.getElementById('erlc-cmd-input').value }) });
        toast('ER:LC command sent.');
        form.reset();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

async function renderSessions(el) {
  const d = await api('/api/sessions');
  const st = d.active?.status || null;
  const isVoting = st === 'voting';
  const isRunning = st === 'active' || st === 'full' || st === 'low';
  el.innerHTML = `
    <div class="card">
      <h3>Session Controls</h3>
      ${
        d.active
          ? `<p style="margin-bottom:12px">Current Session <strong>#${d.active.id}</strong> • Status: <span class="pill ${isVoting ? 'pill-warning' : 'pill-success'}">${esc(st)}</span> • Players: <strong>${d.active.player_count}/${d.active.max_players}</strong> • Votes: <strong>${d.active.vote_count}</strong></p>`
          : '<p class="stat-sub" style="margin-bottom:12px">No session vote or active session running. Post a Session Vote first to start a session.</p>'
      }
      <div class="form-group" style="max-width:340px;margin-bottom:12px">
        <label>Target Channel (optional override)</label>
        <select id="sess-channel">${channelOptions('')}</select>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" data-sess="vote" ${!state.isManagement || d.active ? 'disabled' : ''}>1. Post Vote</button>
        <button class="btn btn-success" data-sess="start" ${!state.isManagement || !isVoting ? 'disabled' : ''}>2. Start Session</button>
        <button class="btn btn-danger" data-sess="full" ${!state.isManagement || !isRunning ? 'disabled' : ''}>Mark Full</button>
        <button class="btn btn-warning" data-sess="low" ${!state.isManagement || !isRunning ? 'disabled' : ''}>Mark Low</button>
        <button class="btn btn-secondary" data-sess="shutdown" ${!state.isManagement || !d.active ? 'disabled' : ''}>Shutdown / Cancel</button>
      </div>
    </div>
    <div class="card">
      <h3>Session History</h3>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Host</th><th>Status</th><th>Players</th><th>Votes</th><th>Started</th><th>Ended</th></tr></thead><tbody>
        ${d.history.map((s) => `<tr><td>#${s.id}</td><td>${esc(s.host_tag)}</td><td>${esc(s.status)}</td><td>${s.player_count}/${s.max_players}</td><td>${s.vote_count}</td><td>${fmtDate(s.started_at)}</td><td>${fmtDate(s.ended_at)}</td></tr>`).join('') || '<tr><td colspan="7">No sessions yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('[data-sess]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const channelId = document.getElementById('sess-channel').value || undefined;
        await api(`/api/sessions/${btn.dataset.sess}`, { method: 'POST', body: JSON.stringify({ channelId }) });
        toast(`Session ${btn.dataset.sess} executed.`);
        renderSessions(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderCommands(el) {
  const d = await api('/api/commands');
  el.innerHTML = `
    <div class="card">
      <h3>Slash Command Configuration</h3>
      <p class="stat-sub" style="margin-bottom:14px">Enable/disable commands and restrict access to specific Discord roles. Changes apply immediately on Discord.</p>
      <div class="table-wrap"><table><thead><tr><th>Command</th><th>Enabled</th><th>Allowed Roles (Empty = Default Perms)</th><th>Action</th></tr></thead><tbody>
        ${d.commands.map((c) => `
          <tr data-cmd="${esc(c.command_name)}">
            <td><strong>/${esc(c.command_name)}</strong></td>
            <td><input type="checkbox" class="cmd-enabled" ${c.enabled ? 'checked' : ''} style="width:auto" ${!state.isManagement ? 'disabled' : ''} /></td>
            <td>
              <div class="role-chips">
                ${state.roles.map((r) => `
                  <label class="role-chip">
                    <input type="checkbox" class="cmd-role" value="${esc(r.id)}" ${(c.allowed_role_ids || []).includes(r.id) ? 'checked' : ''} ${!state.isManagement ? 'disabled' : ''} />
                    <span>@${esc(r.name)}</span>
                  </label>
                `).join('')}
              </div>
            </td>
            <td><button class="btn btn-primary btn-sm cmd-save" ${!state.isManagement ? 'disabled' : ''}>Save</button></td>
          </tr>
        `).join('')}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('.cmd-save').forEach((btn) => {
    btn.onclick = async () => {
      const row = btn.closest('tr');
      const name = row.dataset.cmd;
      const enabled = row.querySelector('.cmd-enabled').checked;
      const allowed_role_ids = [...row.querySelectorAll('.cmd-role:checked')].map((x) => x.value);
      try {
        await api(`/api/commands/${name}`, { method: 'PUT', body: JSON.stringify({ enabled, allowed_role_ids }) });
        toast(`Saved /${name} configuration.`);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderModeration(el) {
  const d = await api('/api/moderation');
  el.innerHTML = `
    <div class="grid grid-4">
      <div class="card"><div class="stat-label">Total Cases</div><div class="stat-value">${d.stats.total}</div></div>
      <div class="card"><div class="stat-label">Active Warns</div><div class="stat-value">${d.stats.warns}</div></div>
      <div class="card"><div class="stat-label">Active Timeouts</div><div class="stat-value">${d.stats.timeouts}</div></div>
      <div class="card"><div class="stat-label">Active Kicks / Bans</div><div class="stat-value">${d.stats.kicks} / ${d.stats.bans}</div></div>
    </div>
    <div class="card">
      <h3>Moderation History</h3>
      <div class="table-wrap"><table><thead><tr><th>Case</th><th>Type</th><th>User</th><th>Moderator</th><th>Reason</th><th>Status</th><th>Date</th><th>Action</th></tr></thead><tbody>
        ${d.cases.map((c) => `
          <tr>
            <td><strong>${esc(c.case_id)}</strong></td>
            <td>${esc(c.action_type.toUpperCase())}</td>
            <td>${esc(c.user_tag)}<br><span class="stat-sub">${esc(c.user_id)}</span></td>
            <td>${esc(c.moderator_tag)}</td>
            <td>${esc(c.reason)}</td>
            <td><span class="pill ${c.active ? 'pill-warning' : 'pill-muted'}">${c.active ? 'Active' : 'Removed'}</span></td>
            <td>${fmtDate(c.created_at)}</td>
            <td>${c.active && state.isManagement ? `<button class="btn btn-danger btn-sm mod-rm" data-id="${esc(c.case_id)}">Remove</button>` : '—'}</td>
          </tr>
        `).join('') || '<tr><td colspan="8">No moderation cases recorded.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('.mod-rm').forEach((b) => {
    b.onclick = async () => {
      const reason = prompt(`Reason for removing ${b.dataset.id}:`);
      if (!reason) return;
      try {
        await api(`/api/moderation/${b.dataset.id}/remove`, { method: 'POST', body: JSON.stringify({ reason }) });
        toast(`Case ${b.dataset.id} removed.`);
        renderModeration(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderInfractions(el) {
  const d = await api('/api/infractions');
  el.innerHTML = `
    ${
      state.isManagement
        ? `<div class="card">
            <h3>Issue Staff Infraction</h3>
            <form id="inf-form" class="form-grid">
              <div class="form-group"><label>Staff Discord User ID</label><input id="inf-uid" required placeholder="123456789012345678" /></div>
              <div class="form-group"><label>Type</label>
                <select id="inf-type">
                  <option>Activity Notice</option><option>Warning</option><option>Strike</option>
                  <option>Suspension</option><option>Demotion</option><option>Termination</option>
                </select>
              </div>
              <div class="form-group"><label>Evidence</label><input id="inf-ev" placeholder="Link or note" /></div>
              <div class="form-group full"><label>Reason</label><input id="inf-reason" required /></div>
              <div class="form-group"><button class="btn btn-danger" type="submit">Issue Infraction</button></div>
            </form>
          </div>`
        : ''
    }
    <div class="card">
      <h3>Staff Infractions</h3>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Staff Member</th><th>Type</th><th>Reason</th><th>Issued By</th><th>Status</th><th>Action</th></tr></thead><tbody>
        ${d.infractions.map((i) => `
          <tr>
            <td><strong>${esc(i.infraction_id)}</strong></td>
            <td>${esc(i.user_tag)}</td>
            <td>${esc(i.infraction_type)}</td>
            <td>${esc(i.reason)}</td>
            <td>${esc(i.issued_by_tag)}</td>
            <td><span class="pill ${i.active ? 'pill-danger' : 'pill-muted'}">${i.active ? 'Active' : 'Removed'}</span></td>
            <td>${i.active && state.isManagement ? `<button class="btn btn-secondary btn-sm inf-rm" data-id="${esc(i.infraction_id)}">Remove</button>` : '—'}</td>
          </tr>
        `).join('') || '<tr><td colspan="7">No infractions recorded.</td></tr>'}
      </tbody></table></div>
    </div>
    <div class="card">
      <h3>Removed Infraction Audit History</h3>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Original Type</th><th>Target User ID</th><th>Removed By</th><th>Removal Reason</th><th>Removed At</th></tr></thead><tbody>
        ${d.auditHistory.map((h) => `<tr><td>${esc(h.infraction_id)}</td><td>${esc(h.original_type)}</td><td>${esc(h.target_user_id)}</td><td>${esc(h.removed_by_tag)}</td><td>${esc(h.removal_reason)}</td><td>${fmtDate(h.removed_at)}</td></tr>`).join('') || '<tr><td colspan="6">No removed infractions.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  const form = document.getElementById('inf-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/infractions', {
          method: 'POST',
          body: JSON.stringify({
            userId: document.getElementById('inf-uid').value.trim(),
            infractionType: document.getElementById('inf-type').value,
            evidence: document.getElementById('inf-ev').value.trim(),
            reason: document.getElementById('inf-reason').value.trim(),
          }),
        });
        toast('Infraction issued.');
        renderInfractions(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  el.querySelectorAll('.inf-rm').forEach((b) => {
    b.onclick = async () => {
      const reason = prompt(`Removal reason for ${b.dataset.id}:`);
      if (!reason) return;
      try {
        await api(`/api/infractions/${b.dataset.id}/remove`, { method: 'POST', body: JSON.stringify({ reason }) });
        toast('Infraction removed.');
        renderInfractions(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderStaff(el) {
  const d = await api('/api/staff');
  el.innerHTML = `
    ${
      state.isManagement
        ? `<div class="grid grid-2">
            <div class="card">
              <h3>Promote Staff Member</h3>
              <form id="promo-form" class="form-grid">
                <div class="form-group"><label>Discord User ID</label><input id="pr-uid" required /></div>
                <div class="form-group"><label>New Rank</label><input id="pr-rank" required placeholder="Senior Moderator" /></div>
                <div class="form-group"><label>Assign Role (optional)</label><select id="pr-role">${roleOptions('')}</select></div>
                <div class="form-group"><label>Reason</label><input id="pr-reason" required /></div>
                <div class="form-group"><button class="btn btn-success" type="submit">Grant Promotion</button></div>
              </form>
            </div>
            <div class="card">
              <h3>Add Staff Note / Activity</h3>
              <form id="rec-form" class="form-grid">
                <div class="form-group"><label>Discord User ID</label><input id="rc-uid" required /></div>
                <div class="form-group"><label>Record Type</label><select id="rc-type"><option value="note">Staff Note</option><option value="activity">Activity Record</option></select></div>
                <div class="form-group full"><label>Content</label><input id="rc-content" required /></div>
                <div class="form-group"><button class="btn btn-primary" type="submit">Save Record</button></div>
              </form>
            </div>
          </div>`
        : ''
    }
    <div class="card">
      <h3>Staff Profiles (${d.profiles.length})</h3>
      <div class="table-wrap"><table><thead><tr><th>Staff Member</th><th>User ID</th><th>Rank</th><th>Joined Staff</th></tr></thead><tbody>
        ${d.profiles.map((p) => `<tr><td>${esc(p.user_tag)}</td><td>${esc(p.user_id)}</td><td><span class="pill pill-info">${esc(p.rank)}</span></td><td>${fmtDate(p.joined_staff_at)}</td></tr>`).join('') || '<tr><td colspan="4">No staff profiles yet.</td></tr>'}
      </tbody></table></div>
    </div>
    <div class="card">
      <h3>Promotion History</h3>
      <div class="table-wrap"><table><thead><tr><th>Staff</th><th>Transition</th><th>Reason</th><th>Authorized By</th><th>Date</th></tr></thead><tbody>
        ${d.promotions.map((p) => `<tr><td>${esc(p.user_tag)}</td><td>${esc(p.old_rank)} → <strong>${esc(p.new_rank)}</strong></td><td>${esc(p.reason)}</td><td>${esc(p.promoted_by_tag)}</td><td>${fmtDate(p.created_at)}</td></tr>`).join('') || '<tr><td colspan="5">No promotions recorded.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  const pf = document.getElementById('promo-form');
  if (pf) {
    pf.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/staff/promote', {
          method: 'POST',
          body: JSON.stringify({
            userId: document.getElementById('pr-uid').value.trim(),
            newRank: document.getElementById('pr-rank').value.trim(),
            roleId: document.getElementById('pr-role').value || null,
            reason: document.getElementById('pr-reason').value.trim(),
          }),
        });
        toast('Promotion granted.');
        renderStaff(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  const rf = document.getElementById('rec-form');
  if (rf) {
    rf.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/staff/record', {
          method: 'POST',
          body: JSON.stringify({
            userId: document.getElementById('rc-uid').value.trim(),
            recordType: document.getElementById('rc-type').value,
            content: document.getElementById('rc-content').value.trim(),
          }),
        });
        toast('Staff record saved.');
        renderStaff(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  }
}

async function renderTickets(el) {
  const d = await api('/api/tickets');
  el.innerHTML = `
    <div class="card">
      <h3>Support Tickets</h3>
      <div class="table-wrap"><table><thead><tr><th>Code</th><th>Opener</th><th>Category</th><th>Claimed By</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>
        ${d.tickets.map((t) => `
          <tr>
            <td><strong>${esc(t.ticket_code)}</strong></td>
            <td>${esc(t.opener_tag)}</td>
            <td>${esc(t.category)}</td>
            <td>${esc(t.claimed_by_tag || 'Unclaimed')}</td>
            <td><span class="pill ${t.status === 'open' ? 'pill-success' : 'pill-muted'}">${esc(t.status)}</span></td>
            <td>${fmtDate(t.created_at)}</td>
            <td class="btn-row">
              ${t.status === 'closed' ? `<button class="btn btn-secondary btn-sm tkt-tr" data-id="${t.id}" data-code="${esc(t.ticket_code)}">Transcript</button>` : ''}
              ${t.status === 'open' && state.isManagement ? `<button class="btn btn-danger btn-sm tkt-cl" data-id="${t.id}">Close</button>` : ''}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="7">No tickets yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('.tkt-tr').forEach((b) => {
    b.onclick = async () => {
      try {
        const res = await api(`/api/tickets/${b.dataset.id}/transcript`);
        openModal(`Transcript • ${b.dataset.code}`, `<pre class="transcript">${esc(res.transcript.transcript_text)}</pre>`);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
  el.querySelectorAll('.tkt-cl').forEach((b) => {
    b.onclick = async () => {
      const reason = prompt('Reason for closing ticket:') || 'Closed via dashboard';
      try {
        await api(`/api/tickets/${b.dataset.id}/close`, { method: 'POST', body: JSON.stringify({ reason }) });
        toast('Ticket closed and transcript saved.');
        renderTickets(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderApplications(el) {
  const d = await api('/api/applications');
  el.innerHTML = `
    <div class="card">
      <h3>Application Submissions</h3>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Type</th><th>Applicant</th><th>Answers</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        ${d.applications.map((a) => `
          <tr>
            <td>#${a.id}</td>
            <td>${esc(a.type_name)}</td>
            <td>${esc(a.applicant_tag)}</td>
            <td>${(a.answers || []).map((x) => `<div><strong>${esc(x.question)}</strong><br>${esc(x.answer)}</div>`).join('<hr style="border-color:var(--border);margin:4px 0">')}</td>
            <td><span class="pill ${a.status === 'approved' ? 'pill-success' : a.status === 'denied' ? 'pill-danger' : 'pill-warning'}">${esc(a.status)}</span></td>
            <td class="btn-row">
              ${a.status === 'pending' && state.isManagement ? `
                <button class="btn btn-success btn-sm app-rev" data-id="${a.id}" data-dec="approved">Approve</button>
                <button class="btn btn-danger btn-sm app-rev" data-id="${a.id}" data-dec="denied">Deny</button>
              ` : `Reviewed by ${esc(a.reviewer_tag || '—')}`}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="6">No applications submitted yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('.app-rev').forEach((b) => {
    b.onclick = async () => {
      const reason = prompt(`Decision reason (${b.dataset.dec}):`);
      if (!reason) return;
      try {
        await api(`/api/applications/${b.dataset.id}/review`, { method: 'POST', body: JSON.stringify({ decision: b.dataset.dec, reason }) });
        toast(`Application #${b.dataset.id} ${b.dataset.dec}.`);
        renderApplications(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderLoas(el) {
  const d = await api('/api/loas');
  el.innerHTML = `
    <div class="card">
      <h3>Leave of Absence Requests</h3>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Staff Member</th><th>Start → End</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        ${d.loas.map((l) => `
          <tr>
            <td>#${l.id}</td>
            <td>${esc(l.user_tag)}</td>
            <td>${esc(l.start_date)} → ${esc(l.end_date)}</td>
            <td>${esc(l.reason)}</td>
            <td><span class="pill ${l.status === 'approved' ? 'pill-success' : l.status === 'denied' ? 'pill-danger' : 'pill-warning'}">${esc(l.status)}</span></td>
            <td class="btn-row">
              ${l.status === 'pending' && state.isManagement ? `
                <button class="btn btn-success btn-sm loa-act" data-id="${l.id}" data-act="approved">Approve</button>
                <button class="btn btn-danger btn-sm loa-act" data-id="${l.id}" data-act="denied">Deny</button>
              ` : `Reviewed by ${esc(l.reviewed_by_tag || '—')}`}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="6">No LOA requests yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('.loa-act').forEach((b) => {
    b.onclick = async () => {
      const reason = prompt(`Decision note (${b.dataset.act}):`) || 'Reviewed by Management';
      try {
        await api(`/api/loas/${b.dataset.id}/review`, { method: 'POST', body: JSON.stringify({ action: b.dataset.act, reason }) });
        toast(`LOA #${b.dataset.id} ${b.dataset.act}.`);
        renderLoas(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderCommunity(el) {
  const d = await api('/api/community');
  el.innerHTML = `
    <div class="card">
      <h3>Community Suggestions</h3>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Author</th><th>Suggestion</th><th>Votes</th><th>Status</th><th>Review</th></tr></thead><tbody>
        ${d.suggestions.map((s) => `
          <tr>
            <td>#${s.id}</td>
            <td>${esc(s.user_tag)}</td>
            <td>${esc(s.content)}</td>
            <td>👍 ${s.upvotes} / 👎 ${s.downvotes}</td>
            <td><span class="pill pill-info">${esc(s.status)}</span></td>
            <td class="btn-row">
              ${state.isManagement ? `
                <button class="btn btn-success btn-sm sug-rev" data-id="${s.id}" data-st="approved">Approve</button>
                <button class="btn btn-danger btn-sm sug-rev" data-id="${s.id}" data-st="denied">Deny</button>
                <button class="btn btn-primary btn-sm sug-rev" data-id="${s.id}" data-st="implemented">Implemented</button>
              ` : '—'}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="6">No suggestions yet.</td></tr>'}
      </tbody></table></div>
    </div>
    <div class="card">
      <h3>Community Feedback</h3>
      <div class="table-wrap"><table><thead><tr><th>User</th><th>Rating</th><th>Message</th><th>Date</th></tr></thead><tbody>
        ${d.feedback.map((f) => `<tr><td>${esc(f.user_tag)}</td><td>${f.rating ? `${f.rating}/5` : '—'}</td><td>${esc(f.message)}</td><td>${fmtDate(f.created_at)}</td></tr>`).join('') || '<tr><td colspan="4">No feedback submitted yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelectorAll('.sug-rev').forEach((b) => {
    b.onclick = async () => {
      const reviewNote = prompt(`Management response for suggestion #${b.dataset.id}:`) || '';
      try {
        await api(`/api/suggestions/${b.dataset.id}/review`, { method: 'POST', body: JSON.stringify({ status: b.dataset.st, reviewNote }) });
        toast(`Suggestion #${b.dataset.id} updated.`);
        renderCommunity(el);
      } catch (err) { toast(err.message, 'error'); }
    };
  });
}

async function renderAudit(el) {
  const d = await api('/api/audit-logs?limit=120');
  el.innerHTML = `
    <div class="card">
      <h3>Audit Logs</h3>
      <div class="table-wrap"><table><thead><tr><th>Time</th><th>Source</th><th>Action</th><th>Actor</th><th>Target</th><th>Details</th></tr></thead><tbody>
        ${d.logs.map((l) => `<tr><td>${fmtDate(l.created_at)}</td><td>${esc(l.source)}</td><td><strong>${esc(l.action)}</strong></td><td>${esc(l.actor_tag)}</td><td>${esc(l.target_id || '—')}</td><td><code>${esc(JSON.stringify(l.details))}</code></td></tr>`).join('') || '<tr><td colspan="6">No audit logs found.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
}

async function renderConfig(el) {
  const d = await api('/api/config');
  const c = d.config;
  const staffRoles = Array.isArray(c.staff_role_ids) ? c.staff_role_ids : [];

  el.innerHTML = `
    <div class="card">
      <h3>Server &amp; Bot Configuration</h3>
      <form id="cfg-form" class="form-grid">
        <div class="form-group"><label>Server Name</label><input name="server_name" value="${esc(c.server_name)}" /></div>
        <div class="form-group"><label>Default Embed Color (Hex)</label><input name="embed_color" value="${esc(c.embed_color)}" /></div>
        <div class="form-group"><label>Staff Logs Channel (LOA &amp; General Logs)</label><select name="staff_logs_channel_id">${channelOptions(c.staff_logs_channel_id)}</select></div>
        <div class="form-group"><label>Staff Movements Channel (Promotions &amp; Infractions)</label><select name="staff_movements_channel_id">${channelOptions(c.staff_movements_channel_id)}</select></div>
        <div class="form-group"><label>Moderation Logs Channel</label><select name="mod_logs_channel_id">${channelOptions(c.mod_logs_channel_id)}</select></div>
        <div class="form-group"><label>Session Channel</label><select name="session_channel_id">${channelOptions(c.session_channel_id)}</select></div>
        <div class="form-group"><label>Session Ping Role (Vote, Start &amp; Low)</label><select name="session_ping_role_id">${roleOptions(c.session_ping_role_id)}</select></div>
        <div class="form-group"><label>Ticket Category</label><select name="ticket_category_id">${channelOptions(c.ticket_category_id)}</select></div>
        <div class="form-group"><label>Ticket Logs Channel</label><select name="ticket_log_channel_id">${channelOptions(c.ticket_log_channel_id)}</select></div>
        <div class="form-group"><label>Staff Request Channel</label><select name="staff_request_channel_id">${channelOptions(c.staff_request_channel_id)}</select></div>
        <div class="form-group"><label>Feedback Channel</label><select name="feedback_channel_id">${channelOptions(c.feedback_channel_id)}</select></div>
        <div class="form-group"><label>Suggestions Channel</label><select name="suggestions_channel_id">${channelOptions(c.suggestions_channel_id)}</select></div>
        <div class="form-group"><label>Management Role</label><select name="management_role_id">${roleOptions(c.management_role_id)}</select></div>
        <div class="form-group"><label>Ticket Support Role</label><select name="ticket_support_role_id">${roleOptions(c.ticket_support_role_id)}</select></div>
        <div class="form-group"><label>Online Staff Ping Role</label><select name="online_staff_role_id">${roleOptions(c.online_staff_role_id)}</select></div>
        <div class="form-group"><label>Moderator Ping Role</label><select name="moderator_role_id">${roleOptions(c.moderator_role_id)}</select></div>
        <div class="form-group"><label>Administrator Ping Role</label><select name="administrator_role_id">${roleOptions(c.administrator_role_id)}</select></div>
        <div class="form-group"><label>Staff Request Cooldown (seconds)</label><input type="number" name="staff_request_cooldown_seconds" value="${esc(c.staff_request_cooldown_seconds)}" /></div>
        <div class="form-group"><label>Prevent Duplicate Tickets</label><select name="ticket_prevent_duplicate"><option value="true" ${c.ticket_prevent_duplicate ? 'selected' : ''}>Yes</option><option value="false" ${!c.ticket_prevent_duplicate ? 'selected' : ''}>No</option></select></div>
        <div class="form-group full">
          <label>Additional Staff Roles (allowed to use staff commands &amp; access dashboard)</label>
          <div class="role-chips">
            ${state.roles.map((r) => `<label class="role-chip"><input type="checkbox" class="cfg-staff-role" value="${esc(r.id)}" ${staffRoles.includes(r.id) ? 'checked' : ''} /><span>@${esc(r.name)}</span></label>`).join('')}
          </div>
        </div>
        <div class="form-group full"><label>Session Start Message</label><textarea name="session_start_message">${esc(c.session_start_message)}</textarea></div>
        <div class="form-group full"><label>Session Vote Message</label><textarea name="session_vote_message">${esc(c.session_vote_message)}</textarea></div>
        <div class="form-group full"><label>Session Full Message</label><textarea name="session_full_message">${esc(c.session_full_message)}</textarea></div>
        <div class="form-group full"><label>Session Low Message</label><textarea name="session_low_message">${esc(c.session_low_message)}</textarea></div>
        <div class="form-group full"><label>Session Shutdown Message</label><textarea name="session_shutdown_message">${esc(c.session_shutdown_message)}</textarea></div>
        <div class="form-group full"><label>Ticket Panel Title</label><input name="ticket_panel_title" value="${esc(c.ticket_panel_title)}" /></div>
        <div class="form-group full"><label>Ticket Panel Description</label><textarea name="ticket_panel_description">${esc(c.ticket_panel_description)}</textarea></div>
        <div class="form-group"><button class="btn btn-primary" type="submit" ${!state.isManagement ? 'disabled' : ''}>Save Server Configuration</button></div>
      </form>
    </div>
  `;

  document.getElementById('cfg-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    payload.ticket_prevent_duplicate = payload.ticket_prevent_duplicate === 'true';
    payload.staff_request_cooldown_seconds = Number(payload.staff_request_cooldown_seconds || 300);
    payload.staff_role_ids = [...el.querySelectorAll('.cfg-staff-role:checked')].map((x) => x.value);
    try {
      await api('/api/config', { method: 'PUT', body: JSON.stringify(payload) });
      toast('Server configuration updated!');
    } catch (err) { toast(err.message, 'error'); }
  };
}

const RENDERERS = {
  overview: renderOverview,
  'bot-status': renderBotStatus,
  erlc: renderErlc,
  sessions: renderSessions,
  commands: renderCommands,
  moderation: renderModeration,
  infractions: renderInfractions,
  staff: renderStaff,
  tickets: renderTickets,
  applications: renderApplications,
  loas: renderLoas,
  community: renderCommunity,
  audit: renderAudit,
  config: renderConfig,
};

async function loadPage(page) {
  state.currentPage = page;
  document.getElementById('page-title').textContent = PAGE_TITLES[page] || 'Dashboard';
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  document.getElementById('sidebar').classList.remove('open');

  const content = document.getElementById('page-content');
  content.innerHTML = '<div class="card">Loading...</div>';
  try {
    await RENDERERS[page](content);
  } catch (err) {
    content.innerHTML = `<div class="card"><div class="alert alert-danger">${esc(err.message)}</div></div>`;
  }
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error');
  if (authError) {
    const banner = document.getElementById('auth-error-banner');
    banner.textContent =
      authError === 'unauthorized_role'
        ? 'Your Discord account does not have Staff or Management permissions in Toronto Roleplay.'
        : `Discord login failed (${authError}). Please try again.`;
    banner.classList.remove('hidden');
  }

  try {
    const auth = await api('/auth/me');
    if (!auth.authenticated) {
      document.getElementById('login-screen').classList.remove('hidden');
      return;
    }

    state.user = auth.user;
    state.isManagement = Boolean(auth.permissions?.isManagement);

    document.getElementById('user-avatar').src = auth.user.avatar;
    document.getElementById('user-tag').textContent = auth.user.tag;
    document.getElementById('user-role').textContent = state.isManagement ? 'Management Team' : 'Staff Member';
    document.getElementById('app-shell').classList.remove('hidden');

    await refreshTopbarStatus();
    await loadPage('overview');

    state.refreshTimer = setInterval(refreshTopbarStatus, 20000);
  } catch (err) {
    document.getElementById('login-screen').classList.remove('hidden');
  }
}

document.getElementById('nav-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.nav-item');
  if (btn) loadPage(btn.dataset.page);
});
document.getElementById('menu-toggle').onclick = () => document.getElementById('sidebar').classList.toggle('open');
document.getElementById('modal-close').onclick = closeModal;
document.getElementById('logout-btn').onclick = async () => {
  await api('/auth/logout', { method: 'POST' });
  window.location.href = '/';
};

init();
