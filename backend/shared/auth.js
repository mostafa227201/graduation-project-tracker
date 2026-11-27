const jwt = require('jsonwebtoken');
const { getConfig } = require('./config');
const { sendError } = require('./errors');
const { log } = require('./logger');

const TOKEN_LIFETIME_SECONDS = 60 * 60;

function signToken(user) {
  return jwt.sign({ role: user.role }, getConfig().jwtSecret, {
    subject: String(user.id),
    expiresIn: TOKEN_LIFETIME_SECONDS,
    algorithm: 'HS256'
  });
}

async function requireAuth(req, res, next) {
  const header = req.get('Authorization') || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    log('warn', 'auth.missing_token', { requestId: req.requestId, path: req.path });
    return sendError(res, 401, 'AUTH_REQUIRED', 'You must be logged in.');
  }

  let payload;
  try {
    payload = jwt.verify(token, getConfig().jwtSecret, { algorithms: ['HS256'] });
  } catch (error) {
    log('warn', 'auth.invalid_token', {
      requestId: req.requestId,
      path: req.path,
      reason: error.name
    });
    return sendError(res, 401, 'AUTH_REQUIRED', 'Your session is invalid or has expired. Please log in again.');
  }

  try {
    const userService = require('../services/userService');
    const account = await userService.getAuthState(Number(payload.sub));
    if (!account) {
      return sendError(res, 401, 'AUTH_REQUIRED', 'This account no longer exists.');
    }
    if (!account.active) {
      log('warn', 'auth.inactive_account', { requestId: req.requestId, userId: account.id });
      return sendError(res, 403, 'ACCOUNT_DISABLED', 'This account has been deactivated.');
    }
    req.user = { id: account.id, role: account.role, email: account.email, name: account.name };
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      log('warn', 'auth.forbidden_role', {
        requestId: req.requestId,
        path: req.path,
        userId: req.user?.id,
        role: req.user?.role,
        needed: roles
      });
      return sendError(res, 403, 'FORBIDDEN', 'You do not have permission to do this.');
    }
    return next();
  };
}

module.exports = { signToken, requireAuth, requireRole, TOKEN_LIFETIME_SECONDS };
