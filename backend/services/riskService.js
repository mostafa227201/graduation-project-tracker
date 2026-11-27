const { getSql } = require('../shared/db');

const HIGH = 5;
const MEDIUM = 2;

function levelOf(score) {
  if (score >= HIGH) return 'high';
  if (score >= MEDIUM) return 'medium';
  return 'low';
}

function assess(row) {
  const reasons = [];
  let score = 0;
  if (row.overdue > 0) {
    score += 3 * row.overdue;
    reasons.push(`${row.overdue} overdue milestone${row.overdue > 1 ? 's' : ''}`);
  }
  if (row.changeRounds > 2) {
    score += row.changeRounds - 2;
    reasons.push(`${row.changeRounds} rounds of requested changes`);
  }
  if (row.staleIssues > 0) {
    score += row.staleIssues;
    reasons.push(`${row.staleIssues} review issue${row.staleIssues > 1 ? 's' : ''} open for more than 7 days`);
  }
  if (!row.repoUrl) {
    score += 1;
    reasons.push('No GitHub repository linked');
  } else if (row.repoStatus === 'private_or_missing') {
    reasons.push('Repository activity unknown (private repository or wrong link)');
  } else if (row.repoStatus === 'ok' && row.repoCommits14d === 0) {
    score += 2;
    reasons.push('No commits in the last 14 days');
  }
  return {
    projectId: row.projectId,
    title: row.title,
    teamName: row.teamName,
    supervisorId: row.supervisorId,
    supervisorName: row.supervisorName,
    approvedMilestones: row.approved,
    overdueMilestones: row.overdue,
    openIssues: row.openIssues,
    nextMilestone: row.nextMilestone,
    nextDueDate: row.nextDueDate,
    repoStatus: row.repoUrl ? (row.repoStatus || 'not_checked') : 'none',
    behindSchedule: row.overdue > 0,
    score,
    level: levelOf(score),
    reasons
  };
}

async function computeRisk({ supervisorId = null, projectId = null } = {}) {
  const sql = getSql();
  const rows = await sql.query(
    `SELECT p.id AS "projectId", p.title, p.team_name AS "teamName",
            p.supervisor_id AS "supervisorId", s.name AS "supervisorName",
            p.repo_url AS "repoUrl", p.repo_status AS "repoStatus", p.repo_commits_14d AS "repoCommits14d",
            count(*) FILTER (WHERE m.status = 'approved')::int AS approved,
            count(*) FILTER (WHERE d.due_date < now() AND m.status <> 'approved')::int AS overdue,
            (SELECT count(*)::int FROM reviews r JOIN milestones mm ON mm.id = r.milestone_id
             WHERE mm.project_id = p.id AND r.decision = 'changes_requested') AS "changeRounds",
            (SELECT count(*)::int FROM review_issues i JOIN milestones mm ON mm.id = i.milestone_id
             WHERE mm.project_id = p.id AND i.status IN ('open', 'addressed')) AS "openIssues",
            (SELECT count(*)::int FROM review_issues i JOIN milestones mm ON mm.id = i.milestone_id
             WHERE mm.project_id = p.id AND i.status = 'open' AND i.created_at < now() - interval '7 days') AS "staleIssues",
            (SELECT mm.type FROM milestones mm WHERE mm.project_id = p.id AND mm.status <> 'approved'
             ORDER BY mm.position LIMIT 1) AS "nextMilestone",
            (SELECT dd.due_date FROM milestones mm
             JOIN milestone_deadlines dd ON dd.type = mm.type AND dd.academic_year = mm.academic_year
             WHERE mm.project_id = p.id AND mm.status <> 'approved' ORDER BY mm.position LIMIT 1) AS "nextDueDate"
     FROM projects p
     JOIN users s ON s.id = p.supervisor_id
     LEFT JOIN milestones m ON m.project_id = p.id
     LEFT JOIN milestone_deadlines d ON d.type = m.type AND d.academic_year = m.academic_year
     WHERE p.supervision_status = 'accepted'
       AND ($1::int IS NULL OR p.supervisor_id = $1)
       AND ($2::int IS NULL OR p.id = $2)
     GROUP BY p.id, s.name
     ORDER BY p.id`,
    [supervisorId, projectId]
  );
  const order = { high: 0, medium: 1, low: 2 };
  return rows.map(assess).sort((a, b) => order[a.level] - order[b.level] || b.score - a.score);
}

module.exports = { HIGH, MEDIUM, levelOf, assess, computeRisk };
