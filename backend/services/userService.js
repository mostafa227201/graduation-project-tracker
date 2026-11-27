const bcrypt = require('bcryptjs');
const { getSql } = require('../shared/db');

const BCRYPT_COST = 12;

let dummyHash = null;
async function getDummyHash() {
  if (!dummyHash) dummyHash = await bcrypt.hash('not-a-real-password', BCRYPT_COST);
  return dummyHash;
}

function toPublicUser(row) {
  return { id: row.id, name: row.name, email: row.email, role: row.role, active: row.active };
}

async function createUser({ name, email, password, role }) {
  const sql = getSql();
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const rows = await sql`
    INSERT INTO users (name, email, password_hash, role)
    VALUES (${name.trim()}, ${email.trim().toLowerCase()}, ${passwordHash}, ${role})
    RETURNING id, name, email, role, active`;
  return toPublicUser(rows[0]);
}

async function checkCredentials(email, password) {
  const sql = getSql();
  const rows = await sql`
    SELECT id, name, email, role, active, password_hash
    FROM users
    WHERE email = ${email.trim().toLowerCase()}`;
  const user = rows[0];

  const matches = await bcrypt.compare(password, user ? user.password_hash : await getDummyHash());
  return user && matches ? toPublicUser(user) : null;
}

async function findById(id) {
  const sql = getSql();
  const rows = await sql`SELECT id, name, email, role, active FROM users WHERE id = ${id}`;
  return rows[0] ? toPublicUser(rows[0]) : null;
}

async function getAuthState(id) {
  return findById(id);
}

async function listSupervisors() {
  const sql = getSql();
  return sql`SELECT id, name FROM users WHERE role = 'supervisor' AND active ORDER BY name`;
}

function likePattern(text) {
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

async function listUsers({ role, search, active }) {
  const sql = getSql();
  const conditions = [];
  const params = [];
  if (role) {
    params.push(role);
    conditions.push(`u.role = $${params.length}`);
  }
  if (search) {
    params.push(likePattern(search));
    conditions.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (active !== undefined) {
    params.push(active);
    conditions.push(`u.active = $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return sql.query(
    `SELECT u.id, u.name, u.email, u.role, u.active, u.created_at AS "createdAt",
            (SELECT m.project_id FROM project_members m WHERE m.user_id = u.id) AS "projectId"
     FROM users u
     ${where}
     ORDER BY u.role, u.name
     LIMIT 200`,
    params
  );
}

async function setActive(id, active) {
  const sql = getSql();
  const rows = await sql`
    UPDATE users SET active = ${active}
    WHERE id = ${id}
    RETURNING id, name, email, role, active`;
  return rows[0] ? toPublicUser(rows[0]) : null;
}

async function countActiveAdmins() {
  const sql = getSql();
  const rows = await sql`SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND active`;
  return rows[0].n;
}

module.exports = {
  createUser,
  checkCredentials,
  findById,
  getAuthState,
  listSupervisors,
  listUsers,
  setActive,
  countActiveAdmins
};
