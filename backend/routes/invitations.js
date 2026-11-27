const express = require('express');
const invitations = require('../controllers/invitations');
const { requireAuth, requireRole } = require('../shared/auth');
const { requireJsonBody } = require('../shared/validate');

const router = express.Router();

router.use(requireAuth, requireRole('student'));

router.get('/mine', invitations.listMyInvitations);
router.patch('/:id', requireJsonBody, invitations.respondToInvitation);

module.exports = router;
