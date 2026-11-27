const projectId = new URLSearchParams(window.location.search).get('id');
const $ = (selector) => document.querySelector(selector);
const pageMessage = $('#page-message');

const FILE_TYPES = {
  pdf: 'application/pdf',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const MAX_FILE_BYTES = 20 * 1024 * 1024;

let project = null;
let milestones = [];
let selectedMilestoneId = null;
let supervisors = null;

const isStudent = currentUser.role === 'student';
const isAdmin = currentUser.role === 'admin';

async function loadProject() {
  if (!/^[1-9][0-9]*$/.test(projectId || '')) {
    showMessage(pageMessage, 'This page needs a project id. Open it from the projects list.', 'error');
    return;
  }
  try {
    project = await apiRequest(`/projects/${projectId}`);
  } catch (error) {
    showMessage(pageMessage, error.status === 404 ? 'Project not found, or you cannot see it.' : error.message, 'error');
    return;
  }
  if (pageMessage.dataset.kind === 'error') showMessage(pageMessage, '');
  document.title = `${project.title} | Graduation Project Tracker`;
  $('#head').hidden = false;
  $('#detail-grid').hidden = false;
  renderHead();
  renderTeam();
  renderSupervision();
  await renderEdit();
  await renderAdmin();
  loadRepo();
  if (project.supervisionStatus === 'accepted') {
    loadMilestones();
    loadRisk();
  } else {
    $('#milestones-hint').textContent = 'Milestones open once the supervisor accepts the project.';
    $('#timeline').replaceChildren();
    $('#milestone-detail').replaceChildren();
  }
}

function isMember() {
  return isStudent && project.members.some((m) => m.id === currentUser.id);
}

function isProjectSupervisor() {
  return currentUser.role === 'supervisor' && project.supervisorId === currentUser.id;
}

function renderHead() {
  $('#project-title').textContent = project.title;
  const status = $('#project-status');
  status.textContent = PROJECT_STATUS[project.supervisionStatus];
  status.className = `status is-${project.supervisionStatus}`;
  const meta = $('#project-meta');
  meta.replaceChildren(el('span', project.teamName), el('span', `Supervised by ${project.supervisorName}`),
    el('span', `${project.memberCount} member${project.memberCount === 1 ? '' : 's'}`), el('span', `Registered ${formatDate(project.createdAt)}`));
  $('#project-description').textContent = project.description;

  const notice = $('#project-notice');
  notice.hidden = true;
  if (project.supervisionStatus === 'declined') {
    notice.hidden = false;
    notice.textContent = `Declined on ${formatDate(project.supervisionDecidedAt)}: "${project.supervisionNote || 'no reason given'}". Choose another supervisor in the details form to ask again.`;
  } else if (project.supervisionStatus === 'accepted' && project.supervisionNote) {
    notice.hidden = false;
    notice.textContent = `Supervisor's note: "${project.supervisionNote}"`;
  }
}

function renderTeam() {
  const list = $('#members-list');
  list.replaceChildren();
  project.members.forEach((m) => {
    const item = el('li');
    item.append(el('strong', m.name), el('span', m.email, 'meta-line'));
    list.append(item);
  });

  const canManage = isMember() && project.editable;
  $('#invite-area').hidden = !canManage;
  if (!canManage) return;

  const invitations = $('#invitations-list');
  invitations.replaceChildren();
  (project.invitations || []).filter((i) => i.status === 'pending').forEach((inv) => {
    const item = el('li', undefined, 'row-card');
    const text = el('div');
    text.append(el('span', inv.email), el('span', `pending, expires ${formatDate(inv.expiresAt)}`, 'meta-line'));
    item.append(text, actionButton('Cancel', async () => {
      try {
        await apiRequest(`/projects/${project.id}/invitations/${inv.id}`, { method: 'DELETE' });
        showMessage($('#team-message'), `Invitation to ${inv.email} cancelled.`, 'success');
        await loadProject();
      } catch (error) {
        showMessage($('#team-message'), error.message, 'error');
      }
    }, 'ghost'));
    invitations.append(item);
  });
}

$('#invite-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = $('#invite-email').value.trim();
  if (!email.includes('@')) return showMessage($('#team-message'), 'Enter the student\'s email address.', 'error');
  try {
    await apiRequest(`/projects/${project.id}/invitations`, { method: 'POST', body: { email } });
    $('#invite-email').value = '';
    showMessage($('#team-message'), `Invitation sent to ${email}. They will see it when they log in.`, 'success');
    await loadProject();
  } catch (error) {
    showMessage($('#team-message'), error.message, 'error');
  }
});

$('#leave-button').addEventListener('click', async () => {
  if (!window.confirm('Leave this team? You will need a new invitation to join again.')) return;
  try {
    await apiRequest(`/projects/${project.id}/members/me`, { method: 'DELETE' });
    window.location.href = 'projects.html';
  } catch (error) {
    showMessage($('#team-message'), error.message, 'error');
  }
});

function renderSupervision() {
  $('#supervision-panel').hidden = !(isProjectSupervisor() && project.supervisionStatus === 'pending');
}

$('#supervision-form').addEventListener('click', async (event) => {
  const decision = event.target.dataset && event.target.dataset.decision;
  if (!decision) return;
  const note = $('#supervision-note').value.trim();
  const message = $('#supervision-message');
  if (decision === 'declined' && note.length < 5) return showMessage(message, 'Write a short reason (at least 5 characters) so the team knows why.', 'error');
  event.target.disabled = true;
  try {
    const body = note ? { decision, note } : { decision };
    await apiRequest(`/projects/${project.id}/supervision`, { method: 'PATCH', body });
    showMessage(pageMessage, decision === 'accepted' ? 'Project accepted. The milestones are open.' : 'Project declined. The team can choose another supervisor.', 'success');
    await loadProject();
  } catch (error) {
    showMessage(message, error.message, 'error');
  } finally {
    event.target.disabled = false;
  }
});

async function getSupervisors() {
  if (!supervisors) supervisors = await apiRequest('/supervisors');
  return supervisors;
}

function fillSupervisorSelect(select, selectedId) {
  select.replaceChildren();
  supervisors.forEach((s) => {
    const option = el('option', s.name);
    option.value = String(s.id);
    if (s.id === selectedId) option.selected = true;
    select.append(option);
  });
}

async function renderEdit() {
  const panel = $('#edit-panel');
  panel.hidden = !(isMember() && project.editable);
  if (panel.hidden) return;
  const form = $('#edit-form');
  form.title.value = project.title;
  form.description.value = project.description;
  form.teamName.value = project.teamName;
  form.repoUrl.value = project.repoUrl || '';
  try {
    await getSupervisors();
    fillSupervisorSelect(form.supervisorId, project.supervisorId);
  } catch (error) {
    showMessage($('#edit-message'), `Could not load supervisors: ${error.message}`, 'error');
  }
}

$('#edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const body = {
    title: form.title.value.trim(),
    description: form.description.value.trim(),
    teamName: form.teamName.value.trim(),
    supervisorId: Number(form.supervisorId.value)
  };
  const repoUrl = form.repoUrl.value.trim();
  body.repoUrl = repoUrl || null;
  if (body.title.length < 3 || body.description.length < 10 || body.teamName.length < 2) {
    return showMessage($('#edit-message'), 'Fill in the title (3+), description (10+) and team name (2+).', 'error');
  }
  try {
    await apiRequest(`/projects/${project.id}`, { method: 'PUT', body });
    showMessage($('#edit-message'), 'Saved.', 'success');
    await loadProject();
  } catch (error) {
    showMessage($('#edit-message'), error.message, 'error');
  }
});

async function renderAdmin() {
  $('#admin-panel').hidden = !isAdmin;
  if (!isAdmin) return;
  try {
    await getSupervisors();
    fillSupervisorSelect($('#reassign-supervisor'), project.supervisorId);
  } catch (error) {
    showMessage($('#admin-message'), error.message, 'error');
  }
}

$('#reassign-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await apiRequest(`/projects/${project.id}/supervisor`, { method: 'PATCH', body: { supervisorId: Number($('#reassign-supervisor').value) } });
    showMessage($('#admin-message'), 'Supervisor changed.', 'success');
    await loadProject();
  } catch (error) {
    showMessage($('#admin-message'), error.message, 'error');
  }
});

async function loadRepo(refresh = false) {
  const body = $('#repo-body');
  const button = $('#repo-refresh');
  try {
    const activity = await apiRequest(`/projects/${project.id}/repo-activity${refresh ? '?refresh=1' : ''}`);
    body.replaceChildren();
    button.hidden = activity.status === 'none';
    if (activity.status === 'none') {
      body.append(el('p', 'No repository linked.', 'hint'));
      return;
    }
    body.append(safeLink(activity.repoUrl, activity.repoUrl.replace('https://github.com/', '')));
    if (activity.status === 'ok') {
      body.append(
        el('p', `${activity.commitsLast14Days} commit${activity.commitsLast14Days === 1 ? '' : 's'} in the last 14 days`, 'big-number'),
        el('p', activity.lastCommitAt ? `Last commit ${formatDateTime(activity.lastCommitAt)}` : 'No commits yet', 'meta-line'));
    } else {
      body.append(el('p', activity.status === 'private_or_missing' ? 'Activity unknown' : 'GitHub not reachable', 'big-number muted'),
        el('p', activity.message || '', 'hint'));
    }
    body.append(el('p', `Checked ${formatDateTime(activity.checkedAt)}${activity.cached ? ' (saved result)' : ''}`, 'meta-line'));
  } catch (error) {
    body.replaceChildren(el('p', error.message, 'message'));
  }
}
$('#repo-refresh').addEventListener('click', () => loadRepo(true));

async function loadMilestones() {
  try {
    const result = await apiRequest(`/milestones?projectId=${project.id}`);
    milestones = result.milestones;
  } catch (error) {
    showMessage(pageMessage, `Could not load milestones: ${error.message}`, 'error');
    return;
  }
  $('#milestones-hint').textContent = 'Each milestone opens when the previous one is approved. Select one to see its submissions and reviews.';
  if (!selectedMilestoneId || !milestones.some((m) => m.id === selectedMilestoneId)) {
    const current = milestones.find((m) => m.status !== 'approved') || milestones[milestones.length - 1];
    selectedMilestoneId = current ? current.id : null;
  }
  renderTimeline();
  if (selectedMilestoneId) loadMilestone(selectedMilestoneId);
}

function renderTimeline() {
  const list = $('#timeline');
  list.replaceChildren();
  milestones.forEach((m) => {
    const item = el('li', undefined, `stop is-${m.status}${m.overdue ? ' is-overdue' : ''}${m.id === selectedMilestoneId ? ' is-selected' : ''}`);
    const button = el('button', undefined, 'stop-button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(m.id === selectedMilestoneId));
    button.append(el('span', MILESTONE_NAMES[m.type], 'stop-name'), el('span', MILESTONE_STATUS[m.status], 'stop-status'),
      el('span', m.dueDate ? `Due ${formatDate(m.dueDate)}` : 'No deadline yet', 'stop-due'));
    if (m.overdue) button.append(el('span', 'Overdue', 'flag is-bad'));
    else if (m.late) button.append(el('span', 'Submitted late', 'flag is-warn'));
    button.addEventListener('click', () => {
      selectedMilestoneId = m.id;
      renderTimeline();
      loadMilestone(m.id);
    });
    item.append(button);
    list.append(item);
  });
}

async function loadMilestone(id) {
  const box = $('#milestone-detail');
  try {
    const [milestone, history] = await Promise.all([
      apiRequest(`/milestones/${id}`),
      apiRequest(`/reviews?milestoneId=${id}`)
    ]);
    renderMilestone(milestone, history);
  } catch (error) {
    box.replaceChildren(el('p', error.message, 'message'));
  }
}

function section(title) {
  const wrap = el('section', undefined, 'sub');
  wrap.append(el('h3', title));
  return wrap;
}

function renderMilestone(m, history) {
  const box = $('#milestone-detail');
  box.replaceChildren();
  const message = el('p', '', 'message');
  message.setAttribute('aria-live', 'polite');

  const head = el('div', undefined, 'project-head');
  head.append(el('h3', MILESTONE_NAMES[m.type], 'milestone-title'), badge(MILESTONE_STATUS[m.status], m.status));
  box.append(head);
  const facts = [m.dueDate ? `Due ${formatDateTime(m.dueDate)}` : 'No deadline set yet'];
  if (m.overdue) facts.push('overdue');
  if (m.submittedAt && m.status !== 'not_started') facts.push(`submitted ${formatDateTime(m.submittedAt)}${m.late ? ' (late)' : ''}`);
  if (m.approvedAt) facts.push(`approved ${formatDateTime(m.approvedAt)}`);
  if (history.blockingIssues) facts.push(`${history.blockingIssues} open issue${history.blockingIssues === 1 ? '' : 's'}`);
  box.append(el('p', facts.join(' · '), 'meta-line'), message);

  if (isStudent && m.canSubmit) box.append(submitForm(m, message));
  if (isStudent && !m.canSubmit && m.status === 'not_started') {
    box.append(el('p', 'Opens when the previous milestone is approved.', 'hint'));
  }
  if (isStudent && m.canWithdraw) {
    box.append(actionButton('Withdraw submission (before review)', async () => {
      if (!window.confirm('Withdraw the latest submission? The supervisor will not review it.')) return;
      try {
        await apiRequest(`/milestones/${m.id}/submissions/latest`, { method: 'DELETE' });
        await loadMilestones();
      } catch (error) {
        showMessage(message, error.message, 'error');
      }
    }, 'ghost'));
  }
  if (isProjectSupervisor() && m.status === 'submitted') box.append(decisionForm(m, history, message));

  box.append(issuesSection(m, history, message), submissionsSection(m, message), reviewsSection(history));
}

async function uploadFile(milestoneId, file) {
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  const contentType = FILE_TYPES[extension];
  if (!contentType) throw new Error('Only PDF, ZIP, DOCX and PPTX files are accepted.');
  if (file.size > MAX_FILE_BYTES) throw new Error('Files must be at most 20 MB.');
  const ticket = await apiRequest(`/milestones/${milestoneId}/upload-url`, {
    method: 'POST', body: { fileName: file.name, contentType, size: file.size }
  });
  let put;
  try {
    put = await fetch(ticket.uploadUrl, { method: 'PUT', headers: ticket.headers, body: file });
  } catch {
    throw new Error('The file could not be sent to storage. Check your connection and try again.');
  }
  if (!put.ok) throw new Error(`Storage refused the file (${put.status}). Try again.`);
  return ticket.fileKey;
}

function submitForm(m, message) {
  const form = el('form', undefined, 'sub submit-form');
  form.noValidate = true;
  form.append(el('h3', m.status === 'changes_requested' ? 'Submit the corrected version' : 'Submit this milestone'));
  const linkLabel = el('label', 'Link to your work');
  linkLabel.append(el('span', 'https:// e.g. Google Drive or GitHub', 'label-note'));
  const link = el('input'); link.type = 'url'; link.maxLength = 500; link.placeholder = 'https://';
  const fileLabel = el('label', 'Or upload a file');
  fileLabel.append(el('span', 'PDF, ZIP, DOCX or PPTX, up to 20 MB', 'label-note'));
  const file = el('input'); file.type = 'file'; file.accept = '.pdf,.zip,.docx,.pptx';
  const notesLabel = el('label', 'Notes for the supervisor');
  notesLabel.append(el('span', 'optional', 'label-note'));
  const notes = el('textarea'); notes.maxLength = 1000; notes.className = 'short';
  const button = el('button', 'Submit'); button.type = 'submit';
  [link, file, notes].forEach((input, i) => { input.id = `submit-${i}-${m.id}`; });
  linkLabel.htmlFor = link.id; fileLabel.htmlFor = file.id; notesLabel.htmlFor = notes.id;
  form.append(linkLabel, link, fileLabel, file, notesLabel, notes, button);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const linkUrl = link.value.trim();
    const chosen = file.files[0];
    if (!linkUrl && !chosen) return showMessage(message, 'Add a link or choose a file.', 'error');
    if (linkUrl && !linkUrl.startsWith('https://')) return showMessage(message, 'The link must start with https://', 'error');
    button.disabled = true;
    try {
      const body = {};
      if (linkUrl) body.linkUrl = linkUrl;
      if (notes.value.trim()) body.notes = notes.value.trim();
      if (chosen) {
        showMessage(message, 'Uploading the file...', 'info');
        body.fileKey = await uploadFile(m.id, chosen);
        body.fileName = chosen.name;
      }
      showMessage(message, 'Saving the submission...', 'info');
      const saved = await apiRequest(`/milestones/${m.id}/submissions`, { method: 'POST', body });
      showMessage(pageMessage, `Version ${saved.version} submitted${saved.late ? ' after the deadline (marked late)' : ''}. Your supervisor was notified.`, 'success');
      await loadMilestones();
    } catch (error) {
      showMessage(message, error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

function submissionsSection(m, message) {
  const wrap = section('Submissions');
  if (m.submissions.length === 0) {
    wrap.append(el('p', 'Nothing submitted yet.', 'empty small'));
    return wrap;
  }
  const list = el('ol', undefined, 'history');
  m.submissions.forEach((s) => {
    const item = el('li', undefined, s.withdrawnAt ? 'is-withdrawn' : '');
    const top = el('p');
    top.append(el('strong', `Version ${s.version}`), el('span', ` by ${s.submittedByName}, ${formatDateTime(s.submittedAt)}`));
    if (s.late) top.append(el('span', 'late', 'flag is-warn'));
    if (s.withdrawnAt) top.append(el('span', 'withdrawn', 'flag'));
    item.append(top);
    if (s.linkUrl) item.append(safeLink(s.linkUrl));
    if (s.hasFile) {
      item.append(actionButton(`Download ${s.fileName}`, async () => {
        try {
          const { downloadUrl } = await apiRequest(`/submissions/${s.id}/download`);
          const a = el('a'); a.href = downloadUrl; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
        } catch (error) {
          showMessage(message, error.message, 'error');
        }
      }, 'ghost small'));
    }
    if (s.notes) item.append(el('p', s.notes, 'quote'));
    list.append(item);
  });
  wrap.append(list);
  return wrap;
}

function decisionForm(m, history, message) {
  const form = el('form', undefined, 'sub decision-form');
  form.noValidate = true;
  form.append(el('h3', 'Your review'));
  if (history.blockingIssues) {
    form.append(el('p', `Approval is blocked until the ${history.blockingIssues} open issue(s) below are resolved.`, 'notice'));
  }
  const label = el('label', 'Comment to the team');
  label.append(el('span', 'required when requesting changes', 'label-note'));
  const comment = el('textarea'); comment.maxLength = 2000; comment.id = `comment-${m.id}`; label.htmlFor = comment.id;
  const row = el('div', undefined, 'button-row');
  const decide = (decision) => async () => {
    const text = comment.value.trim();
    if (decision === 'changes_requested' && text.length < 5) return showMessage(message, 'Explain what must change (at least 5 characters).', 'error');
    try {
      await apiRequest('/reviews', { method: 'POST', body: text ? { milestoneId: m.id, decision, comment: text } : { milestoneId: m.id, decision } });
      showMessage(pageMessage, decision === 'approved' ? `${MILESTONE_NAMES[m.type]} approved. The team was notified.` : 'Changes requested. The team was notified.', 'success');
      await loadMilestones();
      loadRisk();
    } catch (error) {
      showMessage(message, error.message, 'error');
    }
  };
  const approve = actionButton('Approve', decide('approved'), '');
  approve.disabled = history.blockingIssues > 0;
  row.append(approve, actionButton('Request changes', decide('changes_requested')));
  form.append(label, comment, row);
  return form;
}

function issuesSection(m, history, message) {
  const wrap = section('Review issues');
  const open = ['submitted', 'changes_requested'].includes(m.status);
  if (history.issues.length === 0) wrap.append(el('p', 'No issues raised.', 'empty small'));

  const list = el('ul', undefined, 'issues');
  history.issues.forEach((issue) => {
    const item = el('li', undefined, `issue is-${issue.status}`);
    const top = el('div', undefined, 'project-head');
    top.append(el('strong', issue.title), badge(ISSUE_STATUS[issue.status], issue.status === 'resolved' ? 'accepted' : issue.status === 'open' ? 'declined' : 'pending'));
    item.append(top);
    if (issue.detail) item.append(el('p', issue.detail));
    item.append(el('p', `Raised by ${issue.raisedByName}, ${formatDate(issue.createdAt)}`, 'meta-line'));
    if (issue.responseNote) item.append(el('p', `Team: ${issue.responseNote}${issue.addressedByName ? ` (${issue.addressedByName})` : ''}`, 'quote'));

    const move = async (action, note) => {
      try {
        await apiRequest(`/issues/${issue.id}`, { method: 'PATCH', body: note ? { action, note } : { action } });
        await loadMilestone(m.id);
      } catch (error) {
        showMessage(message, error.message, 'error');
      }
    };
    if (m.status !== 'approved') {
      if (isStudent && issue.status === 'open') {
        const form = el('form', undefined, 'inline-form');
        const note = el('input'); note.placeholder = 'What did you change?'; note.maxLength = 1000; note.setAttribute('aria-label', 'What did you change?');
        const b = el('button', 'Mark addressed', 'secondary'); b.type = 'submit';
        form.append(note, b);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          if (note.value.trim().length < 3) return showMessage(message, 'Say briefly what you changed.', 'error');
          move('addressed', note.value.trim());
        });
        item.append(form);
      }
      if (isProjectSupervisor()) {
        const row = el('div', undefined, 'button-row');
        if (issue.status !== 'resolved') row.append(actionButton('Resolve', () => move('resolve'), 'secondary small'));
        if (issue.status !== 'open') row.append(actionButton('Reopen', () => move('reopen'), 'ghost small'));
        item.append(row);
      }
    }
    list.append(item);
  });
  wrap.append(list);

  if (isProjectSupervisor() && open) {
    const form = el('form', undefined, 'raise-form');
    form.noValidate = true;
    const title = el('input'); title.placeholder = 'Issue, e.g. "Test plan missing"'; title.maxLength = 120; title.setAttribute('aria-label', 'Issue title');
    const detail = el('textarea'); detail.placeholder = 'Details (optional)'; detail.maxLength = 1000; detail.className = 'short'; detail.setAttribute('aria-label', 'Issue details');
    const b = el('button', 'Raise issue', 'secondary'); b.type = 'submit';
    form.append(title, detail, b);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (title.value.trim().length < 3) return showMessage(message, 'Give the issue a short title.', 'error');
      try {
        const body = { milestoneId: m.id, title: title.value.trim() };
        if (detail.value.trim()) body.detail = detail.value.trim();
        await apiRequest('/issues', { method: 'POST', body });
        await loadMilestone(m.id);
      } catch (error) {
        showMessage(message, error.message, 'error');
      }
    });
    wrap.append(form);
  }
  return wrap;
}

function reviewsSection(history) {
  const wrap = section('Review history');
  if (history.reviews.length === 0) {
    wrap.append(el('p', 'No reviews yet.', 'empty small'));
    return wrap;
  }
  const list = el('ol', undefined, 'history');
  history.reviews.forEach((r) => {
    const item = el('li');
    const top = el('p');
    top.append(badge(r.decision === 'approved' ? 'Approved' : 'Changes requested', r.decision === 'approved' ? 'accepted' : 'declined'),
      el('span', ` ${r.reviewerName}, ${formatDateTime(r.createdAt)}${r.submissionVersion ? `, on version ${r.submissionVersion}` : ''}`));
    item.append(top);
    if (r.comment) item.append(el('p', r.comment, 'quote'));
    list.append(item);
  });
  wrap.append(list);
  return wrap;
}

async function loadRisk() {
  const panel = $('#risk-panel');
  try {
    const result = await apiRequest(`/reports/risk/history?projectId=${project.id}`);
    panel.hidden = false;
    const current = $('#risk-current');
    current.replaceChildren();
    if (result.current) {
      current.append(badge(RISK_LABELS[result.current.level], `risk-${result.current.level}`),
        el('p', `${result.current.approvedMilestones} of 4 milestones approved${result.current.nextMilestone ? `. Next: ${MILESTONE_NAMES[result.current.nextMilestone]}` : ''}`, 'meta-line'));
      const reasons = el('ul', undefined, 'reasons');
      (result.current.reasons.length ? result.current.reasons : ['On track']).forEach((r) => reasons.append(el('li', r)));
      current.append(reasons);
    }
    const historyList = $('#risk-history');
    historyList.replaceChildren();
    result.snapshots.slice(-30).forEach((s) => {
      const dot = el('li', undefined, `risk-dot is-${s.level}`);
      dot.title = `${s.snapshotDate}: ${RISK_LABELS[s.level]} (score ${s.score})`;
      historyList.append(dot);
    });
    $('#risk-note').textContent = result.historyEnabled
      ? `Daily history: ${result.snapshots.length} day(s) saved.`
      : 'Daily history is saved on the cloud deployment only.';
  } catch {
    panel.hidden = true;
  }
}

loadProject();
