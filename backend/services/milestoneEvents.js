const milestoneService = require('./milestoneService');
const { log } = require('../shared/logger');

async function onProjectAccepted(detail) {
  const projectId = Number(detail && detail.projectId);
  if (!Number.isInteger(projectId) || projectId < 1) {
    log('warn', 'milestones.bad_event', { reason: 'projectId missing' });
    return { created: 0 };
  }
  const created = await milestoneService.createMilestonesForProject(projectId);
  log('info', 'milestones.created', { projectId, created });
  return { created };
}

module.exports = { onProjectAccepted };
