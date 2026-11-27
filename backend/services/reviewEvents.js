const riskService = require('./riskService');
const snapshots = require('../shared/snapshots');
const { notify } = require('../shared/notify');
const { log } = require('../shared/logger');

async function onMilestoneSubmitted(detail) {
  const projectId = Number(detail && detail.projectId);
  if (!Number.isInteger(projectId) || projectId < 1) return { ignored: true };
  return notify('MilestoneSubmitted', 'supervisor', `Milestone submitted: ${detail.type}`, {
    projectId,
    milestoneId: detail.milestoneId,
    milestoneType: detail.type,
    version: detail.version,
    late: Boolean(detail.late)
  });
}

async function runRiskSnapshot(today = new Date().toISOString().slice(0, 10)) {
  const report = await riskService.computeRisk();
  const summary = { date: today, projects: report.length, high: 0, medium: 0, low: 0, saved: 0, alerts: 0 };

  for (const item of report) {
    summary[item.level] += 1;
    if (!snapshots.enabled()) continue;

    const previous = await snapshots.latestSnapshot(item.projectId);
    await snapshots.saveSnapshot({
      projectId: item.projectId,
      snapshotDate: today,
      level: item.level,
      score: item.score,
      reasons: item.reasons,
      overdueMilestones: item.overdueMilestones,
      openIssues: item.openIssues,
      createdAt: new Date().toISOString()
    });
    summary.saved += 1;

    if (item.level === 'high' && !(previous && previous.level === 'high')) {
      await notify('ProjectHighRisk', 'admin', `Project at high risk: ${item.teamName}`, {
        projectId: item.projectId, score: item.score, overdueMilestones: item.overdueMilestones
      });
      summary.alerts += 1;
    }
  }
  log('info', 'risk.snapshot', summary);
  return summary;
}

module.exports = { onMilestoneSubmitted, runRiskSnapshot };
