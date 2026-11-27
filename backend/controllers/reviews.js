const projectService = require('../services/projectService');
const milestoneService = require('../services/milestoneService');
const reviewService = require('../services/reviewService');
const riskService = require('../services/riskService');
const { runRiskSnapshot } = require('../services/reviewEvents');
const snapshots = require('../shared/snapshots');
const { notify } = require('../shared/notify');
const { sendError } = require('../shared/errors');
const { log } = require('../shared/logger');
const { checkText, toPositiveInt, findUnknownField } = require('../shared/validate');

async function loadMilestone(req, res, rawId) {
  const milestoneId = toPositiveInt(rawId);
  if (!milestoneId) {
    sendError(res, 400, 'VALIDATION_ERROR', 'milestoneId must be a positive whole number.');
    return null;
  }
  const milestone = await milestoneService.findById(milestoneId);
  const project = milestone && (await projectService.getProjectForUser(req.user, milestone.projectId));
  if (!project) {
    sendError(res, 404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');
    return null;
  }
  return { milestone, project };
}

function isProjectSupervisor(req, project) {
  return req.user.role === 'supervisor' && project.supervisorId === req.user.id;
}

function optionalText(value, label, max) {
  if (value === undefined || value === null || value === '') return null;
  return checkText(value, label, 1, max);
}

async function getHistory(req, res) {
  const loaded = await loadMilestone(req, res, req.query.milestoneId);
  if (!loaded) return undefined;
  const { milestone } = loaded;
  const [reviews, issues] = await Promise.all([
    reviewService.listReviews(milestone.id), reviewService.listIssues(milestone.id)
  ]);
  return res.status(200).json({
    milestoneId: milestone.id, status: milestone.status, reviews, issues,
    blockingIssues: issues.filter((i) => reviewService.BLOCKING.includes(i.status)).length
  });
}

async function createReview(req, res) {
  const unknown = findUnknownField(req.body, ['milestoneId', 'decision', 'comment']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { decision, comment } = req.body;
  if (!['approved', 'changes_requested'].includes(decision)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Decision must be "approved" or "changes_requested".');
  }
  const commentProblem = decision === 'changes_requested'
    ? checkText(comment, 'A comment explaining the changes', 5, 2000)
    : optionalText(comment, 'Comment', 2000);
  if (commentProblem) return sendError(res, 400, 'VALIDATION_ERROR', commentProblem);

  const loaded = await loadMilestone(req, res, req.body.milestoneId);
  if (!loaded) return undefined;
  const { milestone, project } = loaded;
  if (!isProjectSupervisor(req, project)) return sendError(res, 404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');

  if (milestone.status !== 'submitted') {
    return sendError(res, 409, 'INVALID_TRANSITION', 'Only a submitted milestone can be reviewed.');
  }
  if (decision === 'approved') {
    const blocking = await reviewService.countBlockingIssues(milestone.id);
    if (blocking > 0) {
      return sendError(res, 409, 'OPEN_ISSUES', `Resolve the ${blocking} open review issue(s) before approving.`);
    }
  }

  const review = await reviewService.decide(milestone.id, req.user.id, decision, comment ? comment.trim() : null);
  if (!review) return sendError(res, 409, 'STATE_CHANGED', 'The milestone changed in the meantime. Reload the page.');

  log('info', 'review.decided', {
    requestId: req.requestId, userId: req.user.id, projectId: project.id, milestoneId: milestone.id, decision
  });
  await notify('MilestoneReviewed', 'team', `Milestone ${milestone.type}: ${decision.replace('_', ' ')}`, {
    projectId: project.id, milestoneId: milestone.id, milestoneType: milestone.type, decision
  });
  return res.status(201).json({ ...review, status: decision });
}

async function listIssues(req, res) {
  const loaded = await loadMilestone(req, res, req.query.milestoneId);
  if (!loaded) return undefined;
  return res.status(200).json(await reviewService.listIssues(loaded.milestone.id));
}

async function createIssue(req, res) {
  const unknown = findUnknownField(req.body, ['milestoneId', 'title', 'detail']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const problem = checkText(req.body.title, 'Title', 3, 120) || optionalText(req.body.detail, 'Detail', 1000);
  if (problem) return sendError(res, 400, 'VALIDATION_ERROR', problem);

  const loaded = await loadMilestone(req, res, req.body.milestoneId);
  if (!loaded) return undefined;
  const { milestone, project } = loaded;
  if (!isProjectSupervisor(req, project)) return sendError(res, 404, 'MILESTONE_NOT_FOUND', 'Milestone not found.');

  const created = await reviewService.createIssue(
    milestone.id, req.user.id, req.body.title.trim(), req.body.detail ? req.body.detail.trim() : null);
  if (!created) {
    return sendError(res, 409, 'INVALID_TRANSITION', 'Issues can be raised only on a submitted milestone or one waiting for changes.');
  }
  log('info', 'issue.created', { requestId: req.requestId, userId: req.user.id, projectId: project.id, milestoneId: milestone.id, issueId: created.id });
  const issues = await reviewService.listIssues(milestone.id);
  return res.status(201).json(issues.find((i) => i.id === created.id));
}

async function updateIssue(req, res) {
  const issueId = toPositiveInt(req.params.id);
  if (!issueId) return sendError(res, 400, 'VALIDATION_ERROR', 'Issue id must be a positive whole number.');
  const unknown = findUnknownField(req.body, ['action', 'note']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { action, note } = req.body;
  if (!Object.prototype.hasOwnProperty.call(reviewService.ISSUE_MOVES, action)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Action must be "addressed", "resolve" or "reopen".');
  }

  const issue = await reviewService.findIssue(issueId);
  const project = issue && (await projectService.getProjectForUser(req.user, issue.projectId));
  if (!project) return sendError(res, 404, 'ISSUE_NOT_FOUND', 'Issue not found.');

  const allowed = action === 'addressed' ? req.user.role === 'student' : isProjectSupervisor(req, project);
  if (!allowed) return sendError(res, 403, 'FORBIDDEN', 'You cannot do this on this issue.');
  if (action === 'addressed') {
    const problem = checkText(note, 'A note saying what you changed', 3, 1000);
    if (problem) return sendError(res, 400, 'VALIDATION_ERROR', problem);
  }
  if (issue.milestoneStatus === 'approved') {
    return sendError(res, 409, 'MILESTONE_APPROVED', 'The milestone is approved, so its issues are closed.');
  }
  if (!reviewService.ISSUE_MOVES[action].from.includes(issue.status)) {
    return sendError(res, 409, 'INVALID_TRANSITION', `An issue that is ${issue.status} cannot be marked "${action}".`);
  }

  const status = await reviewService.moveIssue(issue.id, action, req.user.id, action === 'addressed' ? note.trim() : null);
  if (!status) return sendError(res, 409, 'STATE_CHANGED', 'The issue changed in the meantime. Reload the page.');
  log('info', 'issue.updated', { requestId: req.requestId, userId: req.user.id, projectId: project.id, issueId: issue.id, action, status });
  const issues = await reviewService.listIssues(issue.milestoneId);
  return res.status(200).json(issues.find((i) => i.id === issue.id));
}

async function riskReport(req, res) {
  const { level, behind } = req.query;
  if (level !== undefined && !['low', 'medium', 'high'].includes(level)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'level must be low, medium or high.');
  }
  if (behind !== undefined && !['true', 'false'].includes(behind)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'behind must be true or false.');
  }
  let report = await riskService.computeRisk({ supervisorId: req.user.role === 'supervisor' ? req.user.id : null });
  if (level) report = report.filter((item) => item.level === level);
  if (behind) report = report.filter((item) => item.behindSchedule === (behind === 'true'));
  return res.status(200).json({
    generatedAt: new Date().toISOString(),
    totals: {
      projects: report.length,
      behindSchedule: report.filter((i) => i.behindSchedule).length,
      high: report.filter((i) => i.level === 'high').length
    },
    projects: report
  });
}

async function riskHistory(req, res) {
  const projectId = toPositiveInt(req.query.projectId);
  if (!projectId) return sendError(res, 400, 'VALIDATION_ERROR', 'projectId must be a positive whole number.');
  const project = await projectService.getProjectForUser(req.user, projectId);
  if (!project) return sendError(res, 404, 'PROJECT_NOT_FOUND', 'Project not found.');
  const [current] = await riskService.computeRisk({ projectId });
  if (!snapshots.enabled()) {
    return res.status(200).json({ projectId, current: current || null, historyEnabled: false, snapshots: [] });
  }
  return res.status(200).json({ projectId, current: current || null, historyEnabled: true, snapshots: await snapshots.history(projectId) });
}

async function snapshotNow(req, res) {
  const summary = await runRiskSnapshot();
  log('info', 'risk.snapshot_manual', { requestId: req.requestId, userId: req.user.id });
  return res.status(200).json(summary);
}

module.exports = {
  getHistory, createReview, listIssues, createIssue, updateIssue, riskReport, riskHistory, snapshotNow
};
