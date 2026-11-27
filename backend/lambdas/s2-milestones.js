const serverless = require('serverless-http');
const { createApp } = require('../http-app');
const { s2Mounts } = require('../mounts');
const { loadConfig } = require('../shared/config');
const { log } = require('../shared/logger');
const { onProjectAccepted } = require('../services/milestoneEvents');

const http = serverless(createApp({ service: 's2-milestones', mounts: s2Mounts }));

async function handleEvent(event) {
  const config = await loadConfig();
  if (!config.isConfigured) throw new Error(`Missing settings: ${config.problems.join(', ')}`);
  if (event['detail-type'] === 'ProjectAccepted') return onProjectAccepted(event.detail);
  log('warn', 'event.ignored', { detailType: event['detail-type'], source: event.source });
  return { ignored: true };
}

module.exports.handler = async (event, context) => {
  if (event && event['detail-type'] && !event.requestContext) {
    return handleEvent(event);
  }
  return http(event, context);
};
