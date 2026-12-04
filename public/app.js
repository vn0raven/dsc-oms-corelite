const state = {
  user: null,
  page: 'dashboard',
  reportTab: 'overview',
  dmViewBy: 'month',
  dmQuarter: '',
  dmDept: '',
  auditPage: 1,
};

function esc(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function fmtDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? String(val) : d.toLocaleString();
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
  return data;
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 3200);
}

function openModal(title, html, onMount) {
  const backdrop = document.getElementById('modal-backdrop');
  document.getElementById('modal-title').textContent = title;
  const body = document.getElementById('modal-body');
  body.innerHTML = html;
  backdrop.hidden = false;
  if (onMount) onMount(body, closeModal);
}

function closeModal() {
  document.getElementById('modal-backdrop').hidden = true;
}

document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal-backdrop').onclick = (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
};

const isAdmin = () => state.user?.role === 'Admin';
const isAdviser = () => state.user?.role === 'Adviser';
const isLead = () => state.user?.role === 'Lead';
const canSeeReports = () => ['Admin', 'Adviser', 'Lead'].includes(state.user?.role);
const canSeeAudit = () => ['Admin', 'Adviser'].includes(state.user?.role);

function navItems() {
  const items = [
    ['dashboard', 'Dashboard'],
    ['events', 'Events'],
    ['tasks', 'Tasks'],
    ['departments', 'Departments'],
    ['members', 'Members'],
  ];
  if (canSeeReports()) items.push(['reports', 'Reports']);
  if (canSeeAudit()) items.push(['audit', 'Audit Log']);
  return items;
}

function renderShell() {
  const loginView = document.getElementById('login-view');
  const appView = document.getElementById('app-view');
  if (!state.user) {
    loginView.hidden = false;
    appView.hidden = true;
    return;
  }
  loginView.hidden = true;
  appView.hidden = false;

  document.getElementById('user-name').textContent = state.user.name;
  document.getElementById('user-meta').textContent = `${state.user.role}${state.user.departmentName ? ` · ${state.user.departmentName}` : ' · Organization-Wide'}`;
  document.getElementById('readonly-pill').hidden = !isAdviser();

  const nav = document.getElementById('nav-links');
  const allowed = navItems();
  if (!allowed.some(([id]) => id === state.page)) state.page = 'dashboard';
  nav.innerHTML = allowed
    .map(([id, label]) => `<button type="button" class="nav-btn ${state.page === id ? 'active' : ''}" data-nav="${id}">${label}</button>`)
    .join('');

  nav.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.onclick = () => {
      state.page = btn.dataset.nav;
      renderShell();
      loadPage();
    };
  });
}

async function loadPage() {
  const root = document.getElementById('page-content');
  const titleEl = document.getElementById('page-title');
  const labels = {
    dashboard: 'Dashboard',
    events: 'Events',
    tasks: 'Tasks',
    departments: 'Departments',
    members: 'Members',
    reports: 'Reports',
    audit: 'Audit Log',
  };
  titleEl.textContent = labels[state.page] || 'Dashboard';
  root.innerHTML = `<div class="card muted">Loading...</div>`;

  try {
    if (state.page === 'dashboard') await renderDashboard(root);
    else if (state.page === 'events') await renderEvents(root);
    else if (state.page === 'tasks') await renderTasks(root);
    else if (state.page === 'departments') await renderDepartments(root);
    else if (state.page === 'members') await renderMembers(root);
    else if (state.page === 'reports') await renderReports(root);
    else if (state.page === 'audit') await renderAudit(root);
  } catch (err) {
    root.innerHTML = `<div class="card error-text">${esc(err.message)}</div>`;
  }
}

async function renderDashboard(root) {
  const [evRes, tRes, dRes] = await Promise.all([api('/api/events'), api('/api/tasks'), api('/api/departments')]);
  const tasks = tRes.tasks || [];
  const activeEvents = (evRes.events || []).filter((e) => e.status === 'Active');
  const openTasks = tasks.filter((t) => !['Completed', 'Archived'].includes(t.status));
  const completedTasks = tasks.filter((t) => t.status === 'Completed');

  root.innerHTML = `
    <div class="grid-kpi">
      <div class="card"><span class="muted">Active Events</span><div class="kpi-value">${activeEvents.length}</div></div>
      <div class="card"><span class="muted">Open Tasks</span><div class="kpi-value">${openTasks.length}</div></div>
      <div class="card"><span class="muted">Completed Tasks</span><div class="kpi-value">${completedTasks.length}</div></div>
      <div class="card"><span class="muted">Departments</span><div class="kpi-value">${(dRes.departments || []).filter((d) => d.status === 'Active').length}</div></div>
    </div>
    <div class="table-card">
      <div class="row between" style="margin-bottom:10px;">
        <strong>Recent Tasks</strong>
        <button type="button" class="btn btn-sm" id="dash-tasks">Open Tasks</button>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Title</th><th>Department</th><th>Event</th><th>Status</th><th>Assignee</th></tr></thead>
          <tbody>
            ${tasks.slice(0, 8).map((t) => `
              <tr>
                <td><strong>${esc(t.title)}</strong></td>
                <td>${esc(t.departmentName)}</td>
                <td>${esc(t.eventName || 'Department Work')}</td>
                <td><span class="badge">${esc(t.status)}</span></td>
                <td>${esc(t.assigneeName || 'Unassigned')}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  document.getElementById('dash-tasks').onclick = () => { state.page = 'tasks'; renderShell(); loadPage(); };
}

async function renderEvents(root) {
  const { events } = await api('/api/events');
  root.innerHTML = `
    <div class="row between">
      <span class="muted">${events.length} events in PostgreSQL</span>
      ${isLead() ? `<button type="button" class="btn btn-primary btn-sm" id="new-event-btn">+ New Event</button>` : ''}
    </div>
    <div class="grid-cards">
      ${events.map((e) => `
        <div class="card clickable" data-event-id="${esc(e.id)}">
          <div class="row between"><span class="badge ${e.status === 'Active' ? 'badge-ok' : ''}">${esc(e.status)}</span><small class="muted">${e.taskCount} tasks</small></div>
          <h4 style="margin:10px 0 4px;">${esc(e.name)}</h4>
          <p class="muted" style="margin:0;font-size:12.5px;">${esc(e.description || 'No description')}</p>
        </div>`).join('')}
    </div>`;

  root.querySelectorAll('[data-event-id]').forEach((el) => {
    el.onclick = () => openEventModal(el.dataset.eventId, () => renderEvents(root));
  });

  document.getElementById('new-event-btn')?.addEventListener('click', () => {
    openModal('New Event', `
      <form id="ev-form" class="stack">
        <label class="field"><span>Event Name</span><input name="name" required minlength="3" /></label>
        <label class="field"><span>Status</span><select name="status"><option>Active</option><option>Draft</option></select></label>
        <label class="field"><span>Description</span><textarea name="description" rows="2"></textarea></label>
        <button type="submit" class="btn btn-primary">Create Event</button>
      </form>`, (body, close) => {
      body.querySelector('#ev-form').onsubmit = async (ev) => {
        ev.preventDefault();
        const f = new FormData(ev.target);
        try {
          await api('/api/events', { method: 'POST', body: Object.fromEntries(f) });
          close();
          toast('Event created.');
          renderEvents(root);
        } catch (err) { toast(err.message); }
      };
    });
  });
}

async function openEventModal(eventId, reload) {
  const [data, uRes, dRes] = await Promise.all([api(`/api/events/${eventId}`), api('/api/users'), api('/api/departments')]);
  const e = data.event;
  const opUsers = (uRes.users || []).filter((u) => u.status === 'Active' && !['Admin', 'Adviser'].includes(u.role));
  const activeDepts = (dRes.departments || []).filter((d) => d.status === 'Active');

  openModal(e.name, `
    <div class="stack">
      <div class="row between">
        <span class="badge ${e.status === 'Active' ? 'badge-ok' : ''}">${esc(e.status)}</span>
        <div class="row">
          ${e.canManageEvent && e.status === 'Draft' ? `<button class="btn btn-primary btn-sm" id="activate-ev">Activate Event</button>` : ''}
          ${e.canCreateEventTask ? `<button class="btn btn-primary btn-sm" id="new-ev-task">+ New Event Task</button>` : ''}
        </div>
      </div>
      <p class="muted" style="margin:0;">${esc(e.description || '')}</p>
      <strong>Temporary Event Appointments</strong>
      ${data.appointments.length ? `<table><thead><tr><th>Member</th><th>Permanent Role</th><th>Event Role</th><th>Status</th><th>Action</th></tr></thead><tbody>
        ${data.appointments.map((a) => `<tr>
          <td>${esc(a.userName)}</td><td>${esc(a.permanentRole)}</td><td><strong>${esc(a.role)}</strong></td><td><span class="badge">${esc(a.status)}</span></td>
          <td>${!isAdmin() && !isAdviser() && a.userId === state.user.id && a.status === 'Proposed' ? `<button class="btn btn-sm btn-primary" data-appt-accept="${esc(a.id)}">Accept</button>` : '—'}</td>
        </tr>`).join('')}</tbody></table>` : `<p class="muted">No appointments yet.</p>`}
      ${e.canManageEvent ? `
        <form id="appt-form" class="row">
          <select name="userId" required style="flex:1;padding:7px;background:var(--surface-alt);color:var(--text);border:1px solid var(--border);border-radius:6px;">
            ${opUsers.map((u) => `<option value="${esc(u.id)}">${esc(u.name)} (${esc(u.role)})</option>`).join('')}
          </select>
          <select name="role" style="padding:7px;background:var(--surface-alt);color:var(--text);border:1px solid var(--border);border-radius:6px;">
            <option>Event Director</option><option>Event Staff</option>
          </select>
          <button type="submit" class="btn btn-sm">Propose Role</button>
        </form>` : ''}
      <strong>Event Tasks (${data.tasks.length})</strong>
      ${data.tasks.length ? `<table><thead><tr><th>Task</th><th>Department</th><th>Status</th><th>Assignee</th></tr></thead><tbody>
        ${data.tasks.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.departmentName)}</td><td><span class="badge">${esc(t.status)}</span></td><td>${esc(t.assigneeName || 'Unassigned')}</td></tr>`).join('')}
      </tbody></table>` : `<p class="muted">No tasks linked yet.</p>`}
    </div>`, (body) => {
    body.querySelector('#activate-ev')?.addEventListener('click', async () => {
      try { await api(`/api/events/${eventId}`, { method: 'PATCH', body: { status: 'Active' } }); toast('Event activated.'); openEventModal(eventId, reload); reload(); } catch (err) { toast(err.message); }
    });
    body.querySelectorAll('[data-appt-accept]').forEach((b) => {
      b.onclick = async () => {
        try { await api(`/api/events/${eventId}/appointments/${b.dataset.apptAccept}`, { method: 'PATCH', body: { status: 'Accepted' } }); toast('Appointment accepted.'); openEventModal(eventId, reload); } catch (err) { toast(err.message); }
      };
    });
    body.querySelector('#appt-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.target);
      try { await api(`/api/events/${eventId}/appointments`, { method: 'POST', body: Object.fromEntries(f) }); toast('Appointment proposed.'); openEventModal(eventId, reload); } catch (err) { toast(err.message); }
    });
    body.querySelector('#new-ev-task')?.addEventListener('click', () => {
      openModal('New Event Task (Unassigned)', `
        <form id="evt-task-form" class="stack">
          <label class="field"><span>Title</span><input name="title" required minlength="3" /></label>
          <label class="field"><span>Department</span><select name="departmentId">${activeDepts.map((d) => `<option value="${esc(d.id)}" ${d.id === state.user.departmentId ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Priority</span><select name="priority"><option>Medium</option><option>High</option><option>Critical</option><option>Low</option></select></label>
          <label class="field"><span>Deadline</span><input type="date" name="deadline" /></label>
          <button type="submit" class="btn btn-primary">Create Unassigned Task</button>
        </form>`, (b2) => {
        b2.querySelector('#evt-task-form').onsubmit = async (ev) => {
          ev.preventDefault();
          const f = new FormData(ev.target);
          try { await api(`/api/events/${eventId}/tasks`, { method: 'POST', body: Object.fromEntries(f) }); toast('Event task created atomically.'); openEventModal(eventId, reload); reload(); } catch (err) { toast(err.message); }
        };
      });
    });
  });
}

async function renderTasks(root) {
  const [tRes, dRes, uRes] = await Promise.all([api('/api/tasks'), api('/api/departments'), api('/api/users')]);
  const allTasks = tRes.tasks || [];
  const activeDepts = (dRes.departments || []).filter((d) => d.status === 'Active');
  const opUsers = (uRes.users || []).filter((u) => u.status === 'Active' && !['Admin', 'Adviser'].includes(u.role));
  const canCreate = ['Lead', 'Executive'].includes(state.user.role);

  root.innerHTML = `
    <div class="row between">
      <div class="row">
        <input id="task-search" placeholder="Search tasks..." style="padding:7px 10px;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:7px;" />
        <select id="task-filter" style="padding:7px 10px;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:7px;">
          <option value="ALL_ACTIVE">All Active (Non-Archived)</option>
          <option value="Created">Created</option>
          <option value="Assigned">Assigned</option>
          <option value="Ongoing">Ongoing</option>
          <option value="Completed">Completed</option>
          <option value="Archived">Archived</option>
        </select>
      </div>
      ${canCreate ? `<button type="button" class="btn btn-primary btn-sm" id="new-task-btn">+ New Task</button>` : ''}
    </div>
    <div class="table-card">
      <div class="table-scroll">
        <table>
          <thead><tr><th>Title</th><th>Department</th><th>Event</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Deadline</th></tr></thead>
          <tbody id="tasks-tbody"></tbody>
        </table>
      </div>
    </div>`;

  const tbody = root.querySelector('#tasks-tbody');
  const draw = () => {
    const q = root.querySelector('#task-search').value.trim().toLowerCase();
    const status = root.querySelector('#task-filter').value;
    const rows = allTasks.filter((t) => {
      if (status === 'ALL_ACTIVE' && t.status === 'Archived') return false;
      if (status !== 'ALL_ACTIVE' && t.status !== status) return false;
      return !q || t.title.toLowerCase().includes(q) || t.departmentName.toLowerCase().includes(q);
    });
    tbody.innerHTML = rows.map((t) => `
      <tr class="clickable" data-task-id="${esc(t.id)}">
        <td><strong>${esc(t.title)}</strong></td>
        <td>${esc(t.departmentName)}</td>
        <td>${esc(t.eventName || 'Department')}</td>
        <td><span class="badge">${esc(t.status)}</span></td>
        <td>${esc(t.priority)}</td>
        <td>${esc(t.assigneeName || 'Unassigned')}</td>
        <td>${esc(t.deadline || '—')}</td>
      </tr>`).join('') || `<tr><td colspan="7" class="muted">No matching tasks.</td></tr>`;

    tbody.querySelectorAll('[data-task-id]').forEach((tr) => {
      tr.onclick = () => openTaskModal(tr.dataset.taskId, opUsers, () => renderTasks(root));
    });
  };
  draw();
  root.querySelector('#task-search').oninput = draw;
  root.querySelector('#task-filter').onchange = draw;

  document.getElementById('new-task-btn')?.addEventListener('click', () => {
    const depts = state.user.role === 'Executive' ? activeDepts.filter((d) => d.id === state.user.departmentId) : activeDepts;
    openModal('New Task', `
      <form id="create-task-form" class="stack">
        <label class="field"><span>Title</span><input name="title" required minlength="3" /></label>
        <label class="field"><span>Department</span><select name="departmentId">${depts.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Priority</span><select name="priority"><option>Medium</option><option>High</option><option>Critical</option><option>Low</option></select></label>
        <label class="field"><span>Assignee (Optional)</span><select name="assigneeId"><option value="">Unassigned</option>${opUsers.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Deadline</span><input type="date" name="deadline" /></label>
        <button type="submit" class="btn btn-primary">Create Task</button>
      </form>`, (body, close) => {
      body.querySelector('#create-task-form').onsubmit = async (ev) => {
        ev.preventDefault();
        const payload = Object.fromEntries(new FormData(ev.target));
        if (!payload.assigneeId) delete payload.assigneeId;
        if (!payload.deadline) delete payload.deadline;
        try { await api('/api/tasks', { method: 'POST', body: payload }); close(); toast('Task created.'); renderTasks(root); } catch (err) { toast(err.message); }
      };
    });
  });
}

async function openTaskModal(taskId, opUsers, reload) {
  const { task, activity } = await api(`/api/tasks/${taskId}`);
  const p = task.permissions;
  openModal(task.title, `
    <div class="stack">
      <div class="row between">
        <div class="row"><span class="badge">${esc(task.status)}</span><span class="badge">${esc(task.priority)}</span><span class="muted">${esc(task.departmentName)}</span></div>
        <span class="muted">Progress: ${task.progress}%</span>
      </div>
      <p style="margin:0;">${esc(task.description || 'No description.')}</p>
      <div class="row">
        ${p.canAssign ? `<select id="assign-sel" style="padding:6px;background:var(--surface-alt);color:var(--text);border:1px solid var(--border);border-radius:6px;"><option value="">Unassigned</option>${opUsers.map((u) => `<option value="${esc(u.id)}" ${u.id === task.assigneeId ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select><button class="btn btn-sm" id="assign-save">Save Assignee</button>` : `<span class="muted">Assignee: <strong>${esc(task.assigneeName || 'Unassigned')}</strong></span>`}
        ${p.canAdvance && task.status === 'Assigned' ? `<button class="btn btn-primary btn-sm" id="start-task">Start (Ongoing)</button>` : ''}
        ${p.canAdvance && task.status === 'Ongoing' ? `<button class="btn btn-primary btn-sm" id="complete-task">Complete</button>` : ''}
        ${p.canArchive ? `<button class="btn btn-sm" id="archive-task">Archive</button>` : ''}
        ${p.canRestore ? `<button class="btn btn-sm" id="restore-task">Restore</button>` : ''}
        ${p.canDelete ? `<button class="btn btn-danger btn-sm" id="delete-task">Delete Permanently</button>` : ''}
      </div>
      <strong>Activity</strong>
      <div class="stack" style="font-size:12px;">
        ${activity.map((a) => `<div><strong>${esc(a.action)}</strong> · ${esc(a.actorName)} (${esc(a.actorRole)}) · <span class="muted">${esc(fmtDate(a.occurredAt))}</span></div>`).join('') || '<span class="muted">No history.</span>'}
      </div>
    </div>`, (body, close) => {
    body.querySelector('#assign-save')?.addEventListener('click', async () => {
      try { await api(`/api/tasks/${taskId}`, { method: 'PATCH', body: { assigneeId: body.querySelector('#assign-sel').value || null } }); toast('Assignee updated.'); openTaskModal(taskId, opUsers, reload); reload(); } catch (err) { toast(err.message); }
    });
    body.querySelector('#start-task')?.addEventListener('click', async () => {
      try { await api(`/api/tasks/${taskId}`, { method: 'PATCH', body: { status: 'Ongoing', progress: 30 } }); toast('Task started.'); openTaskModal(taskId, opUsers, reload); reload(); } catch (err) { toast(err.message); }
    });
    body.querySelector('#complete-task')?.addEventListener('click', async () => {
      try { await api(`/api/tasks/${taskId}`, { method: 'PATCH', body: { status: 'Completed', progress: 100 } }); toast('Task completed.'); openTaskModal(taskId, opUsers, reload); reload(); } catch (err) { toast(err.message); }
    });
    body.querySelector('#archive-task')?.addEventListener('click', async () => {
      try { await api(`/api/tasks/${taskId}/archive`, { method: 'POST' }); toast('Task archived.'); openTaskModal(taskId, opUsers, reload); reload(); } catch (err) { toast(err.message); }
    });
    body.querySelector('#restore-task')?.addEventListener('click', async () => {
      try { await api(`/api/tasks/${taskId}/restore`, { method: 'POST' }); toast('Task restored.'); openTaskModal(taskId, opUsers, reload); reload(); } catch (err) { toast(err.message); }
    });
    body.querySelector('#delete-task')?.addEventListener('click', async () => {
      if (!confirm(`Permanently delete "${task.title}"? This removes the row via SQL DELETE.`)) return;
      try { await api(`/api/tasks/${taskId}`, { method: 'DELETE' }); close(); toast('Task deleted permanently.'); reload(); } catch (err) { toast(err.message); }
    });
  });
}

async function renderDepartments(root) {
  const { departments } = await api('/api/departments');
  root.innerHTML = `
    <div class="row between">
      <span class="muted">${departments.length} departments · Admin manages CRUD, Deactivate &amp; Safe Delete</span>
      ${isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" id="new-dept-btn">+ New Department</button>` : ''}
    </div>
    <div class="grid-cards">
      ${departments.map((d) => `
        <div class="card clickable" data-dept-id="${esc(d.id)}">
          <div class="row between"><strong>${esc(d.name)}</strong><span class="badge ${d.status === 'Active' ? 'badge-ok' : 'badge-danger'}">${esc(d.status)}</span></div>
          <p class="muted" style="margin:8px 0 0;font-size:12.5px;">${d.memberCount} members · ${d.activeTaskCount} active tasks</p>
        </div>`).join('')}
    </div>`;

  root.querySelectorAll('[data-dept-id]').forEach((card) => {
    const dept = departments.find((x) => x.id === card.dataset.deptId);
    card.onclick = () => {
      openModal(dept.name, `
        <div class="stack">
          <div class="row between"><span class="badge ${dept.status === 'Active' ? 'badge-ok' : 'badge-danger'}">${esc(dept.status)}</span><span class="muted">${dept.memberCount} members · ${dept.activeTaskCount} open tasks</span></div>
          ${isAdmin() ? `
            <form id="rename-dept-form" class="row">
              <input name="name" value="${esc(dept.name)}" required minlength="2" style="flex:1;padding:7px;background:var(--surface-alt);color:var(--text);border:1px solid var(--border);border-radius:6px;" />
              <button type="submit" class="btn btn-sm">Rename</button>
            </form>
            <div class="row">
              <button class="btn btn-sm" id="toggle-dept-status">${dept.status === 'Active' ? 'Deactivate' : 'Reactivate'}</button>
              <button class="btn btn-danger btn-sm" id="delete-dept-btn">Delete Permanently</button>
            </div>` : `<p class="muted">Only the System Admin can create, rename, deactivate, or delete departments.</p>`}
        </div>`, (body, close) => {
        body.querySelector('#rename-dept-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const name = new FormData(ev.target).get('name');
          try { await api(`/api/departments/${dept.id}`, { method: 'PATCH', body: { name } }); close(); toast('Department renamed.'); renderDepartments(root); } catch (err) { toast(err.message); }
        });
        body.querySelector('#toggle-dept-status')?.addEventListener('click', async () => {
          const next = dept.status === 'Active' ? 'Inactive' : 'Active';
          try { await api(`/api/departments/${dept.id}/status`, { method: 'PATCH', body: { status: next } }); close(); toast(`Department marked ${next}.`); renderDepartments(root); } catch (err) { toast(err.message); }
        });
        body.querySelector('#delete-dept-btn')?.addEventListener('click', async () => {
          if (!confirm(`Permanently delete "${dept.name}"? Only unused departments can be deleted.`)) return;
          try { await api(`/api/departments/${dept.id}`, { method: 'DELETE' }); close(); toast('Department deleted.'); renderDepartments(root); } catch (err) { toast(err.message); }
        });
      });
    };
  });

  document.getElementById('new-dept-btn')?.addEventListener('click', () => {
    openModal('New Department', `
      <form id="new-dept-form" class="stack">
        <label class="field"><span>Department Name</span><input name="name" required minlength="2" /></label>
        <button type="submit" class="btn btn-primary">Create Department</button>
      </form>`, (body, close) => {
      body.querySelector('#new-dept-form').onsubmit = async (ev) => {
        ev.preventDefault();
        const name = new FormData(ev.target).get('name');
        try { await api('/api/departments', { method: 'POST', body: { name } }); close(); toast('Department created.'); renderDepartments(root); } catch (err) { toast(err.message); }
      };
    });
  });
}

async function renderMembers(root) {
  const [{ users }, { departments }] = await Promise.all([api('/api/users'), api('/api/departments')]);
  const activeDepts = departments.filter((d) => d.status === 'Active');
  root.innerHTML = `
    <div class="row between">
      <span class="muted">${users.length} accounts · Admin manages accounts; Adviser has read-only oversight</span>
      ${isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" id="new-user-btn">+ New Account</button>` : ''}
    </div>
    <div class="table-card">
      <div class="table-scroll">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Department</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${users.map((u) => `<tr>
              <td><strong>${esc(u.name)}</strong></td>
              <td>${esc(u.email)}</td>
              <td><span class="badge">${esc(u.role)}</span></td>
              <td>${esc(u.departmentName || 'Organization Oversight')}</td>
              <td><span class="badge ${u.status === 'Active' ? 'badge-ok' : 'badge-danger'}">${esc(u.status)}</span></td>
              <td>${isAdmin() && u.id !== state.user.id ? `<button class="btn btn-sm" data-toggle-user="${esc(u.id)}" data-next="${u.status === 'Active' ? 'Inactive' : 'Active'}">${u.status === 'Active' ? 'Deactivate' : 'Activate'}</button>` : '—'}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  root.querySelectorAll('[data-toggle-user]').forEach((btn) => {
    btn.onclick = async () => {
      try { await api(`/api/users/${btn.dataset.toggleUser}/status`, { method: 'PATCH', body: { status: btn.dataset.next } }); toast('Account status updated.'); renderMembers(root); } catch (err) { toast(err.message); }
    };
  });

  document.getElementById('new-user-btn')?.addEventListener('click', () => {
    openModal('Create Account', `
      <form id="user-form" class="stack">
        <label class="field"><span>Full Name</span><input name="name" required /></label>
        <label class="field"><span>Email</span><input type="email" name="email" required /></label>
        <label class="field"><span>Role</span><select name="role" id="new-user-role"><option>Member</option><option>Executive</option><option>Lead</option><option>Adviser</option><option>Admin</option></select></label>
        <label class="field" id="dept-wrap"><span>Department</span><select name="departmentId">${activeDepts.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Initial Password (8+ chars)</span><input type="password" name="password" required minlength="8" /></label>
        <button type="submit" class="btn btn-primary">Create Account</button>
      </form>`, (body, close) => {
      const roleSel = body.querySelector('#new-user-role');
      const deptWrap = body.querySelector('#dept-wrap');
      roleSel.onchange = () => { deptWrap.style.display = (roleSel.value === 'Adviser' || roleSel.value === 'Admin') ? 'none' : 'flex'; };
      body.querySelector('#user-form').onsubmit = async (ev) => {
        ev.preventDefault();
        const payload = Object.fromEntries(new FormData(ev.target));
        if (payload.role === 'Adviser' || payload.role === 'Admin') payload.departmentId = null;
        try { await api('/api/users', { method: 'POST', body: payload }); close(); toast('Account created.'); renderMembers(root); } catch (err) { toast(err.message); }
      };
    });
  });
}

async function renderReports(root) {
  root.innerHTML = `
    <div class="tabs">
      <button type="button" class="tab-btn ${state.reportTab === 'overview' ? 'active' : ''}" data-rtab="overview">Overview</button>
      <button type="button" class="tab-btn ${state.reportTab === 'summary' ? 'active' : ''}" data-rtab="summary">Detailed &amp; Summary</button>
      <button type="button" class="tab-btn ${state.reportTab === 'exceptions' ? 'active' : ''}" data-rtab="exceptions">Exceptions</button>
      <button type="button" class="tab-btn ${state.reportTab === 'datamart' ? 'active' : ''}" data-rtab="datamart">Data Mart</button>
    </div>
    <div id="report-panel" style="flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:12px;"></div>`;

  root.querySelectorAll('[data-rtab]').forEach((b) => {
    b.onclick = () => { state.reportTab = b.dataset.rtab; renderReports(root); };
  });

  const panel = document.getElementById('report-panel');
  if (state.reportTab === 'overview') {
    const { overview } = await api('/api/reports/overview');
    panel.innerHTML = `
      <div class="grid-kpi">
        <div class="card"><span class="muted">Total Tasks (Non-Archived)</span><div class="kpi-value">${overview.kpis.totalTasks}</div></div>
        <div class="card"><span class="muted">Active Events</span><div class="kpi-value">${overview.kpis.activeEvents}</div></div>
        <div class="card"><span class="muted">Active Accounts</span><div class="kpi-value">${overview.kpis.activeUsers}</div></div>
      </div>
      <div class="table-card">
        <strong style="margin-bottom:8px;">Department Workload</strong>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Department</th><th>Status</th><th>Tasks</th><th>Created</th><th>In Progress</th><th>Completed</th></tr></thead>
            <tbody>${overview.departmentWorkload.map((d) => `<tr><td><strong>${esc(d.name)}</strong></td><td>${esc(d.status)}</td><td>${d.taskCount}</td><td>${d.createdCount}</td><td>${d.inProgressCount}</td><td>${d.completedCount}</td></tr>`).join('')}</tbody>
          </table>
        </div>
      </div>`;
  } else if (state.reportTab === 'summary') {
    const [{ report }, { departments }] = await Promise.all([api('/api/reports/summary'), api('/api/departments')]);
    panel.innerHTML = `
      <div class="card row between">
        <div class="row">
          <label class="field"><span>Start Date</span><input type="date" id="f-start" /></label>
          <label class="field"><span>End Date</span><input type="date" id="f-end" /></label>
          <label class="field"><span>Department</span><select id="f-dept"><option value="">All Departments</option>${departments.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></label>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="open-detailed-modal">View Detailed Tasks</button>
      </div>
      <div class="table-card">
        <div class="row between" style="margin-bottom:8px;">
          <strong>Grouped Summary (Archived &amp; Drafts Excluded)</strong>
          <span class="muted" style="font-size:12px;">Excluded: ${report.exclusions.excludedArchivedTasks} archived tasks · ${report.exclusions.excludedDraftEvents} draft events</span>
        </div>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Department</th><th>Total</th><th>Created</th><th>Active</th><th>Completed</th><th>Avg Progress</th></tr></thead>
            <tbody>
              ${report.departments.map((d) => `<tr><td>${esc(d.departmentName)}${d.departmentStatus === 'Inactive' ? ' (Inactive)' : ''}</td><td>${d.totalTasks}</td><td>${d.createdCount}</td><td>${d.activeCount}</td><td>${d.completedCount}</td><td>${d.avgProgress}%</td></tr>`).join('')}
              <tr><td><strong>Organization Total</strong></td><td><strong>${report.totals.totalTasks}</strong></td><td colspan="4"></td></tr>
            </tbody>
          </table>
        </div>
      </div>`;

    document.getElementById('open-detailed-modal').onclick = async () => {
      const qs = new URLSearchParams();
      const s = document.getElementById('f-start').value;
      const e = document.getElementById('f-end').value;
      const d = document.getElementById('f-dept').value;
      if (s) qs.set('startDate', s);
      if (e) qs.set('endDate', e);
      if (d) qs.set('departmentId', d);
      const det = await api(`/api/reports/detailed?${qs.toString()}`);
      openModal(`Detailed Task Records (${det.report.totalCount})`, `
        <table>
          <thead><tr><th>Title</th><th>Department</th><th>Context</th><th>Status</th><th>Priority</th><th>Created</th><th>Deadline</th><th>Assignee</th></tr></thead>
          <tbody>${det.report.rows.map((r) => `<tr><td>${esc(r.title)}</td><td>${esc(r.departmentName)}</td><td>${esc(r.context)}</td><td>${esc(r.status)}</td><td>${esc(r.priority)}</td><td>${esc(r.createdDate)}</td><td>${esc(r.deadline || '—')}</td><td>${esc(r.assigneeName)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">No matching rows.</td></tr>'}</tbody>
        </table>`);
    };
  } else if (state.reportTab === 'exceptions') {
    const loadExc = async (dateVal = '') => {
      const q = dateVal ? `?asOfDate=${encodeURIComponent(dateVal)}` : '';
      const { report } = await api(`/api/reports/exceptions${q}`);
      panel.innerHTML = `
        <div class="card row between">
          <div class="row">
            <label class="field"><span>Exception As-Of Date</span><input type="date" id="exc-date" value="${esc(report.asOfDate)}" /></label>
            <button type="button" class="btn btn-primary btn-sm" id="apply-exc-date">Apply Cutoff</button>
          </div>
          <span class="muted">Click any card to inspect rows in a modal</span>
        </div>
        <div class="grid-kpi">
          <div class="card clickable" id="card-overdue"><span class="muted">Overdue Incomplete Tasks</span><div class="kpi-value">${report.overdueTasks.length}</div><small class="muted">Click to inspect</small></div>
          <div class="card clickable" id="card-unassigned"><span class="muted">Unassigned High / Critical</span><div class="kpi-value">${report.unassignedPriorityTasks.length}</div><small class="muted">Click to inspect</small></div>
        </div>`;
      document.getElementById('apply-exc-date').onclick = () => loadExc(document.getElementById('exc-date').value);
      document.getElementById('card-overdue').onclick = () => {
        openModal(`Overdue Incomplete Tasks (${report.overdueTasks.length})`, `<table><thead><tr><th>Task</th><th>Department</th><th>Priority</th><th>Status</th><th>Deadline</th><th>Assignee</th></tr></thead><tbody>${report.overdueTasks.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.departmentName)}</td><td>${esc(t.priority)}</td><td>${esc(t.status)}</td><td>${esc(t.deadline)}</td><td>${esc(t.assigneeName)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">None overdue.</td></tr>'}</tbody></table>`);
      };
      document.getElementById('card-unassigned').onclick = () => {
        openModal(`Unassigned High / Critical Tasks (${report.unassignedPriorityTasks.length})`, `<table><thead><tr><th>Task</th><th>Department</th><th>Priority</th><th>Status</th><th>Deadline</th></tr></thead><tbody>${report.unassignedPriorityTasks.map((t) => `<tr><td>${esc(t.title)}</td><td>${esc(t.departmentName)}</td><td>${esc(t.priority)}</td><td>${esc(t.status)}</td><td>${esc(t.deadline || '—')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">None unassigned.</td></tr>'}</tbody></table>`);
      };
    };
    await loadExc();
  } else {
    const { report } = await api('/api/reports/datamart');
    const rec = report.reconciliation;
    const rawRows = report.rows || [];
    const quarters = [...new Set(rawRows.map((r) => `${r.year}-Q${r.quarter}`))].sort().reverse();
    const depts = [...new Map(rawRows.map((r) => [r.departmentId, r.departmentName])).entries()];

    let rows = rawRows.filter((r) => (!state.dmQuarter || `${r.year}-Q${r.quarter}` === state.dmQuarter) && (!state.dmDept || r.departmentId === state.dmDept));
    if (state.dmViewBy === 'quarter') {
      const grp = new Map();
      for (const r of rows) {
        const key = `${r.year}-Q${r.quarter}::${r.departmentId}`;
        if (!grp.has(key)) grp.set(key, { periodLabel: r.quarterLabel, quarterLabel: r.periodLabel, departmentName: r.departmentName, openCount: 0, completedCount: 0, overdueCount: 0, sumProg: 0, n: 0 });
        const g = grp.get(key);
        if (!g.quarterLabel.includes(r.periodLabel)) g.quarterLabel += `, ${r.periodLabel}`;
        g.openCount += Number(r.openCount);
        g.completedCount += Number(r.completedCount);
        g.overdueCount += Number(r.overdueCount);
        g.sumProg += Number(r.avgProgress);
        g.n += 1;
      }
      rows = [...grp.values()].map((g) => ({ ...g, avgProgress: Math.round(g.sumProg / Math.max(1, g.n)) }));
    }

    const badge = rec.reconciled
      ? `<span class="badge badge-ok" data-dm-reconciled="true">Reconciled (${rec.martTotalTaskCount} Tasks)</span>`
      : `<span class="badge badge-danger" data-dm-reconciled="false">Refresh Needed</span>`;

    panel.innerHTML = `
      <div class="card stack">
        <div class="row between">
          <div>
            <strong>Operations Data Mart</strong>
            <div class="muted" style="font-size:12.5px;">Monthly and quarterly department task performance synced with live operational records.</div>
          </div>
          <div class="row">
            ${badge}
            <button type="button" class="btn btn-sm" id="sync-history-btn">Sync History (${report.recentRuns.length})</button>
            ${report.canRefresh ? `<button type="button" class="btn btn-primary btn-sm" id="refresh-dm-btn">Refresh Data Mart</button>` : ''}
          </div>
        </div>
        <div class="row">
          <label class="field"><span>View By</span><select id="dm-view"><option value="month" ${state.dmViewBy === 'month' ? 'selected' : ''}>Monthly</option><option value="quarter" ${state.dmViewBy === 'quarter' ? 'selected' : ''}>Quarterly</option></select></label>
          <label class="field"><span>Quarter</span><select id="dm-q"><option value="">All Quarters</option>${quarters.map((q) => `<option value="${esc(q)}" ${state.dmQuarter === q ? 'selected' : ''}>${esc(q)}</option>`).join('')}</select></label>
          <label class="field"><span>Department</span><select id="dm-d"><option value="">All Departments</option>${depts.map(([id, nm]) => `<option value="${esc(id)}" ${state.dmDept === id ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select></label>
        </div>
      </div>
      <div class="table-card">
        <div class="table-scroll">
          <table>
            <thead><tr><th>Period</th><th>${state.dmViewBy === 'quarter' ? 'Months' : 'Quarter'}</th><th>Department</th><th>Open</th><th>Completed</th><th>Overdue</th><th>Completion</th><th>Avg Progress</th></tr></thead>
            <tbody>
              ${rows.map((r) => {
                const tot = Number(r.openCount) + Number(r.completedCount);
                const pct = tot > 0 ? Math.round((Number(r.completedCount) / tot) * 100) : 0;
                return `<tr><td><strong>${esc(r.periodLabel)}</strong></td><td>${esc(r.quarterLabel)}</td><td>${esc(r.departmentName)}</td><td>${r.openCount}</td><td>${r.completedCount}</td><td>${r.overdueCount}</td><td><span class="progress-bar"><span class="progress-fill" style="width:${pct}%"></span></span>${pct}%</td><td>${r.avgProgress}%</td></tr>`;
              }).join('') || '<tr><td colspan="8" class="muted">No Data Mart records match filters.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    document.getElementById('dm-view').onchange = (e) => { state.dmViewBy = e.target.value; renderReports(root); };
    document.getElementById('dm-q').onchange = (e) => { state.dmQuarter = e.target.value; renderReports(root); };
    document.getElementById('dm-d').onchange = (e) => { state.dmDept = e.target.value; renderReports(root); };
    document.getElementById('sync-history-btn').onclick = () => {
      openModal(`Data Mart Sync History (${report.recentRuns.length})`, `<table><thead><tr><th>Synced At</th><th>Run By</th><th>Live Tasks</th><th>Mart Tasks</th><th>Status</th></tr></thead><tbody>${report.recentRuns.map((r) => `<tr><td>${esc(fmtDate(r.completedAt))}</td><td>${esc(r.triggeredByName)}</td><td>${r.sourceTaskCount}</td><td>${r.martTaskCount}</td><td><span class="badge ${r.reconciled ? 'badge-ok' : 'badge-danger'}">${r.reconciled ? 'Reconciled' : 'Drift'}</span></td></tr>`).join('')}</tbody></table>`);
    };
    document.getElementById('refresh-dm-btn')?.addEventListener('click', async () => {
      try { await api('/api/reports/datamart/refresh', { method: 'POST', body: {} }); toast('Data Mart refreshed and reconciled.'); renderReports(root); } catch (err) { toast(err.message); }
    });
  }
}

async function renderAudit(root) {
  const { entries, pagination } = await api(`/api/reports/audit-log?page=${state.auditPage}&pageSize=12`);
  root.innerHTML = `
    <div class="table-card">
      <div class="row between" style="margin-bottom:8px;">
        <span class="muted">Page ${pagination.page} of ${pagination.totalPages} (${pagination.total} entries) · Click any row for details</span>
        <div class="row">
          <button type="button" class="btn btn-sm" id="audit-prev" ${pagination.page <= 1 ? 'disabled' : ''}>Prev</button>
          <button type="button" class="btn btn-sm" id="audit-next" ${pagination.page >= pagination.totalPages ? 'disabled' : ''}>Next</button>
        </div>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>When</th><th>Actor</th><th>Role</th><th>Action</th><th>Target</th></tr></thead>
          <tbody>
            ${entries.map((a, idx) => `<tr class="clickable" data-aidx="${idx}"><td>${esc(fmtDate(a.occurredAt))}</td><td>${esc(a.actorName)}</td><td>${esc(a.actorRole)}</td><td><strong>${esc(a.action)}</strong></td><td>${esc(a.referenceType)} · ${esc(a.referenceId)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  document.getElementById('audit-prev').onclick = () => { state.auditPage--; renderAudit(root); };
  document.getElementById('audit-next').onclick = () => { state.auditPage++; renderAudit(root); };
  root.querySelectorAll('[data-aidx]').forEach((tr) => {
    tr.onclick = () => {
      const a = entries[Number(tr.dataset.aidx)];
      openModal(a.action, `<div class="stack"><p><strong>Actor:</strong> ${esc(a.actorName)} (${esc(a.actorRole)})</p><p><strong>Target:</strong> ${esc(a.referenceType)} · ${esc(a.referenceId)}</p><p><strong>Occurred At:</strong> ${esc(fmtDate(a.occurredAt))}</p><pre style="background:var(--surface-alt);padding:12px;border-radius:8px;overflow:auto;">${esc(JSON.stringify(a.details || {}, null, 2))}</pre></div>`);
    };
  });
}

// Theme + Auth events
document.getElementById('theme-toggle').onclick = () => {
  const html = document.documentElement;
  const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
  html.dataset.theme = next;
  document.getElementById('theme-toggle').textContent = next === 'dark' ? 'Light Theme' : 'Dark Theme';
};

document.querySelectorAll('[data-fill]').forEach((chip) => {
  chip.onclick = () => {
    const f = document.getElementById('login-form');
    f.email.value = chip.dataset.fill;
    f.password.value = chip.dataset.pass;
  };
});

document.getElementById('login-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const errEl = document.getElementById('login-error');
  errEl.hidden = true;
  const body = Object.fromEntries(new FormData(ev.target));
  try {
    const res = await api('/api/auth/login', { method: 'POST', body });
    state.user = res.user;
    state.page = 'dashboard';
    renderShell();
    await loadPage();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
};

document.getElementById('logout-btn').onclick = async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  renderShell();
};

(async function bootstrap() {
  try {
    const res = await api('/api/auth/me');
    state.user = res.user;
  } catch {
    state.user = null;
  }
  renderShell();
  if (state.user) await loadPage();
})();
