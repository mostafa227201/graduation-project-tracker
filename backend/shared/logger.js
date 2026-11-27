const crypto = require('crypto');

function log(level, event, fields = {}) {
  const line = { time: new Date().toISOString(), level, event, ...fields };
  const text = JSON.stringify(line);
  if (level === 'error') console.error(text);
  else if (level === 'warn') console.warn(text);
  else console.log(text);
}

function hashIp(ip) {
  if (!ip) return undefined;
  return crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 16);
}

function requestLogger(service) {
  return (req, res, next) => {
    req.requestId = crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    const started = Date.now();

    res.on('finish', () => {
      const status = res.statusCode;
      const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
      log(level, 'http.request', {
        service,
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status,
        ms: Date.now() - started,
        userId: req.user?.id,
        ipHash: hashIp(req.ip)
      });
    });

    next();
  };
}

module.exports = { log, hashIp, requestLogger };
