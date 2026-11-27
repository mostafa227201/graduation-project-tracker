const authRoutes = require('./routes/auth');
const projectRoutes = require('./routes/projects');
const invitationRoutes = require('./routes/invitations');
const { supervisorsRouter, usersRouter } = require('./routes/users');
const { milestonesRouter, submissionsRouter, deadlinesRouter } = require('./routes/milestones');
const { reviewsRouter, issuesRouter, reportsRouter } = require('./routes/reviews');

const s1Mounts = [
  { path: '/api/auth', router: authRoutes },
  { path: '/api/projects', router: projectRoutes },
  { path: '/api/invitations', router: invitationRoutes },
  { path: '/api/supervisors', router: supervisorsRouter },
  { path: '/api/users', router: usersRouter }
];

const s2Mounts = [
  { path: '/api/milestones', router: milestonesRouter },
  { path: '/api/submissions', router: submissionsRouter },
  { path: '/api/milestone-deadlines', router: deadlinesRouter }
];

const s3Mounts = [
  { path: '/api/reviews', router: reviewsRouter },
  { path: '/api/issues', router: issuesRouter },
  { path: '/api/reports', router: reportsRouter }
];

module.exports = { s1Mounts, s2Mounts, s3Mounts, allMounts: [...s1Mounts, ...s2Mounts, ...s3Mounts] };
