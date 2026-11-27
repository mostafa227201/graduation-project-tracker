const { getConfig } = require('./config');
const { sendError } = require('./errors');
const { log } = require('./logger');

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function verifyTurnstile(req, res, next) {
  const config = getConfig();
  if (!config.turnstileSecret) {
    log('warn', 'turnstile.skipped', { requestId: req.requestId, reason: 'no secret configured' });
    return next();
  }

  const token = req.get('X-Turnstile-Token');
  if (!token || token.length > 2048) {
    log('warn', 'turnstile.missing', { requestId: req.requestId, path: req.path });
    return sendError(res, 403, 'BOT_CHECK_FAILED', 'Please complete the security check and try again.');
  }

  try {
    const response = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: config.turnstileSecret, response: token, remoteip: req.ip }),
      signal: AbortSignal.timeout(5000)
    });
    const result = await response.json();

    if (result.success !== true) {
      log('warn', 'turnstile.failed', {
        requestId: req.requestId,
        path: req.path,
        errorCodes: result['error-codes']
      });
      return sendError(res, 403, 'BOT_CHECK_FAILED', 'Security check failed. Please try again.');
    }
    return next();
  } catch (error) {
    log('error', 'turnstile.unreachable', { requestId: req.requestId, reason: error.name });
    return sendError(res, 503, 'BOT_CHECK_UNAVAILABLE', 'Security check is unavailable. Please try again shortly.');
  }
}

module.exports = { verifyTurnstile };
