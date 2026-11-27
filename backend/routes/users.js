const express = require('express');
const users = require('../controllers/users');
const { requireAuth, requireRole } = require('../shared/auth');
const { requireJsonBody } = require('../shared/validate');

const supervisorsRouter = express.Router();
supervisorsRouter.get('/', requireAuth, users.listSupervisors);

const usersRouter = express.Router();
usersRouter.use(requireAuth, requireRole('admin'));
usersRouter.get('/', users.listUsers);
usersRouter.post('/', requireJsonBody, users.createUser);
usersRouter.patch('/:id/status', requireJsonBody, users.setUserStatus);

module.exports = { supervisorsRouter, usersRouter };
