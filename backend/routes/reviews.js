const express = require('express');
const reviews = require('../controllers/reviews');
const { requireAuth, requireRole } = require('../shared/auth');
const { requireJsonBody } = require('../shared/validate');

const reviewsRouter = express.Router();
reviewsRouter.use(requireAuth);
reviewsRouter.get('/', reviews.getHistory);
reviewsRouter.post('/', requireRole('supervisor'), requireJsonBody, reviews.createReview);

const issuesRouter = express.Router();
issuesRouter.use(requireAuth);
issuesRouter.get('/', reviews.listIssues);
issuesRouter.post('/', requireRole('supervisor'), requireJsonBody, reviews.createIssue);
issuesRouter.patch('/:id', requireRole('student', 'supervisor'), requireJsonBody, reviews.updateIssue);

const reportsRouter = express.Router();
reportsRouter.use(requireAuth);
reportsRouter.get('/risk', requireRole('admin', 'supervisor'), reviews.riskReport);
reportsRouter.get('/risk/history', reviews.riskHistory);
reportsRouter.post('/risk/snapshot', requireRole('admin'), reviews.snapshotNow);

module.exports = { reviewsRouter, issuesRouter, reportsRouter };
