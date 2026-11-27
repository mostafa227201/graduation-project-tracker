const projectService = require('../services/projectService');
const milestoneService = require('../services/milestoneService');
const storage = require('../shared/storage');
const { publish } = require('../shared/events');
const { sendError } = require('../shared/errors');
const { log } = require('../shared/logger');
const { UNIQUE_VIOLATION } = require('../shared/db');
const { checkText, toPositiveInt, findUnknownField } = require('../shared/validate');

const EVENT_SOURCE = 'gpt.s2-milestones';

async function loadMilestone(req, res) {
  const milestoneId = toPositiveInt(req.params.id);
  if (!milestoneId) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Milestone id must be a positive whole number.');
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

async function submitBlocker(milestone, project) {
  if (project.supervisionStatus !== 'accepted') return ['PROJECT_NOT_ACCEPTED', 'Milestones open after the supervisor accepts the project.'];
  if (!milestoneService.OPEN_FOR_SUBMISSION.includes(milestone.status)) {
    return ['INVALID_TRANSITION', milestone.status === 'approved'
      ? 'This milestone is already approved.'
      : 'This milestone is waiting for the supervisor. Withdraw it first if you need to change it.'];
  }
  const previous = await milestoneService.previousMilestone(milestone);
  if (previous && previous.status !== 'approved') {
    return ['PREVIOUS_NOT_APPROVED', 'The previous milestone must be approved first.'];
  }
  return null;
}

function checkLink(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 500) return 'Link must be a web address of at most 500 characters.';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return 'Link must start with https://';
  } catch {
    return 'Link must be a valid web address.';
  }
  return null;
}

async function listMilestones(req, res) {
  const projectId = toPositiveInt(req.query.projectId);
  if (!projectId) return sendError(res, 400, 'VALIDATION_ERROR', 'projectId must be a positive whole number.');
  const project = await projectService.getProjectForUser(req.user, projectId);
  if (!project) return sendError(res, 404, 'PROJECT_NOT_FOUND', 'Project not found.');

  let milestones = await milestoneService.listForProject(projectId);
  if (project.supervisionStatus === 'accepted' && milestones.length < milestoneService.TYPES.length) {
    const created = await milestoneService.createMilestonesForProject(projectId);
    if (created) log('warn', 'milestones.created_on_read', { requestId: req.requestId, projectId, created });
    milestones = await milestoneService.listForProject(projectId);
  }
  return res.status(200).json({ projectId, supervisionStatus: project.supervisionStatus, milestones });
}

async function getMilestone(req, res) {
  const loaded = await loadMilestone(req, res);
  if (!loaded) return undefined;
  const { milestone, project } = loaded;
  const submissions = await milestoneService.listSubmissions(milestone.id);
  const body = { ...milestone, projectTitle: project.title, submissions };
  if (req.user.role === 'student') {
    body.canSubmit = (await submitBlocker(milestone, project)) === null;
    body.canWithdraw = milestone.status === 'submitted';
  }
  return res.status(200).json(body);
}

async function createUploadUrl(req, res) {
  if (!storage.uploadsEnabled()) {
    return sendError(res, 503, 'UPLOADS_DISABLED', 'File uploads are not available here. Submit a link instead.');
  }
  const loaded = await loadMilestone(req, res);
  if (!loaded) return undefined;
  const { milestone, project } = loaded;

  const unknown = findUnknownField(req.body, ['fileName', 'contentType', 'size']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { fileName, contentType, size } = req.body;
  const nameProblem = checkText(fileName, 'File name', 1, 200);
  if (nameProblem) return sendError(res, 400, 'VALIDATION_ERROR', nameProblem);
  if (!Object.prototype.hasOwnProperty.call(storage.ALLOWED_TYPES, contentType)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Only PDF, ZIP, DOCX and PPTX files are accepted.');
  }
  if (!Number.isInteger(size) || size < 1 || size > storage.MAX_FILE_BYTES) {
    return sendError(res, 400, 'FILE_TOO_LARGE', 'Files must be between 1 byte and 20 MB.');
  }
  const blocker = await submitBlocker(milestone, project);
  if (blocker) return sendError(res, 409, ...blocker);

  const fileKey = storage.newKey(project.id, milestone.id, fileName);
  const uploadUrl = await storage.presignUpload(fileKey, contentType, size);
  log('info', 'submission.upload_url', { requestId: req.requestId, userId: req.user.id, projectId: project.id, milestoneId: milestone.id, size });
  return res.status(200).json({ uploadUrl, fileKey, expiresIn: storage.LINK_SECONDS, method: 'PUT', headers: { 'Content-Type': contentType } });
}

async function createSubmission(req, res) {
  const loaded = await loadMilestone(req, res);
  if (!loaded) return undefined;
  const { milestone, project } = loaded;

  const unknown = findUnknownField(req.body, ['linkUrl', 'fileKey', 'fileName', 'notes']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { linkUrl, fileKey, fileName, notes } = req.body;
  if (!linkUrl && !fileKey) return sendError(res, 400, 'VALIDATION_ERROR', 'Add a link or upload a file.');
  const linkProblem = checkLink(linkUrl);
  if (linkProblem) return sendError(res, 400, 'VALIDATION_ERROR', linkProblem);
  if (notes !== undefined && notes !== null && notes !== '') {
    const notesProblem = checkText(notes, 'Notes', 1, 1000);
    if (notesProblem) return sendError(res, 400, 'VALIDATION_ERROR', notesProblem);
  }

  const blocker = await submitBlocker(milestone, project);
  if (blocker) return sendError(res, 409, ...blocker);

  let fileSize = null;
  if (fileKey) {
    if (!storage.uploadsEnabled()) return sendError(res, 503, 'UPLOADS_DISABLED', 'File uploads are not available here.');
    const prefix = storage.keyPrefix(project.id, milestone.id);
    if (typeof fileKey !== 'string' || !fileKey.startsWith(prefix) || fileKey.includes('..') || fileKey.length > 500) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'The uploaded file does not belong to this milestone.');
    }
    fileSize = await storage.objectSize(fileKey);
    if (fileSize === null) return sendError(res, 400, 'FILE_NOT_UPLOADED', 'The file was not uploaded. Try the upload again.');
    if (fileSize > storage.MAX_FILE_BYTES) return sendError(res, 400, 'FILE_TOO_LARGE', 'Files must be at most 20 MB.');
  }

  let saved;
  try {
    saved = await milestoneService.submit(milestone.id, req.user.id, {
      linkUrl: linkUrl ? linkUrl.trim() : null,
      fileKey: fileKey || null,
      fileName: fileKey ? storage.safeFileName(fileName || fileKey.split('/').pop()) : null,
      fileSize,
      notes: notes ? notes.trim() : null
    });
  } catch (error) {
    if (error.code === UNIQUE_VIOLATION) saved = null;
    else throw error;
  }
  if (!saved) return sendError(res, 409, 'STATE_CHANGED', 'The milestone changed while you were submitting. Reload and try again.');

  log('info', 'submission.created', {
    requestId: req.requestId, userId: req.user.id, projectId: project.id, milestoneId: milestone.id,
    version: saved.version, late: saved.late, withFile: Boolean(fileKey)
  });
  try {
    await publish(EVENT_SOURCE, 'MilestoneSubmitted', {
      projectId: project.id, milestoneId: milestone.id, type: milestone.type, version: saved.version, late: saved.late
    });
  } catch (error) {
    log('error', 'event.publish_failed', { detailType: 'MilestoneSubmitted', milestoneId: milestone.id, reason: error.message });
  }
  return res.status(201).json({ ...saved, milestoneId: milestone.id, status: 'submitted' });
}

async function withdrawSubmission(req, res) {
  const loaded = await loadMilestone(req, res);
  if (!loaded) return undefined;
  const { milestone, project } = loaded;
  if (milestone.status !== 'submitted') {
    return sendError(res, 409, 'INVALID_TRANSITION', 'Only a submission that is waiting for review can be withdrawn.');
  }
  const result = await milestoneService.withdrawLatest(milestone.id);
  if (!result) return sendError(res, 409, 'STATE_CHANGED', 'The supervisor reviewed it in the meantime. Reload the page.');
  log('info', 'submission.withdrawn', { requestId: req.requestId, userId: req.user.id, projectId: project.id, milestoneId: milestone.id });
  return res.status(200).json({ milestoneId: milestone.id, status: result.status });
}

async function downloadSubmission(req, res) {
  const submissionId = toPositiveInt(req.params.id);
  if (!submissionId) return sendError(res, 400, 'VALIDATION_ERROR', 'Submission id must be a positive whole number.');
  const submission = await milestoneService.findSubmissionWithKey(submissionId);
  const project = submission && (await projectService.getProjectForUser(req.user, submission.projectId));
  if (!project) return sendError(res, 404, 'SUBMISSION_NOT_FOUND', 'Submission not found.');
  if (!submission.fileKey) return sendError(res, 404, 'NO_FILE', 'This submission is a link, not a file.');
  if (!storage.uploadsEnabled()) return sendError(res, 503, 'UPLOADS_DISABLED', 'File storage is not available here.');

  const downloadUrl = await storage.presignDownload(submission.fileKey, submission.fileName);
  log('info', 'submission.download_url', { requestId: req.requestId, userId: req.user.id, submissionId });
  return res.status(200).json({ downloadUrl, expiresIn: storage.LINK_SECONDS });
}

function yearParam(value) {
  return typeof value === 'string' && /^[0-9]{4}-[0-9]{2}$/.test(value)
    && Number(value.slice(5)) === (Number(value.slice(0, 4)) + 1) % 100 ? value : null;
}

async function listDeadlines(req, res) {
  const year = req.query.year === undefined ? milestoneService.academicYearOf() : yearParam(req.query.year);
  if (!year) return sendError(res, 400, 'VALIDATION_ERROR', 'year must look like 2026-27.');
  return res.status(200).json({ academicYear: year, deadlines: await milestoneService.listDeadlines(year) });
}

async function saveDeadlines(req, res) {
  const year = yearParam(req.params.year);
  if (!year) return sendError(res, 400, 'VALIDATION_ERROR', 'Year must look like 2026-27.');
  const unknown = findUnknownField(req.body, milestoneService.TYPES);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);

  const dates = {};
  for (const type of milestoneService.TYPES) {
    const value = req.body[type];
    const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) {
      return sendError(res, 400, 'VALIDATION_ERROR', `${type} needs a date such as 2027-01-15T23:59:00Z.`);
    }
    dates[type] = date;
  }
  for (let i = 1; i < milestoneService.TYPES.length; i += 1) {
    const [before, after] = [milestoneService.TYPES[i - 1], milestoneService.TYPES[i]];
    if (dates[after] <= dates[before]) {
      return sendError(res, 400, 'VALIDATION_ERROR', `The ${after} deadline must come after the ${before} deadline.`);
    }
  }
  const deadlines = await milestoneService.saveDeadlines(year, dates, req.user.id);
  log('info', 'deadlines.saved', { requestId: req.requestId, userId: req.user.id, academicYear: year });
  return res.status(200).json({ academicYear: year, deadlines });
}

module.exports = {
  listMilestones,
  getMilestone,
  createUploadUrl,
  createSubmission,
  withdrawSubmission,
  downloadSubmission,
  listDeadlines,
  saveDeadlines
};
