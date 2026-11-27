const { spawnSync } = require('child_process');
const { psqlCommand } = require('./psql-command');

function lit(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  return "E'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false; } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function convert(value) {
  if (/^-?\d+$/.test(value)) return Number(value);
  if (value === '') return null;
  if (value === 't') return true;
  if (value === 'f') return false;
  return value;
}

function run(text, params) {
  const filled = text.replace(/\$(\d+)/g, (_, n) => lit(params[Number(n) - 1]));
  const [cmd, ...base] = psqlCommand();
  const r = spawnSync(cmd, [...base, '-U', 'app_user', '-d', 'gpt', '-q', '--csv', '-v', 'ON_ERROR_STOP=1', '-c', filled], { encoding: 'utf8' });
  if (r.status !== 0) {
    const error = new Error((r.stderr || String(r.error)).trim());
    if (/duplicate key/.test(r.stderr)) error.code = '23505';
    else if (/TEAM_FULL/.test(r.stderr)) error.code = 'P0001';
    throw error;
  }
  const rows = parseCsv(r.stdout.trimEnd() + (r.stdout.trim() ? '\n' : ''));
  if (!rows.length) return [];
  const [head, ...data] = rows;
  return data.map((cols) => Object.fromEntries(head.map((k, i) => [k, convert(cols[i])])));
}

function neon() {
  const sql = async (strings, ...values) => {
    let text = strings[0];
    values.forEach((v, i) => { text += `$${i + 1}${strings[i + 1]}`; });
    return run(text, values);
  };
  sql.query = async (text, params = []) => run(text, params);
  return sql;
}

module.exports = { neon };
