const { getSql } = require('../shared/db');

const TYPES = ['proposal', 'prototype', 'report', 'defense'];
const OPEN_FOR_SUBMISSION = ['not_started', 'changes_requested'];

function academicYearOf(date = new Date()) {
  const year = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 8 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

const MILESTONE_COLUMNS = `
  m.id,
  m.project_id    AS "projectId",
  m.type,
  m.position,
  m.academic_year AS "academicYear",
  d.due_date      AS "dueDate",
  m.status,
  m.submitted_at  AS "submittedAt",
  m.late,
  m.reviewed_at   AS "reviewedAt",
  m.approved_at   AS "approvedAt",
  (d.due_date IS NOT NULL AND d.due_date < now() AND m.status <> 'approved') AS overdue,
  (SELECT count(*)::int FROM submissions s WHERE s.milestone_id = m.id AND s.withdrawn_at IS NULL) AS "submissionCount"`;

const MILESTONE_FROM = `
  FROM milestones m
  LEFT JOIN milestone_deadlines d ON d.type = m.type AND d.academic_year = m.academic_year`;

async function createMilestonesForProject(projectId, academicYear = academicYearOf()) {
  const sql = getSql();
  const rows = await sql.query(
    `INSERT INTO milestones (project_id, type, position, academic_year)
     SELECT p.id, t.type, t.position, $2
     FROM projects p
     CROSS JOIN (VALUES ('proposal', 1), ('prototype', 2), ('report', 3), ('defense', 4)) AS t (type, position)
     WHERE p.id = $1 AND p.supervision_status = 'accepted'
     ON CONFLICT (project_id, type) DO NOTHING
     RETURNING id`,
    [projectId, academicYear]
  );
  return rows.length;
}

async function listForProject(projectId) {
  const sql = getSql();
  return sql.query(`SELECT ${MILESTONE_COLUMNS} ${MILESTONE_FROM} WHERE m.project_id = $1 ORDER BY m.position`, [projectId]);
}

async function findById(id) {
  const sql = getSql();
  const rows = await sql.query(`SELECT ${MILESTONE_COLUMNS} ${MILESTONE_FROM} WHERE m.id = $1`, [id]);
  return rows[0] || null;
}

async function previousMilestone(milestone) {
  if (milestone.position === 1) return null;
  const sql = getSql();
  const rows = await sql`
    SELECT status FROM milestones
    WHERE project_id = ${milestone.projectId} AND position = ${milestone.position - 1}`;
  return rows[0] || null;
}

const SUBMISSION_COLUMNS = `
  s.id,
  s.milestone_id AS "milestoneId",
  s.version,
  s.link_url     AS "linkUrl",
  s.file_name    AS "fileName",
  s.file_size    AS "fileSize",
  (s.file_key IS NOT NULL) AS "hasFile",
  s.notes,
  s.late,
  s.submitted_at AS "submittedAt",
  s.withdrawn_at AS "withdrawnAt",
  u.id           AS "submittedById",
  u.name         AS "submittedByName"`;

async function listSubmissions(milestoneId) {
  const sql = getSql();
  return sql.query(
    `SELECT ${SUBMISSION_COLUMNS} FROM submissions s JOIN users u ON u.id = s.submitted_by
     WHERE s.milestone_id = $1 ORDER BY s.version DESC`, [milestoneId]);
}

async function findSubmissionWithKey(id) {
  const sql = getSql();
  const rows = await sql`
    SELECT s.id, s.milestone_id AS "milestoneId", s.file_key AS "fileKey", s.file_name AS "fileName",
           m.project_id AS "projectId"
    FROM submissions s JOIN milestones m ON m.id = s.milestone_id
    WHERE s.id = ${id}`;
  return rows[0] || null;
}

async function submit(milestoneId, userId, { linkUrl, fileKey, fileName, fileSize, notes }) {
  const sql = getSql();
  const rows = await sql.query(
    `WITH target AS (
       SELECT m.id, (d.due_date IS NOT NULL AND now() > d.due_date) AS is_late
       FROM milestones m
       LEFT JOIN milestone_deadlines d ON d.type = m.type AND d.academic_year = m.academic_year
       WHERE m.id = $1
         AND m.status IN ('not_started', 'changes_requested')
         AND (m.position = 1 OR EXISTS (
               SELECT 1 FROM milestones prev
               WHERE prev.project_id = m.project_id AND prev.position = m.position - 1
                 AND prev.status = 'approved'))
       FOR UPDATE OF m
     ),
     added AS (
       INSERT INTO submissions (milestone_id, version, submitted_by, link_url, file_key, file_name, file_size, notes, late)
       SELECT t.id,
              (SELECT coalesce(max(version), 0) + 1 FROM submissions WHERE milestone_id = t.id),
              $2, $3, $4, $5, $6, $7, t.is_late
       FROM target t
       RETURNING id, version, late, submitted_at
     ),
     moved AS (
       UPDATE milestones m SET status = 'submitted', submitted_at = a.submitted_at, late = a.late
       FROM added a WHERE m.id = $1
       RETURNING m.id
     )
     SELECT a.id, a.version, a.late, a.submitted_at AS "submittedAt" FROM added a, moved`,
    [milestoneId, userId, linkUrl || null, fileKey || null, fileName || null, fileSize || null, notes || null]
  );
  return rows[0] || null;
}

async function withdrawLatest(milestoneId) {
  const sql = getSql();
  const rows = await sql.query(
    `WITH latest AS (
       SELECT s.id, s.version FROM submissions s
       JOIN milestones m ON m.id = s.milestone_id
       WHERE s.milestone_id = $1 AND m.status = 'submitted' AND s.withdrawn_at IS NULL
       ORDER BY s.version DESC LIMIT 1
     ),
     gone AS (
       UPDATE submissions s SET withdrawn_at = now(), updated_at = now()
       FROM latest l WHERE s.id = l.id
       RETURNING s.id
     ),
     still_valid AS (
       SELECT count(*)::int AS n FROM submissions
       WHERE milestone_id = $1 AND withdrawn_at IS NULL AND id NOT IN (SELECT id FROM gone)
     )
     UPDATE milestones m
     SET status = CASE WHEN (SELECT n FROM still_valid) = 0 THEN 'not_started' ELSE 'changes_requested' END,
         submitted_at = CASE WHEN (SELECT n FROM still_valid) = 0 THEN NULL ELSE m.submitted_at END,
         late = CASE WHEN (SELECT n FROM still_valid) = 0 THEN false ELSE m.late END
     FROM gone
     WHERE m.id = $1 AND m.status = 'submitted'
     RETURNING m.status`,
    [milestoneId]
  );
  return rows[0] || null;
}

async function listDeadlines(academicYear) {
  const sql = getSql();
  return sql`
    SELECT type, academic_year AS "academicYear", due_date AS "dueDate", updated_at AS "updatedAt"
    FROM milestone_deadlines WHERE academic_year = ${academicYear}
    ORDER BY array_position(ARRAY['proposal','prototype','report','defense'], type)`;
}

async function saveDeadlines(academicYear, dueDates, adminId) {
  const sql = getSql();
  await sql.query(
    `INSERT INTO milestone_deadlines (type, academic_year, due_date, updated_by)
     SELECT t.type, $1, t.due_date, $6
     FROM (VALUES ('proposal', $2::timestamptz), ('prototype', $3::timestamptz),
                  ('report', $4::timestamptz), ('defense', $5::timestamptz)) AS t (type, due_date)
     ON CONFLICT (type, academic_year)
     DO UPDATE SET due_date = EXCLUDED.due_date, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [academicYear, ...TYPES.map((type) => dueDates[type].toISOString()), adminId]
  );
  return listDeadlines(academicYear);
}

module.exports = {
  TYPES,
  OPEN_FOR_SUBMISSION,
  academicYearOf,
  createMilestonesForProject,
  listForProject,
  findById,
  previousMilestone,
  listSubmissions,
  findSubmissionWithKey,
  submit,
  withdrawLatest,
  listDeadlines,
  saveDeadlines
};
