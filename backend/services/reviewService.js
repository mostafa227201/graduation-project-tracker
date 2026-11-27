const { getSql } = require('../shared/db');

const BLOCKING = ['open', 'addressed'];

const REVIEW_COLUMNS = `
  r.id, r.milestone_id AS "milestoneId", r.submission_id AS "submissionId",
  s.version AS "submissionVersion", r.decision, r.comment, r.created_at AS "createdAt",
  u.id AS "reviewerId", u.name AS "reviewerName"`;

const ISSUE_COLUMNS = `
  i.id, i.milestone_id AS "milestoneId", i.title, i.detail, i.status,
  i.response_note AS "responseNote", i.addressed_at AS "addressedAt", i.resolved_at AS "resolvedAt",
  i.created_at AS "createdAt", i.updated_at AS "updatedAt",
  rb.name AS "raisedByName", ab.name AS "addressedByName"`;

async function listReviews(milestoneId) {
  const sql = getSql();
  return sql.query(
    `SELECT ${REVIEW_COLUMNS} FROM reviews r
     JOIN users u ON u.id = r.reviewer_id
     LEFT JOIN submissions s ON s.id = r.submission_id
     WHERE r.milestone_id = $1 ORDER BY r.created_at DESC, r.id DESC`, [milestoneId]);
}

async function listIssues(milestoneId) {
  const sql = getSql();
  return sql.query(
    `SELECT ${ISSUE_COLUMNS} FROM review_issues i
     JOIN users rb ON rb.id = i.raised_by
     LEFT JOIN users ab ON ab.id = i.addressed_by
     WHERE i.milestone_id = $1
     ORDER BY CASE i.status WHEN 'open' THEN 0 WHEN 'addressed' THEN 1 ELSE 2 END, i.created_at`, [milestoneId]);
}

async function countBlockingIssues(milestoneId) {
  const sql = getSql();
  const rows = await sql`
    SELECT count(*)::int AS n FROM review_issues
    WHERE milestone_id = ${milestoneId} AND status IN ('open', 'addressed')`;
  return rows[0].n;
}

async function decide(milestoneId, reviewerId, decision, comment) {
  const sql = getSql();
  const rows = await sql.query(
    `WITH target AS (
       SELECT m.id,
              (SELECT s.id FROM submissions s WHERE s.milestone_id = m.id AND s.withdrawn_at IS NULL
               ORDER BY s.version DESC LIMIT 1) AS submission_id
       FROM milestones m
       WHERE m.id = $1 AND m.status = 'submitted'
         AND ($3 <> 'approved' OR NOT EXISTS (
               SELECT 1 FROM review_issues i WHERE i.milestone_id = m.id AND i.status IN ('open', 'addressed')))
       FOR UPDATE
     ),
     moved AS (
       UPDATE milestones m
       SET status = $3, reviewed_by = $2, reviewed_at = now(),
           approved_at = CASE WHEN $3 = 'approved' THEN now() ELSE NULL END
       FROM target t WHERE m.id = t.id
       RETURNING m.id
     )
     INSERT INTO reviews (milestone_id, submission_id, reviewer_id, decision, comment)
     SELECT t.id, t.submission_id, $2, $3, $4 FROM target t, moved
     RETURNING id, milestone_id AS "milestoneId", submission_id AS "submissionId", decision, comment, created_at AS "createdAt"`,
    [milestoneId, reviewerId, decision, comment || null]
  );
  return rows[0] || null;
}

async function findIssue(id) {
  const sql = getSql();
  const rows = await sql`
    SELECT i.id, i.milestone_id AS "milestoneId", i.status, m.project_id AS "projectId", m.status AS "milestoneStatus"
    FROM review_issues i JOIN milestones m ON m.id = i.milestone_id
    WHERE i.id = ${id}`;
  return rows[0] || null;
}

async function createIssue(milestoneId, userId, title, detail) {
  const sql = getSql();
  const rows = await sql`
    INSERT INTO review_issues (milestone_id, raised_by, title, detail)
    SELECT m.id, ${userId}, ${title}, ${detail}
    FROM milestones m
    WHERE m.id = ${milestoneId} AND m.status IN ('submitted', 'changes_requested')
    RETURNING id`;
  return rows[0] || null;
}

const ISSUE_MOVES = {
  addressed: { from: ['open'], to: 'addressed' },
  resolve: { from: ['open', 'addressed'], to: 'resolved' },
  reopen: { from: ['addressed', 'resolved'], to: 'open' }
};

async function moveIssue(issueId, action, userId, note) {
  const move = ISSUE_MOVES[action];
  const sql = getSql();
  const rows = await sql.query(
    `UPDATE review_issues i SET
       status = $3,
       response_note = CASE WHEN $2 = 'addressed' THEN $5 ELSE i.response_note END,
       addressed_by  = CASE WHEN $2 = 'addressed' THEN $4 ELSE i.addressed_by END,
       addressed_at  = CASE WHEN $2 = 'addressed' THEN now() ELSE i.addressed_at END,
       resolved_by   = CASE WHEN $2 = 'resolve' THEN $4 WHEN $2 = 'reopen' THEN NULL ELSE i.resolved_by END,
       resolved_at   = CASE WHEN $2 = 'resolve' THEN now() WHEN $2 = 'reopen' THEN NULL ELSE i.resolved_at END,
       updated_at = now()
     FROM milestones m
     WHERE i.id = $1 AND m.id = i.milestone_id
       AND i.status = ANY($6::text[])
       AND m.status <> 'approved'
     RETURNING i.status`,
    [issueId, action, move.to, userId, note || null, `{${move.from.join(',')}}`]
  );
  return rows[0] ? rows[0].status : null;
}

module.exports = {
  BLOCKING,
  ISSUE_MOVES,
  listReviews,
  listIssues,
  countBlockingIssues,
  decide,
  findIssue,
  createIssue,
  moveIssue
};
