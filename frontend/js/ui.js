const currentUser = session.user();
if (!session.token() || !currentUser) {
  window.location.href = 'index.html';
  throw new Error('Not logged in');
}

const ROLE_LABELS = { student: 'Student', supervisor: 'Supervisor', admin: 'Admin' };
const PROJECT_STATUS = { pending: 'Waiting for supervisor', accepted: 'Accepted', declined: 'Declined' };
const MILESTONE_NAMES = { proposal: 'Proposal', prototype: 'Prototype', report: 'Report', defense: 'Defense' };
const MILESTONE_STATUS = {
  not_started: 'Not started',
  submitted: 'Waiting for review',
  changes_requested: 'Changes requested',
  approved: 'Approved'
};
const ISSUE_STATUS = { open: 'Open', addressed: 'Addressed by team', resolved: 'Resolved' };
const RISK_LABELS = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function actionButton(text, onClick, className = 'secondary') {
  const button = el('button', text, className);
  button.type = 'button';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await onClick();
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

function badge(text, kind) {
  return el('span', text, `status is-${kind}`);
}

function formatDate(value) {
  return value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

function formatDateTime(value) {
  return value
    ? new Date(value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';
}

function safeLink(url, text) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return el('span', url);
  } catch {
    return el('span', url);
  }
  const link = el('a', text || url);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function setupTopbar() {
  document.querySelector('#user-line').textContent = `${currentUser.name} (${ROLE_LABELS[currentUser.role] || currentUser.role})`;
  const nav = document.querySelector('#nav');
  if (nav) {
    nav.replaceChildren();
    const add = (href, text) => {
      const link = el('a', text);
      link.href = href;
      if (window.location.pathname.endsWith(href)) link.setAttribute('aria-current', 'page');
      nav.append(link);
    };
    add('projects.html', currentUser.role === 'student' ? 'My project' : 'Projects');
    if (currentUser.role !== 'student') add('dashboard.html', currentUser.role === 'admin' ? 'Dashboard' : 'Progress');
  }
  document.querySelector('#logout-button').addEventListener('click', () => {
    session.clear();
    window.location.href = 'index.html';
  });
}

setupTopbar();
