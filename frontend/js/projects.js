const user = currentUser;

const registerPanel = document.querySelector('#register-panel');
const projectForm = document.querySelector('#project-form');
const projectMessage = document.querySelector('#project-message');
const supervisorSelect = document.querySelector('#supervisor');
const filterForm = document.querySelector('#filter-form');
const listHeading = document.querySelector('#list-heading');
const listMessage = document.querySelector('#list-message');
const projectsList = document.querySelector('#projects-list');

const invitationsPanel = document.querySelector('#invitations-panel');
const invitationsList = document.querySelector('#invitations-list');
const invitationsMessage = document.querySelector('#invitations-message');
const HEADINGS = { student: 'My project', supervisor: 'Projects you supervise', admin: 'All projects' };

listHeading.textContent = HEADINGS[user.role] || 'Projects';

const STATUS_LABELS = PROJECT_STATUS;
const MILESTONES = Object.values(MILESTONE_NAMES);

function trackNote(project) {
  if (project.supervisionStatus === 'accepted') return 'Open the project to see milestones, deadlines and reviews.';
  if (project.supervisionStatus === 'declined') return 'Open the project to read the reason and choose another supervisor.';
  if (project.memberCount < 2) return 'Invite at least one teammate: a supervisor can accept teams of 2 to 4.';
  return `Milestones open once ${project.supervisorName} accepts the project.`;
}

function renderProjects(projects) {
  projectsList.replaceChildren();

  if (projects.length === 0) {
    const filtered = filterForm.search.value.trim() || filterForm.status.value;
    const text = filtered
      ? 'No projects match this search. Clear the filters to see all.'
      : user.role === 'student'
        ? 'You have not registered a project yet. Fill in the form to send it to your supervisor.'
        : 'No projects yet.';
    projectsList.append(el('p', text, 'empty'));
    return;
  }

  projects.forEach((project) => {
    const status = project.supervisionStatus;
    const card = el('article', undefined, `project is-${status}`);

    const head = el('div', undefined, 'project-head');
    const title = el('h3');
    const open = el('a', project.title);
    open.href = `project.html?id=${encodeURIComponent(project.id)}`;
    title.append(open);
    head.append(title, el('span', STATUS_LABELS[status] || status, `status is-${status}`));

    const meta = el('p', undefined, 'meta');
    const members = project.memberCount === 1 ? '1 member' : `${project.memberCount} members`;
    meta.append(el('span', project.teamName), el('span', `Supervised by ${project.supervisorName}`), el('span', members));

    const track = el('ol', undefined, 'track');
    track.setAttribute('aria-label', 'Milestones');
    MILESTONES.forEach((name) => track.append(el('li', name)));

    const foot = el('div', undefined, 'project-foot');
    foot.append(el('span', `Registered ${new Date(project.createdAt).toLocaleDateString()}`));
    if (project.repoUrl) {
      const link = el('a', project.repoUrl.replace('https://', ''));
      link.href = project.repoUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      foot.append(link);
    }

    card.append(head, meta, el('p', project.description, 'description'), track, el('p', trackNote(project), 'track-note'), foot);
    projectsList.append(card);
  });
}

async function loadProjects() {
  const params = new URLSearchParams();
  const search = filterForm.search.value.trim();
  const status = filterForm.status.value;
  if (search) params.set('search', search);
  if (status) params.set('status', status);

  showMessage(listMessage, 'Loading projects...', 'info');
  try {
    const query = params.toString() ? `?${params}` : '';
    const projects = await apiRequest(`/projects${query}`);
    renderProjects(projects);
    showMessage(listMessage, '');

    const unfiltered = !search && !status;
    if (user.role === 'student' && unfiltered) {
      registerPanel.hidden = projects.length > 0;
      invitationsPanel.hidden = projects.length > 0;
      document.querySelector('#side').hidden = projects.length > 0;
      if (projects.length === 0) loadInvitations();
    }
  } catch (error) {
    showMessage(listMessage, `Could not load projects: ${error.message}`, 'error');
  }
}

async function loadSupervisors() {
  try {
    const supervisors = await apiRequest('/supervisors');
    supervisorSelect.replaceChildren(el('option', 'Choose a supervisor'));
    supervisorSelect.firstChild.value = '';
    supervisors.forEach((s) => {
      const option = el('option', s.name);
      option.value = String(s.id);
      supervisorSelect.append(option);
    });
  } catch (error) {
    showMessage(projectMessage, `Could not load supervisors: ${error.message}`, 'error');
  }
}

projectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = {
    title: projectForm.title.value.trim(),
    description: projectForm.description.value.trim(),
    teamName: projectForm.teamName.value.trim(),
    supervisorId: Number(projectForm.supervisorId.value)
  };
  const repoUrl = projectForm.repoUrl.value.trim();
  if (repoUrl) body.repoUrl = repoUrl;

  if (body.title.length < 3) return showMessage(projectMessage, 'Title must have at least 3 characters.', 'error');
  if (body.description.length < 10) return showMessage(projectMessage, 'Description must have at least 10 characters.', 'error');
  if (body.teamName.length < 2) return showMessage(projectMessage, 'Enter a team name.', 'error');
  if (!body.supervisorId) return showMessage(projectMessage, 'Choose a supervisor.', 'error');

  const button = projectForm.querySelector('button');
  button.disabled = true;
  showMessage(projectMessage, 'Registering project...', 'info');

  try {
    const project = await apiRequest('/projects', { method: 'POST', body });
    projectForm.reset();
    showMessage(projectMessage, `Project registered and sent to ${project.supervisorName}.`, 'success');
    await loadProjects();
  } catch (error) {
    showMessage(projectMessage, error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

async function loadInvitations() {
  try {
    const invitations = await apiRequest('/invitations/mine');
    invitationsList.replaceChildren();
    if (invitations.length === 0) {
      invitationsList.append(el('p', 'No invitations. A teammate who registered the project can invite you by email.', 'empty'));
      return;
    }
    invitations.forEach((inv) => {
      const row = el('div', undefined, 'row-card');
      const text = el('div');
      text.append(el('strong', inv.projectTitle), el('p', `${inv.teamName} · ${inv.memberCount} member(s) · expires ${formatDate(inv.expiresAt)}`, 'meta-line'));
      const actions = el('div', undefined, 'row-actions');
      const answer = (decision) => async () => {
        try {
          await apiRequest(`/invitations/${inv.id}`, { method: 'PATCH', body: { decision } });
          showMessage(invitationsMessage, decision === 'accepted' ? 'You joined the team.' : 'Invitation declined.', 'success');
          await loadProjects();
        } catch (error) {
          showMessage(invitationsMessage, error.message, 'error');
        }
      };
      actions.append(actionButton('Join team', answer('accepted'), ''), actionButton('Decline', answer('declined'), 'ghost'));
      row.append(text, actions);
      invitationsList.append(row);
    });
  } catch (error) {
    showMessage(invitationsMessage, `Could not load invitations: ${error.message}`, 'error');
  }
}

filterForm.addEventListener('submit', (event) => {
  event.preventDefault();
  loadProjects();
});

if (user.role === 'student') loadSupervisors();
loadProjects();
