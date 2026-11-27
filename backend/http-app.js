const express = require('express');
const cors = require('cors');
const { loadConfig, settings } = require('./shared/config');
const { log, requestLogger } = require('./shared/logger');
const { sendError } = require('./shared/errors');

function createApp({ service, mounts }) {
  const app = express();

  if (settings.onLambda || process.env.VERCEL) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestLogger(service));

  app.use(cors({
    origin: settings.corsOrigins,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Turnstile-Token'],
    exposedHeaders: ['X-Request-Id']
  }));

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer'
    });
    next();
  });

  app.use(express.json({ limit: '10kb' }));

  app.use((req, res, next) => {
    if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
      const text = req.body.toString('utf8').trim();
      if (text.length > 10240) {
        return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
      }
      const decoded = /^[A-Za-z0-9+/=\s]+$/.test(text) && !text.startsWith('{')
        ? Buffer.from(text, 'base64').toString('utf8')
        : text;
      try {
        req.body = decoded ? JSON.parse(decoded) : undefined;
      } catch {
        return sendError(res, 400, 'VALIDATION_ERROR', 'Request body is not valid JSON.');
      }
    }
    next();
  });

  app.get('/', (req, res) => {
    res.status(200).json({ name: 'Graduation Project Tracker API', service, health: '/api/health' });
  });

  app.get('/api/health', async (req, res) => {
    let status = 'ok';
    try {
      const config = await loadConfig();
      if (!config.isConfigured) status = 'misconfigured';
    } catch {
      status = 'secrets_unavailable';
    }
    res.status(200).json({ status, service, runtime: settings.onLambda ? 'lambda' : 'pc' });
  });

  app.use('/api', async (req, res, next) => {
    try {
      const config = await loadConfig();
      if (!config.isConfigured) {
        log('error', 'config.missing', { settings: config.problems });
        return sendError(res, 500, 'SERVER_NOT_CONFIGURED', 'The server is not configured yet.');
      }
      return next();
    } catch (error) {
      log('error', 'config.load_failed', { reason: error.name, message: error.message });
      return sendError(res, 503, 'SECRETS_UNAVAILABLE', 'The server cannot read its settings right now.');
    }
  });

  for (const { path, router } of mounts) app.use(path, router);

  app.use((req, res) => {
    sendError(res, 404, 'ROUTE_NOT_FOUND', 'Route not found.');
  });

  app.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed') {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Request body is not valid JSON.');
    }
    if (error.type === 'entity.too.large') {
      return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    }
    log('error', 'server.error', {
      requestId: req.requestId,
      path: req.path,
      name: error.name,
      message: error.message,
      stack: settings.isProduction ? undefined : error.stack
    });
    return sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.');
  });

  return app;
}

module.exports = { createApp };
