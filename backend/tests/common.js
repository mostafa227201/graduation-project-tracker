const path = require('path');
const Module = require('module');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { psqlCommand } = require('./stubs/psql-command');

const B = path.join(__dirname, '..');

const stub = path.join(__dirname, 'stubs', 'neon-psql.js');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === '@neondatabase/serverless') return stub;
  return resolve.call(this, request, ...rest);
};
for (const name of ['APP_SECRET_ID', 'EVENT_BUS_NAME', 'SUBMISSIONS_BUCKET', 'REVIEW_TOPIC_ARN', 'SNAPSHOTS_TABLE', 'S3_PUBLIC_ENDPOINT']) delete process.env[name];
process.env.NODE_ENV = 'test';
const cfg = require(`${B}/shared/config`);
cfg.setConfigForTests({ DATABASE_URL: 'postgres://local/test', JWT_SECRET: 'x'.repeat(40) });
const logs = [];
console.log = (l) => logs.push(l); console.warn = (l) => logs.push(l); console.error = (l) => logs.push(l);
const out = (...a) => process.stdout.write(a.join(' ') + '\n');
const psql = (q) => {
  const [cmd, ...base] = psqlCommand();
  const r = spawnSync(cmd, [...base, '-U', 'postgres', '-d', 'gpt', '-Atc', q], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim();
};
function req({ body = {}, query = {}, params = {}, user, headers = {}, type = 'application/json' } = {}) {
  return { body, query, params, user, requestId: 't', ip: '1.2.3.4', path: '/x',
    get: (h) => headers[h.toLowerCase()], is: (t) => (type === t ? t : false) };
}
function res() {
  const r = { statusCode: 200, body: undefined, headers: {} };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.location = (l) => { r.headers.location = l; return r; };
  r.setHeader = () => r; r.end = () => r;
  return r;
}
async function call(handler, rq) { const rs = res(); await handler(rq, rs, (e) => { if (e) throw e; }); return rs; }
const code = (r) => r.body && r.body.error ? `${r.statusCode} ${r.body.error.code}` : String(r.statusCode);
const stats = { passed: 0, failed: 0 };
async function t(name, fn) {
  try { await fn(); stats.passed++; out('PASS', name); }
  catch (e) { stats.failed++; out('FAIL', name, '\n    ', e.message.split('\n')[0]); }
}
const eq = (r, expected) => assert.strictEqual(code(r), expected, `got ${code(r)} ${JSON.stringify(r.body)}`);
const u = (x) => ({ id: x.id, role: x.role, email: x.email, name: x.name });
function finish() { out(`\n${stats.passed} passed, ${stats.failed} failed`); process.exit(stats.failed ? 1 : 0); }
module.exports = { B, assert, cfg, logs, out, psql, req, res, call, code, t, eq, u, finish, stats };
