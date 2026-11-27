const userService = require('../services/userService');
const { sendError } = require('../shared/errors');
const { log } = require('../shared/logger');
const { UNIQUE_VIOLATION } = require('../shared/db');
const { checkText, checkEmail, checkPassword, toPositiveInt, findUnknownField } = require('../shared/validate');

const ROLES = ['student', 'supervisor', 'admin'];

async function listSupervisors(req, res) {
  return res.status(200).json(await userService.listSupervisors());
}

async function listUsers(req, res) {
  const { role, search, active } = req.query;
  if (role !== undefined && !ROLES.includes(role)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Role must be student, supervisor or admin.');
  }
  if (search !== undefined && (typeof search !== 'string' || search.length > 100)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Search must be text of at most 100 characters.');
  }
  if (active !== undefined && !['true', 'false'].includes(active)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Active must be true or false.');
  }
  const users = await userService.listUsers({
    role,
    search: search ? search.trim() : '',
    active: active === undefined ? undefined : active === 'true'
  });
  return res.status(200).json(users);
}

async function createUser(req, res) {
  const unknown = findUnknownField(req.body, ['name', 'email', 'password', 'role']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  const { name, email, password, role } = req.body;
  const problem = checkText(name, 'Name', 2, 100) || checkEmail(email) || checkPassword(password)
    || (['supervisor', 'admin'].includes(role) ? null : 'Role must be supervisor or admin.');
  if (problem) return sendError(res, 400, 'VALIDATION_ERROR', problem);

  try {
    const user = await userService.createUser({ name, email, password, role });
    log('info', 'user.created_by_admin', { requestId: req.requestId, adminId: req.user.id, userId: user.id, role });
    return res.status(201).json(user);
  } catch (error) {
    if (error.code === UNIQUE_VIOLATION) {
      return sendError(res, 409, 'EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw error;
  }
}

async function setUserStatus(req, res) {
  const userId = toPositiveInt(req.params.id);
  if (!userId) return sendError(res, 400, 'VALIDATION_ERROR', 'User id must be a positive whole number.');
  const unknown = findUnknownField(req.body, ['active']);
  if (unknown) return sendError(res, 400, 'VALIDATION_ERROR', `Field "${unknown}" is not allowed.`);
  if (typeof req.body.active !== 'boolean') {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Active must be true or false.');
  }
  const { active } = req.body;

  if (userId === req.user.id && !active) {
    return sendError(res, 409, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own account.');
  }
  const target = await userService.findById(userId);
  if (!target) return sendError(res, 404, 'USER_NOT_FOUND', 'User not found.');
  if (target.active === active) {
    return sendError(res, 409, 'NO_CHANGE', `The account is already ${active ? 'active' : 'deactivated'}.`);
  }
  if (!active && target.role === 'admin' && (await userService.countActiveAdmins()) <= 1) {
    return sendError(res, 409, 'LAST_ADMIN', 'The last active admin cannot be deactivated.');
  }

  const user = await userService.setActive(userId, active);
  log('warn', active ? 'user.reactivated' : 'user.deactivated', {
    requestId: req.requestId, adminId: req.user.id, userId
  });
  return res.status(200).json(user);
}

module.exports = { listSupervisors, listUsers, createUser, setUserStatus };
