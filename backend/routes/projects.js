const express = require('express');
const projects = require('../controllers/projects');
const invitations = require('../controllers/invitations');
const { requireAuth, requireRole } = require('../shared/auth');
const { requireJsonBody } = require('../shared/validate');

const router = express.Router();

router.use(requireAuth);

router.post('/', requireRole('student'), requireJsonBody, projects.createProject);
router.get('/', projects.listProjects);
router.get('/:id', projects.getProject);
router.put('/:id', requireRole('student'), requireJsonBody, projects.updateProject);
router.patch('/:id/supervision', requireRole('supervisor'), requireJsonBody, projects.decideSupervision);
router.patch('/:id/supervisor', requireRole('admin'), requireJsonBody, projects.reassignSupervisor);
router.delete('/:id/members/me', requireRole('student'), projects.leaveProject);
router.get('/:id/repo-activity', projects.getRepoActivity);

router.post('/:id/invitations', requireRole('student'), requireJsonBody, invitations.createInvitation);
router.get('/:id/invitations', requireRole('student'), invitations.listProjectInvitations);
router.delete('/:id/invitations/:invitationId', requireRole('student'), invitations.cancelInvitation);

module.exports = router;
