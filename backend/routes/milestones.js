const express = require('express');
const milestones = require('../controllers/milestones');
const { requireAuth, requireRole } = require('../shared/auth');
const { requireJsonBody } = require('../shared/validate');
const { uploadLimiter } = require('../shared/rateLimits');

const milestonesRouter = express.Router();
milestonesRouter.use(requireAuth);
milestonesRouter.get('/', milestones.listMilestones);
milestonesRouter.get('/:id', milestones.getMilestone);
milestonesRouter.post('/:id/upload-url', requireRole('student'), uploadLimiter, requireJsonBody, milestones.createUploadUrl);
milestonesRouter.post('/:id/submissions', requireRole('student'), requireJsonBody, milestones.createSubmission);
milestonesRouter.delete('/:id/submissions/latest', requireRole('student'), milestones.withdrawSubmission);

const submissionsRouter = express.Router();
submissionsRouter.use(requireAuth);
submissionsRouter.get('/:id/download', milestones.downloadSubmission);

const deadlinesRouter = express.Router();
deadlinesRouter.use(requireAuth);
deadlinesRouter.get('/', milestones.listDeadlines);
deadlinesRouter.put('/:year', requireRole('admin'), requireJsonBody, milestones.saveDeadlines);

module.exports = { milestonesRouter, submissionsRouter, deadlinesRouter };
