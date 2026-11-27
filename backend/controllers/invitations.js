const projectService = require('../services/projectService');
const invitationService = require('../services/invitationService');
const { sendError } = require('../shared/errors');
const { log } = require('../shared/logger');
const { UNIQUE_VIOLATION } = require('../shared/db');
const { checkEmail, toPositiveInt, findUnknownField } = require('../shared/validate');

async function loadOwnProject(req, res) {
  const projectId = toPositiveInt(req.params.id);
  if (!projectId) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Project id must be a positive whole number.');
    return null;
  }
  const project = await projectService.getProjectById(projectId);
  if (!project || !(await projectService.isMember(projectId, req.user.id))) {
    sendError(res, 404, 'PROJECT_NOT_FOUND', 'Project not found.');
    return null;
  }
  return project;
}

async function createInvitation(req, res) {
  const project = await loadOwnProject(req, res);
  if (!project) return undefined;

  const unknown = findUnknownField(req.body, ['email']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const problem = checkEmail(req.body.email);
  if (problem) return sendError(res, 400, 'VALIDATION_ERROR', problem);
  const email = req.body.email.trim().toLowerCase();

  if (!projectService.isEditable(project)) {
    return sendError(res, 409, 'PROJECT_LOCKED', 'The team is locked because the project was accepted.');
  }
  if (email === req.user.email) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'You cannot invite yourself.');
  }
  if (await invitationService.isEmailMember(project.id, email)) {
    return sendError(res, 409, 'ALREADY_MEMBER', 'This student is already in your team.');
  }
  const open = await invitationService.countOpenInvitations(project.id);
  if (project.memberCount + open >= projectService.TEAM_MAX) {
    return sendError(res, 409, 'TEAM_FULL',
      `A team can have at most ${projectService.TEAM_MAX} members, counting pending invitations.`);
  }

  try {
    const invitation = await invitationService.createInvitation(project.id, email, req.user.id);
    log('info', 'invitation.created', {
      requestId: req.requestId, userId: req.user.id, projectId: project.id, invitationId: invitation.id
    });
    return res.status(201).json(invitation);
  } catch (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return sendError(res, 409, 'ALREADY_INVITED', 'This email already has a pending invitation.');
    }
    throw error;
  }
}

async function listProjectInvitations(req, res) {
  const project = await loadOwnProject(req, res);
  if (!project) return undefined;
  return res.status(200).json(await invitationService.listForProject(project.id));
}

async function cancelInvitation(req, res) {
  const project = await loadOwnProject(req, res);
  if (!project) return undefined;
  const invitationId = toPositiveInt(req.params.invitationId);
  if (!invitationId) return sendError(res, 400, 'VALIDATION_ERROR', 'Invitation id must be a positive whole number.');

  const invitation = await invitationService.findById(invitationId);
  if (!invitation || invitation.projectId !== project.id) {
    return sendError(res, 404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
  }
  if (invitation.status !== 'pending') {
    return sendError(res, 409, 'INVALID_TRANSITION', `The invitation is already ${invitation.status}.`);
  }
  const cancelled = await invitationService.cancelInvitation(invitationId, project.id);
  if (!cancelled) return sendError(res, 409, 'STATE_CHANGED', 'The invitation changed meanwhile.');
  log('info', 'invitation.cancelled', { requestId: req.requestId, userId: req.user.id, invitationId });
  return res.status(204).end();
}

async function listMyInvitations(req, res) {
  return res.status(200).json(await invitationService.listMine(req.user.email));
}

async function respondToInvitation(req, res) {
  const invitationId = toPositiveInt(req.params.id);
  if (!invitationId) return sendError(res, 400, 'VALIDATION_ERROR', 'Invitation id must be a positive whole number.');

  const unknown = findUnknownField(req.body, ['decision']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { decision } = req.body;
  if (!['accepted', 'declined'].includes(decision)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Decision must be accepted or declined.');
  }

  const invitation = await invitationService.findById(invitationId);
  if (!invitation || invitation.email !== req.user.email) {
    return sendError(res, 404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
  }
  if (invitation.status === 'expired') {
    return sendError(res, 409, 'INVITATION_EXPIRED', 'This invitation has expired. Ask the team to invite you again.');
  }
  if (invitation.status !== 'pending') {
    return sendError(res, 409, 'INVALID_TRANSITION', `The invitation is already ${invitation.status}.`);
  }

  if (decision === 'declined') {
    const done = await invitationService.declineInvitation(invitationId, req.user.email);
    if (!done) return sendError(res, 409, 'STATE_CHANGED', 'The invitation changed meanwhile.');
    log('info', 'invitation.declined', { requestId: req.requestId, userId: req.user.id, invitationId });
    return res.status(200).json({ ...invitation, status: 'declined' });
  }

  if (await projectService.findProjectIdForStudent(req.user.id)) {
    return sendError(res, 409, 'ALREADY_IN_PROJECT', 'You are already in a project. Leave it before joining another.');
  }
  const project = await projectService.getProjectById(invitation.projectId);
  if (!project || !projectService.isEditable(project)) {
    return sendError(res, 409, 'PROJECT_LOCKED', 'This team is locked because the project was accepted.');
  }
  if (project.memberCount >= projectService.TEAM_MAX) {
    return sendError(res, 409, 'TEAM_FULL', 'This team is already full.');
  }

  try {
    const projectId = await invitationService.acceptInvitation(invitationId, req.user);
    if (!projectId) return sendError(res, 409, 'STATE_CHANGED', 'The invitation changed meanwhile.');
    await invitationService.cancelOtherInvitations(req.user.email, invitationId);
    log('info', 'invitation.accepted', { requestId: req.requestId, userId: req.user.id, invitationId, projectId });
    return res.status(200).json({ ...invitation, status: 'accepted', projectId });
  } catch (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return sendError(res, 409, 'ALREADY_IN_PROJECT', 'You are already in a project.');
    }
    if (String(error.message).includes('TEAM_FULL')) {
      return sendError(res, 409, 'TEAM_FULL', 'This team is already full.');
    }
    throw error;
  }
}

module.exports = {
  createInvitation,
  listProjectInvitations,
  cancelInvitation,
  listMyInvitations,
  respondToInvitation
};
