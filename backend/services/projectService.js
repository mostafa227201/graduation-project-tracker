const { getSql } = require('../shared/db');

const TEAM_MIN = 2;
const TEAM_MAX = 4;
const EDITABLE_STATUSES = ['pending', 'declined'];

const PROJECT_COLUMNS = `
  p.id,
  p.title,
  p.description,
  p.team_name              AS "teamName",
  p.repo_url               AS "repoUrl",
  p.supervision_status     AS "supervisionStatus",
  p.supervision_note       AS "supervisionNote",
  p.supervision_decided_at AS "supervisionDecidedAt",
  p.created_at             AS "createdAt",
  p.updated_at             AS "updatedAt",
  s.id                     AS "supervisorId",
  s.name                   AS "supervisorName",
  (SELECT count(*)::int FROM project_members pm WHERE pm.project_id = p.id) AS "memberCount"`;

function isEditable(project) {
  return EDITABLE_STATUSES.includes(project.supervisionStatus);
}

async function isSupervisor(userId) {
  const sql = getSql();
  const rows = await sql`SELECT 1 FROM users WHERE id = ${userId} AND role = 'supervisor' AND active`;
  return rows.length > 0;
}

async function findProjectIdForStudent(userId) {
  const sql = getSql();
  const rows = await sql`SELECT project_id FROM project_members WHERE user_id = ${userId}`;
  return rows[0] ? rows[0].project_id : null;
}

async function isMember(projectId, userId) {
  const sql = getSql();
  const rows = await sql`
    SELECT 1 FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}`;
  return rows.length > 0;
}

async function createProject(user, input) {
  const sql = getSql();
  const rows = await sql`
    WITH new_project AS (
      INSERT INTO projects (title, description, team_name, repo_url, supervisor_id, created_by)
      VALUES (${input.title}, ${input.description}, ${input.teamName}, ${input.repoUrl},
              ${input.supervisorId}, ${user.id})
      RETURNING id
    ), new_member AS (
      INSERT INTO project_members (project_id, user_id)
      SELECT id, ${user.id} FROM new_project
    )
    SELECT id FROM new_project`;
  return getProjectById(rows[0].id);
}

async function getProjectById(id) {
  const sql = getSql();
  const rows = await sql.query(
    `SELECT ${PROJECT_COLUMNS}
     FROM projects p JOIN users s ON s.id = p.supervisor_id
     WHERE p.id = $1`,
    [id]
  );
  return rows[0] || null;
}

function likePattern(text) {
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

async function listProjects(user, { search, status }) {
  const sql = getSql();
  const conditions = [];
  const params = [];

  if (user.role === 'student') {
    params.push(user.id);
    conditions.push(`EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = $${params.length})`);
  } else if (user.role === 'supervisor') {
    params.push(user.id);
    conditions.push(`p.supervisor_id = $${params.length}`);
  } else if (user.role !== 'admin') {
    return [];
  }

  if (search) {
    params.push(likePattern(search));
    conditions.push(`(p.title ILIKE $${params.length} OR p.team_name ILIKE $${params.length})`);
  }
  if (status) {
    params.push(status);
    conditions.push(`p.supervision_status = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return sql.query(
    `SELECT ${PROJECT_COLUMNS}
     FROM projects p JOIN users s ON s.id = p.supervisor_id
     ${where}
     ORDER BY p.created_at DESC
     LIMIT 100`,
    params
  );
}

async function getProjectForUser(user, projectId) {
  const project = await getProjectById(projectId);
  if (!project) return null;
  if (user.role === 'admin') return project;
  if (user.role === 'supervisor' && project.supervisorId === user.id) return project;
  if (user.role === 'student' && (await isMember(project.id, user.id))) return project;
  return null;
}

async function listMembers(projectId) {
  const sql = getSql();
  return sql`
    SELECT u.id, u.name, u.email, m.joined_at AS "joinedAt"
    FROM project_members m JOIN users u ON u.id = m.user_id
    WHERE m.project_id = ${projectId}
    ORDER BY m.joined_at`;
}

async function updateProject(projectId, fields) {
  const sql = getSql();
  const rows = await sql`
    UPDATE projects SET
      title       = ${fields.title},
      description = ${fields.description},
      team_name   = ${fields.teamName},
      repo_url    = ${fields.repoUrl},
      supervisor_id = ${fields.supervisorId},
      supervision_status = CASE
        WHEN supervision_status = 'declined' AND supervisor_id <> ${fields.supervisorId} THEN 'pending'
        ELSE supervision_status END,
      supervision_note = CASE
        WHEN supervision_status = 'declined' AND supervisor_id <> ${fields.supervisorId} THEN NULL
        ELSE supervision_note END,
      supervision_decided_at = CASE
        WHEN supervision_status = 'declined' AND supervisor_id <> ${fields.supervisorId} THEN NULL
        ELSE supervision_decided_at END,
      repo_status = CASE WHEN repo_url IS DISTINCT FROM ${fields.repoUrl} THEN NULL ELSE repo_status END,
      repo_checked_at = CASE WHEN repo_url IS DISTINCT FROM ${fields.repoUrl} THEN NULL ELSE repo_checked_at END,
      updated_at = now()
    WHERE id = ${projectId} AND supervision_status IN ('pending', 'declined')
    RETURNING id`;
  return rows[0] ? getProjectById(projectId) : null;
}

async function decideSupervision(projectId, supervisorId, decision, note) {
  const sql = getSql();
  const rows = await sql`
    UPDATE projects SET
      supervision_status = ${decision},
      supervision_note = ${note},
      supervision_decided_at = now(),
      updated_at = now()
    WHERE id = ${projectId}
      AND supervisor_id = ${supervisorId}
      AND supervision_status = 'pending'
      AND (${decision} <> 'accepted'
           OR (SELECT count(*) FROM project_members m WHERE m.project_id = ${projectId}) >= ${TEAM_MIN})
    RETURNING id`;
  return rows[0] ? getProjectById(projectId) : null;
}

async function reassignSupervisor(projectId, supervisorId) {
  const sql = getSql();
  const rows = await sql`
    UPDATE projects SET supervisor_id = ${supervisorId}, updated_at = now()
    WHERE id = ${projectId}
    RETURNING id`;
  return rows[0] ? getProjectById(projectId) : null;
}

async function leaveProject(projectId, userId) {
  const sql = getSql();
  const rows = await sql`
    DELETE FROM project_members m
    WHERE m.project_id = ${projectId} AND m.user_id = ${userId}
      AND EXISTS (SELECT 1 FROM projects p WHERE p.id = ${projectId}
                  AND p.supervision_status IN ('pending', 'declined'))
      AND (SELECT count(*) FROM project_members x WHERE x.project_id = ${projectId}) > 1
    RETURNING m.user_id`;
  return rows.length > 0;
}

async function getRepoCache(projectId) {
  const sql = getSql();
  const rows = await sql`
    SELECT repo_url AS "repoUrl", repo_status AS "status",
           repo_last_commit_at AS "lastCommitAt", repo_commits_14d AS "commitsLast14Days",
           repo_checked_at AS "checkedAt"
    FROM projects WHERE id = ${projectId}`;
  return rows[0] || null;
}

async function saveRepoCache(projectId, activity) {
  const sql = getSql();
  await sql`
    UPDATE projects SET
      repo_status = ${activity.status},
      repo_last_commit_at = ${activity.lastCommitAt},
      repo_commits_14d = ${activity.commitsLast14Days},
      repo_checked_at = now()
    WHERE id = ${projectId}`;
}

module.exports = {
  TEAM_MIN,
  TEAM_MAX,
  isEditable,
  isSupervisor,
  findProjectIdForStudent,
  isMember,
  createProject,
  getProjectById,
  listProjects,
  getProjectForUser,
  listMembers,
  updateProject,
  decideSupervision,
  reassignSupervisor,
  leaveProject,
  getRepoCache,
  saveRepoCache,
  likePattern
};
