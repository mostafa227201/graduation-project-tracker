const { neon } = require('@neondatabase/serverless');
const { getConfig } = require('./config');

let sql = null;
let sqlUrl = null;

function getSql() {
  const { databaseUrl } = getConfig();
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');
  if (!sql || sqlUrl !== databaseUrl) {
    sql = neon(databaseUrl);
    sqlUrl = databaseUrl;
  }
  return sql;
}

const UNIQUE_VIOLATION = '23505';

module.exports = { getSql, UNIQUE_VIOLATION };
