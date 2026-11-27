const { rateLimit } = require('express-rate-limit');
const { log, hashIp } = require('./logger');

function limitReached(event, message) {
  return (req, res) => {
    log('warn', event, { requestId: req.requestId, path: req.path, ipHash: hashIp(req.ip) });
    res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message } });
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitReached('auth.login.rate_limited', 'Too many failed logins. Try again in 15 minutes.')
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitReached('auth.register.rate_limited', 'Too many accounts created. Try again later.')
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => `user-${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitReached('submission.upload_rate_limited', 'Too many uploads. Try again later.')
});

module.exports = { loginLimiter, registerLimiter, uploadLimiter };
