const { getSql } = require('../shared/db');

const EXPIRY_DAYS = 7;

const INVITATION_COLUMNS = `
  i.id,
  i.project_id   AS "projectId",
  i.email,
  CASE WHEN i.status = 'pending' AND i.expires_at <= now() THEN 'expired' ELSE i.status END AS status,
  i.created_at   AS "createdAt",
  i.expires_at   AS "expiresAt",
  i.responded_at AS "respondedAt",
  inviter.name   AS "invitedByName"`;

async function countOpenInvitations(projectId) {
  const sql = getSql();
  const rows = await sql`
    SELECT count(*)::int AS n FROM invitations
    WHERE project_id = ${projectId} AND status = 'pending' AND expires_at > now()`;
  return rows[0].n;
}

async function isEmailMember(projectId, email) {
  const sql = getSql();
  const rows = await sql`
    SELECT 1 FROM project_members m JOIN users u ON u.id = m.user_id
    WHERE m.project_id = ${projectId} AND u.email = ${email}`;
  return rows.length > 0;
}

async function closeExpired(projectId, email) {
  const sql = getSql();
  await sql`
    UPDATE invitations SET status = 'cancelled', responded_at = now()
    WHERE project_id = ${projectId} AND email = ${email}
      AND status = 'pending' AND expires_at <= now()`;
}

async function createInvitation(projectId, email, invitedBy) {
  const sql = getSql();
  await closeExpired(projectId, email);
  const rows = await sql`
    INSERT INTO invitations (project_id, email, invited_by, expires_at)
    VALUES (${projectId}, ${email}, ${invitedBy}, now() + make_interval(days => ${EXPIRY_DAYS}))
    RETURNING id`;
  return findById(rows[0].id);
}

async function findById(id) {
  const sql = getSql();
  const rows = await sql.query(
    `SELECT ${INVITATION_COLUMNS}
     FROM invitations i JOIN users inviter ON inviter.id = i.invited_by
     WHERE i.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function listForProject(projectId) {
  const sql = getSql();
  return sql.query(
    `SELECT ${INVITATION_COLUMNS}
     FROM invitations i JOIN users inviter ON inviter.id = i.invited_by
     WHERE i.project_id = $1
     ORDER BY i.created_at DESC
     LIMIT 50`,
    [projectId]
  );
}

async function listMine(email) {
  const sql = getSql();
  return sql.query(
    `SELECT ${INVITATION_COLUMNS},
            p.title AS "projectTitle", p.team_name AS "teamName",
            (SELECT count(*)::int FROM project_members m WHERE m.project_id = p.id) AS "memberCount"
     FROM invitations i
     JOIN users inviter ON inviter.id = i.invited_by
     JOIN projects p ON p.id = i.project_id
     WHERE i.email = $1 AND i.status = 'pending' AND i.expires_at > now()
     ORDER BY i.created_at DESC`,
    [email]
  );
}

async function cancelInvitation(id, projectId) {
  const sql = getSql();
  const rows = await sql`
    UPDATE invitations SET status = 'cancelled', responded_at = now()
    WHERE id = ${id} AND project_id = ${projectId} AND status = 'pending'
    RETURNING id`;
  return rows.length > 0;
}

async function declineInvitation(id, email) {
  const sql = getSql();
  const rows = await sql`
    UPDATE invitations SET status = 'declined', responded_at = now()
    WHERE id = ${id} AND email = ${email} AND status = 'pending' AND expires_at > now()
    RETURNING id`;
  return rows.length > 0;
}

async function acceptInvitation(id, user) {
  const sql = getSql();
  const rows = await sql`
    WITH inv AS (
      SELECT i.id, i.project_id
      FROM invitations i JOIN projects p ON p.id = i.project_id
      WHERE i.id = ${id} AND i.email = ${user.email}
        AND i.status = 'pending' AND i.expires_at > now()
        AND p.supervision_status IN ('pending', 'declined')
    ), joined AS (
      INSERT INTO project_members (project_id, user_id)
      SELECT project_id, ${user.id} FROM inv
      RETURNING project_id
    ), marked AS (
      UPDATE invitations SET status = 'accepted', responded_at = now()
      WHERE id IN (SELECT id FROM inv)
      RETURNING id
    )
    SELECT project_id AS "projectId" FROM joined`;
  return rows[0] ? rows[0].projectId : null;
}

async function cancelOtherInvitations(email, keepId) {
  const sql = getSql();
  await sql`
    UPDATE invitations SET status = 'cancelled', responded_at = now()
    WHERE email = ${email} AND status = 'pending' AND id <> ${keepId}`;
}

module.exports = {
  EXPIRY_DAYS,
  countOpenInvitations,
  isEmailMember,
  createInvitation,
  findById,
  listForProject,
  listMine,
  cancelInvitation,
  declineInvitation,
  acceptInvitation,
  cancelOtherInvitations
};
