const projectService = require('../services/projectService');
const invitationService = require('../services/invitationService');
const { fetchRepoActivity } = require('../shared/github');
const { publish } = require('../shared/events');
const { getConfig } = require('../shared/config');
const { sendError } = require('../shared/errors');
const { log } = require('../shared/logger');
const { UNIQUE_VIOLATION } = require('../shared/db');
const {
  checkText,
  checkGithubRepo,
  toPositiveInt,
  findUnknownField
} = require('../shared/validate');

const EVENT_SOURCE = 'gpt.s1-projects';
const STATUSES = ['pending', 'accepted', 'declined'];
const PROJECT_FIELDS = ['title', 'description', 'teamName', 'repoUrl', 'supervisorId'];
const REPO_CACHE_MINUTES = 10;

function readProjectFields(body) {
  const unknown = findUnknownField(body, PROJECT_FIELDS);
  if (unknown) return { problem: `Field "${unknown}" is not allowed.` };

  const { title, description, teamName, repoUrl } = body;
  const supervisorId = toPositiveInt(body.supervisorId);
  const problem =
    checkText(title, 'Title', 3, 120) ||
    checkText(description, 'Description', 10, 1000) ||
    checkText(teamName, 'Team name', 2, 60) ||
    checkGithubRepo(repoUrl) ||
    (supervisorId ? null : 'Supervisor is required.');
  if (problem) return { problem };

  return {
    fields: {
      title: title.trim(),
      description: description.trim(),
      teamName: teamName.trim(),
      repoUrl: repoUrl ? repoUrl.trim().replace(/\/$/, '') : null,
      supervisorId
    }
  };
}

async function loadProject(req, res) {
  const projectId = toPositiveInt(req.params.id);
  if (!projectId) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Project id must be a positive whole number.');
    return null;
  }
  const project = await projectService.getProjectForUser(req.user, projectId);
  if (!project) {
    log('warn', 'project.access_denied_or_missing', { requestId: req.requestId, userId: req.user.id, projectId });
    sendError(res, 404, 'PROJECT_NOT_FOUND', 'Project not found.');
    return null;
  }
  return project;
}

async function createProject(req, res) {
  const { problem, fields } = readProjectFields(req.body);
  if (problem) return sendError(res, 400, 'VALIDATION_ERROR', problem);

  if (!(await projectService.isSupervisor(fields.supervisorId))) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'The selected supervisor does not exist.');
  }
  if (await projectService.findProjectIdForStudent(req.user.id)) {
    return sendError(res, 409, 'ALREADY_IN_PROJECT', 'You are already a member of a project.');
  }

  try {
    const project = await projectService.createProject(req.user, fields);
    log('info', 'project.created', { requestId: req.requestId, userId: req.user.id, projectId: project.id });
    return res.status(201).location(`/api/projects/${project.id}`).json(project);
  } catch (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return sendError(res, 409, 'ALREADY_IN_PROJECT', 'You are already a member of a project.');
    }
    throw error;
  }
}

async function listProjects(req, res) {
  const { search, status } = req.query;
  if (search !== undefined && (typeof search !== 'string' || search.length > 100)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Search must be text of at most 100 characters.');
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Status must be pending, accepted or declined.');
  }
  const projects = await projectService.listProjects(req.user, {
    search: search ? search.trim() : '',
    status
  });
  return res.status(200).json(projects);
}

async function getProject(req, res) {
  const project = await loadProject(req, res);
  if (!project) return undefined;

  const members = await projectService.listMembers(project.id);
  const result = { ...project, members, editable: projectService.isEditable(project) };
  const isMember = members.some((m) => m.id === req.user.id);
  if (isMember || req.user.role === 'admin') {
    result.invitations = await invitationService.listForProject(project.id);
  }
  return res.status(200).json(result);
}

async function updateProject(req, res) {
  const project = await loadProject(req, res);
  if (!project) return undefined;
  if (req.user.role !== 'student') {
    return sendError(res, 403, 'FORBIDDEN', 'Only team members can edit the project.');
  }
  if (!projectService.isEditable(project)) {
    return sendError(res, 409, 'PROJECT_LOCKED', 'The project was accepted and can no longer be edited.');
  }

  const { problem, fields } = readProjectFields(req.body);
  if (problem) return sendError(res, 400, 'VALIDATION_ERROR', problem);

  if (project.supervisionStatus === 'pending' && fields.supervisorId !== project.supervisorId) {
    log('info', 'project.supervisor_changed_while_pending', { requestId: req.requestId, projectId: project.id });
  }
  if (!(await projectService.isSupervisor(fields.supervisorId))) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'The selected supervisor does not exist.');
  }

  const updated = await projectService.updateProject(project.id, fields);
  if (!updated) {
    return sendError(res, 409, 'PROJECT_LOCKED', 'The project was accepted and can no longer be edited.');
  }
  log('info', 'project.updated', {
    requestId: req.requestId, userId: req.user.id, projectId: project.id,
    resubmitted: project.supervisionStatus === 'declined' && updated.supervisionStatus === 'pending'
  });
  return res.status(200).json(updated);
}

async function decideSupervision(req, res) {
  const project = await loadProject(req, res);
  if (!project) return undefined;
  if (req.user.role !== 'supervisor' || project.supervisorId !== req.user.id) {
    return sendError(res, 403, 'FORBIDDEN', 'Only the requested supervisor can decide.');
  }

  const unknown = findUnknownField(req.body, ['decision', 'note']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { decision } = req.body;
  if (!['accepted', 'declined'].includes(decision)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Decision must be accepted or declined.');
  }
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (decision === 'declined' && (note.length < 5 || note.length > 500)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Give the team a reason (5 to 500 characters) when declining.');
  }
  if (note.length > 500) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Note must be at most 500 characters.');
  }

  if (project.supervisionStatus !== 'pending') {
    return sendError(res, 409, 'INVALID_TRANSITION', `The project is already ${project.supervisionStatus}.`);
  }
  if (decision === 'accepted' && project.memberCount < projectService.TEAM_MIN) {
    return sendError(res, 409, 'TEAM_TOO_SMALL',
      `A team needs at least ${projectService.TEAM_MIN} members before it can be accepted.`);
  }

  const updated = await projectService.decideSupervision(project.id, req.user.id, decision, note || null);
  if (!updated) {
    return sendError(res, 409, 'STATE_CHANGED', 'The project changed meanwhile. Reload and try again.');
  }
  log('info', 'project.supervision_decided', {
    requestId: req.requestId, userId: req.user.id, projectId: project.id, decision
  });

  if (decision === 'accepted') {
    try {
      await publish(EVENT_SOURCE, 'ProjectAccepted', {
        projectId: project.id,
        supervisorId: req.user.id,
        acceptedAt: updated.supervisionDecidedAt
      });
    } catch (error) {
      log('error', 'event.publish_failed', { detailType: 'ProjectAccepted', projectId: project.id, reason: error.message });
    }
  }
  return res.status(200).json(updated);
}

async function reassignSupervisor(req, res) {
  const project = await loadProject(req, res);
  if (!project) return undefined;

  const unknown = findUnknownField(req.body, ['supervisorId']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const supervisorId = toPositiveInt(req.body.supervisorId);
  if (!supervisorId) return sendError(res, 400, 'VALIDATION_ERROR', 'Supervisor is required.');
  if (supervisorId === project.supervisorId) {
    return sendError(res, 409, 'NO_CHANGE', 'This supervisor is already assigned.');
  }
  if (!(await projectService.isSupervisor(supervisorId))) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'The selected supervisor does not exist.');
  }

  const updated = await projectService.reassignSupervisor(project.id, supervisorId);
  log('info', 'project.supervisor_reassigned', {
    requestId: req.requestId, userId: req.user.id, projectId: project.id,
    from: project.supervisorId, to: supervisorId
  });
  return res.status(200).json(updated);
}

async function leaveProject(req, res) {
  const project = await loadProject(req, res);
  if (!project) return undefined;
  if (req.user.role !== 'student') {
    return sendError(res, 403, 'FORBIDDEN', 'Only team members can leave a team.');
  }
  if (!projectService.isEditable(project)) {
    return sendError(res, 409, 'PROJECT_LOCKED', 'You cannot leave an accepted project. Ask the coordinator.');
  }
  if (project.memberCount <= 1) {
    return sendError(res, 409, 'LAST_MEMBER', 'The last member cannot leave the project.');
  }
  const left = await projectService.leaveProject(project.id, req.user.id);
  if (!left) {
    return sendError(res, 409, 'STATE_CHANGED', 'The project changed meanwhile. Reload and try again.');
  }
  log('info', 'project.member_left', { requestId: req.requestId, userId: req.user.id, projectId: project.id });
  return res.status(204).end();
}

async function getRepoActivity(req, res) {
  const project = await loadProject(req, res);
  if (!project) return undefined;

  const cache = await projectService.getRepoCache(project.id);
  if (!cache.repoUrl) {
    return res.status(200).json({ status: 'none', message: 'No repository linked to this project.' });
  }

  const ageMinutes = cache.checkedAt ? (Date.now() - new Date(cache.checkedAt).getTime()) / 60000 : Infinity;
  const wantsRefresh = req.query.refresh === '1' && ageMinutes > 1;
  if (cache.status && ageMinutes < REPO_CACHE_MINUTES && !wantsRefresh) {
    return res.status(200).json({ ...cache, cached: true });
  }

  const activity = await fetchRepoActivity(cache.repoUrl, getConfig().githubToken);
  await projectService.saveRepoCache(project.id, activity);
  log('info', 'github.activity_checked', { requestId: req.requestId, projectId: project.id, status: activity.status });

  const messages = {
    ok: 'Activity read from GitHub.',
    private_or_missing: 'The repository is private or does not exist. Add the department GitHub account as a read-only collaborator so activity can be shown.',
    error: 'GitHub could not be reached. Try again later.'
  };
  return res.status(200).json({
    repoUrl: cache.repoUrl,
    ...activity,
    checkedAt: new Date().toISOString(),
    cached: false,
    message: messages[activity.status]
  });
}

module.exports = {
  createProject,
  listProjects,
  getProject,
  updateProject,
  decideSupervision,
  reassignSupervisor,
  leaveProject,
  getRepoActivity
};
