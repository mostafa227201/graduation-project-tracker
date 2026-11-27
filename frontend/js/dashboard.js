const $ = (selector) => document.querySelector(selector);

if (currentUser.role === 'student') {
  window.location.href = 'projects.html';
  throw new Error('Students use the project page');
}
const isAdmin = currentUser.role === 'admin';
$('#risk-heading').textContent = isAdmin ? 'Progress of all projects' : 'Progress of your projects';
document.querySelectorAll('.admin-only').forEach((node) => { node.hidden = !isAdmin; });
$('#snapshot-button').hidden = !isAdmin;

async function loadRisk() {
  const params = new URLSearchParams();
  if ($('#risk-level').value) params.set('level', $('#risk-level').value);
  if ($('#risk-behind').value) params.set('behind', $('#risk-behind').value);
  const message = $('#risk-message');
  showMessage(message, 'Loading...', 'info');
  try {
    const report = await apiRequest(`/reports/risk${params.toString() ? `?${params}` : ''}`);
    showMessage(message, '');
    $('#risk-totals').textContent = `${report.totals.projects} project(s) · ${report.totals.behindSchedule} behind schedule · ${report.totals.high} high risk`;
    const table = $('#risk-table');
    const body = table.querySelector('tbody');
    body.replaceChildren();
    table.hidden = report.projects.length === 0;
    if (report.projects.length === 0) showMessage(message, 'No accepted projects match.', 'info');
    report.projects.forEach((p) => {
      const row = el('tr', undefined, `risk-row is-${p.level}`);
      const name = el('td');
      const link = el('a', p.title);
      link.href = `project.html?id=${encodeURIComponent(p.projectId)}`;
      name.append(link, el('span', isAdmin ? `${p.teamName} · ${p.supervisorName}` : p.teamName, 'meta-line'));
      const risk = el('td');
      risk.append(badge(RISK_LABELS[p.level], `risk-${p.level}`));
      if (p.behindSchedule) risk.append(el('span', 'Behind schedule', 'flag is-bad'));
      const next = el('td', p.nextMilestone ? `${MILESTONE_NAMES[p.nextMilestone]}${p.nextDueDate ? `, due ${formatDate(p.nextDueDate)}` : ''}` : 'All done');
      const why = el('td');
      const list = el('ul', undefined, 'reasons');
      (p.reasons.length ? p.reasons : ['On track']).forEach((r) => list.append(el('li', r)));
      why.append(list);
      row.append(name, risk, el('td', `${p.approvedMilestones} / 4`), next, why);
      body.append(row);
    });
  } catch (error) {
    showMessage(message, error.message, 'error');
  }
}

$('#risk-filter').addEventListener('submit', (event) => {
  event.preventDefault();
  loadRisk();
});

$('#snapshot-button').addEventListener('click', async (event) => {
  event.target.disabled = true;
  try {
    const result = await apiRequest('/reports/risk/snapshot', { method: 'POST' });
    showMessage($('#risk-message'), `Snapshot for ${result.date}: ${result.saved} project(s) saved, ${result.alerts} high-risk alert(s) sent.`, 'success');
  } catch (error) {
    showMessage($('#risk-message'), error.message, 'error');
  } finally {
    event.target.disabled = false;
  }
});

const TYPES = ['proposal', 'prototype', 'report', 'defense'];

function toLocalInput(iso) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

async function loadDeadlines(year) {
  const form = $('#deadline-form');
  try {
    const result = await apiRequest(`/milestone-deadlines${year ? `?year=${encodeURIComponent(year)}` : ''}`);
    form.year.value = result.academicYear;
    TYPES.forEach((type) => { form[type].value = ''; });
    result.deadlines.forEach((d) => { form[d.type].value = toLocalInput(d.dueDate); });
    if (result.deadlines.length === 0) showMessage($('#deadline-message'), `No deadlines set for ${result.academicYear} yet.`, 'info');
  } catch (error) {
    showMessage($('#deadline-message'), error.message, 'error');
  }
}

$('#deadline-year').addEventListener('change', (event) => {
  if (/^[0-9]{4}-[0-9]{2}$/.test(event.target.value)) loadDeadlines(event.target.value);
});

$('#deadline-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const year = form.year.value.trim();
  if (!/^[0-9]{4}-[0-9]{2}$/.test(year)) return showMessage($('#deadline-message'), 'Enter the academic year, for example 2026-27.', 'error');
  const body = {};
  for (const type of TYPES) {
    if (!form[type].value) return showMessage($('#deadline-message'), `Choose the ${type} deadline.`, 'error');
    body[type] = new Date(form[type].value).toISOString();
  }
  try {
    await apiRequest(`/milestone-deadlines/${encodeURIComponent(year)}`, { method: 'PUT', body });
    showMessage($('#deadline-message'), 'Deadlines saved. Overdue flags and risk use them straight away.', 'success');
    loadRisk();
  } catch (error) {
    showMessage($('#deadline-message'), error.message, 'error');
  }
});

async function loadUsers() {
  const form = $('#user-filter');
  const params = new URLSearchParams();
  ['search', 'role', 'active'].forEach((name) => { if (form[name].value.trim()) params.set(name, form[name].value.trim()); });
  try {
    const users = await apiRequest(`/users${params.toString() ? `?${params}` : ''}`);
    const body = $('#user-table tbody');
    body.replaceChildren();
    users.forEach((u) => {
      const row = el('tr', undefined, u.active ? '' : 'is-disabled');
      const project = el('td');
      if (u.projectId) {
        const link = el('a', `#${u.projectId}`);
        link.href = `project.html?id=${encodeURIComponent(u.projectId)}`;
        project.append(link);
      }
      const account = el('td');
      account.append(el('span', u.active ? 'Active ' : 'Disabled ', 'meta-line'));
      if (u.id !== currentUser.id) {
        account.append(actionButton(u.active ? 'Disable' : 'Enable', async () => {
          if (u.active && !window.confirm(`Disable ${u.name}? They are logged out and cannot log in until enabled again.`)) return;
          try {
            await apiRequest(`/users/${u.id}/status`, { method: 'PATCH', body: { active: !u.active } });
            showMessage($('#user-message'), `${u.name} ${u.active ? 'disabled' : 'enabled'}.`, 'success');
            loadUsers();
          } catch (error) {
            showMessage($('#user-message'), error.message, 'error');
          }
        }, u.active ? 'ghost small danger' : 'secondary small'));
      }
      row.append(el('td', u.name), el('td', u.email), el('td', ROLE_LABELS[u.role]), project, account);
      body.append(row);
    });
    if (users.length === 0) showMessage($('#user-message'), 'No users match.', 'info');
  } catch (error) {
    showMessage($('#user-message'), error.message, 'error');
  }
}

$('#user-filter').addEventListener('submit', (event) => {
  event.preventDefault();
  loadUsers();
});

$('#staff-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const body = { name: form.name.value.trim(), email: form.email.value.trim(), password: form.password.value, role: form.role.value };
  if (body.name.length < 2 || !body.email.includes('@') || body.password.length < 8) {
    return showMessage($('#staff-message'), 'Fill in a name, a valid email and a password of 8+ characters.', 'error');
  }
  try {
    await apiRequest('/users', { method: 'POST', body });
    form.reset();
    showMessage($('#staff-message'), `${ROLE_LABELS[body.role]} account created for ${body.email}.`, 'success');
    loadUsers();
  } catch (error) {
    showMessage($('#staff-message'), error.message, 'error');
  }
});

loadRisk();
if (isAdmin) {
  loadDeadlines();
  loadUsers();
}
