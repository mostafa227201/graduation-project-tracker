const serverless = require('serverless-http');
const { createApp } = require('../http-app');
const { s3Mounts } = require('../mounts');
const { loadConfig } = require('../shared/config');
const { log } = require('../shared/logger');
const { onMilestoneSubmitted, runRiskSnapshot } = require('../services/reviewEvents');

const http = serverless(createApp({ service: 's3-reviews', mounts: s3Mounts }));

async function handleEvent(event) {
  const config = await loadConfig();
  if (!config.isConfigured) throw new Error(`Missing settings: ${config.problems.join(', ')}`);
  if (event['detail-type'] === 'MilestoneSubmitted') return onMilestoneSubmitted(event.detail);
  if (event['detail-type'] === 'Scheduled Event' || event.job === 'risk-snapshot') return runRiskSnapshot();
  log('warn', 'event.ignored', { detailType: event['detail-type'], source: event.source });
  return { ignored: true };
}

module.exports.handler = async (event, context) => {
  if (event && !event.requestContext && (event['detail-type'] || event.job)) return handleEvent(event);
  return http(event, context);
};
