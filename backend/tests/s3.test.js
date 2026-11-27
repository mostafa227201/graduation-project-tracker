const { B, assert, psql, req, call, t, eq, u, finish, logs } = require('./common');
const { settings } = require(`${B}/shared/config`);
const users = require(`${B}/services/userService`);
const events = require(`${B}/shared/events`);
const snapshots = require(`${B}/shared/snapshots`);
const projC = require(`${B}/controllers/projects`);
const invC = require(`${B}/controllers/invitations`);
const msC = require(`${B}/controllers/milestones`);
const msS = require(`${B}/services/milestoneService`);
const rvC = require(`${B}/controllers/reviews`);
const rvS = require(`${B}/services/reviewService`);
const { onProjectAccepted } = require(`${B}/services/milestoneEvents`);
const { onMilestoneSubmitted, runRiskSnapshot } = require(`${B}/services/reviewEvents`);
events.subscribeLocal('ProjectAccepted', onProjectAccepted);
events.subscribeLocal('MilestoneSubmitted', onMilestoneSubmitted);
const notes = () => logs.map((l) => { try { return JSON.parse(l); } catch { return {}; } }).filter((l) => l.event === 'notification.local');

(async () => {
  const pw = 'Password123!';
  const mk = (n, e, r) => users.createUser({ name: n, email: e, password: pw, role: r });
  const sup = await mk('Dr Review', 'r-sup@uni.edu', 'supervisor');
  const sup2 = await mk('Dr Else', 'r-sup2@uni.edu', 'supervisor');
  const admin = await mk('Admin R', 'r-admin@uni.edu', 'admin');
  const [a, b, c, d] = [await mk('R A', 'ra@uni.edu', 'student'), await mk('R B', 'rb@uni.edu', 'student'),
    await mk('R C', 'rc@uni.edu', 'student'), await mk('R D', 'rd@uni.edu', 'student')];
  const team = async (x, y, title, s = sup) => {
    const p = (await call(projC.createProject, req({ user: u(x), body: { title, description: 'Review test project.', teamName: `Team ${title}`, supervisorId: s.id } }))).body;
    const i = (await call(invC.createInvitation, req({ user: u(x), params: { id: String(p.id) }, body: { email: y.email } }))).body;
    await call(invC.respondToInvitation, req({ user: u(y), params: { id: String(i.id) }, body: { decision: 'accepted' } }));
    await call(projC.decideSupervision, req({ user: u(s), params: { id: String(p.id) }, body: { decision: 'accepted' } }));
    return p;
  };
  const P = await team(a, b, 'Alpha');
  const Q = await team(c, d, 'Beta', sup2);
  await call(msC.saveDeadlines, req({ user: u(admin), params: { year: msS.academicYearOf() },
    body: { proposal: '2027-01-10T00:00:00Z', prototype: '2027-02-20T00:00:00Z', report: '2027-04-30T00:00:00Z', defense: '2027-06-15T00:00:00Z' } }));
  const ms = (await call(msC.listMilestones, req({ user: u(a), query: { projectId: String(P.id) } }))).body.milestones;
  const m1 = ms[0];
  const sub = (m, link) => call(msC.createSubmission, req({ user: u(a), params: { id: String(m.id) }, body: { linkUrl: link } }));
  const review = (who, body) => call(rvC.createReview, req({ user: u(who), body }));
  const raise = (who, body) => call(rvC.createIssue, req({ user: u(who), body }));
  const move = (who, id, body) => call(rvC.updateIssue, req({ user: u(who), params: { id: String(id) }, body }));
  const hist = (who, m = m1) => call(rvC.getHistory, req({ user: u(who), query: { milestoneId: String(m.id) } }));

  await t('review before anything is submitted -> 409', async () => eq(await review(sup, { milestoneId: m1.id, decision: 'approved' }), '409 INVALID_TRANSITION'));
  await t('submission sends a "review waiting" notification to the supervisor (SNS)', async () => {
    eq(await sub(m1, 'https://drive.google.com/v1'), '201');
    const n = notes().pop(); assert.strictEqual(n.eventType, 'MilestoneSubmitted'); assert.strictEqual(n.audience, 'supervisor'); assert.strictEqual(n.milestoneType, 'proposal');
  });
  await t('history starts empty; other team 404; admin can read', async () => {
    const r = await hist(b); eq(r, '200'); assert.strictEqual(r.body.reviews.length, 0);
    eq(await hist(c), '404 MILESTONE_NOT_FOUND'); eq(await hist(admin), '200');
  });
  await t('other supervisor / admin cannot review -> 404', async () => {
    eq(await review(sup2, { milestoneId: m1.id, decision: 'approved' }), '404 MILESTONE_NOT_FOUND');
    eq(await review(admin, { milestoneId: m1.id, decision: 'approved' }), '404 MILESTONE_NOT_FOUND');
  });
  await t('bad decision / changes without comment / extra field -> 400', async () => {
    eq(await review(sup, { milestoneId: m1.id, decision: 'rejected' }), '400 VALIDATION_ERROR');
    eq(await review(sup, { milestoneId: m1.id, decision: 'changes_requested' }), '400 VALIDATION_ERROR');
    eq(await review(sup, { milestoneId: m1.id, decision: 'approved', reviewerId: 1 }), '400 VALIDATION_ERROR');
  });
  let issue;
  await t('supervisor raises an issue; validation and other supervisor checked', async () => {
    eq(await raise(sup, { milestoneId: m1.id, title: 'x' }), '400 VALIDATION_ERROR');
    eq(await raise(sup2, { milestoneId: m1.id, title: 'Scope unclear' }), '404 MILESTONE_NOT_FOUND');
    const r = await raise(sup, { milestoneId: m1.id, title: 'Scope is unclear', detail: 'Section 2 mixes two ideas.' });
    eq(r, '201'); issue = r.body; assert.strictEqual(issue.status, 'open'); assert.strictEqual(issue.raisedByName, 'Dr Review');
  });
  await t('approve with an open issue -> 409 OPEN_ISSUES', async () => eq(await review(sup, { milestoneId: m1.id, decision: 'approved' }), '409 OPEN_ISSUES'));
  await t('database rule also blocks it (approve straight through the service)', async () => assert.strictEqual(await rvS.decide(m1.id, sup.id, 'approved', null), null));
  await t('request changes -> milestone changes_requested; team notified without the comment text', async () => {
    const r = await review(sup, { milestoneId: m1.id, decision: 'changes_requested', comment: 'Please narrow the scope.' });
    eq(r, '201'); assert.strictEqual(psql(`select status from milestones where id=${m1.id}`), 'changes_requested');
    const n = notes().pop(); assert.strictEqual(n.audience, 'team'); assert.strictEqual(n.decision, 'changes_requested');
    assert.ok(!JSON.stringify(n).includes('narrow the scope'));
  });
  await t('review twice -> 409', async () => eq(await review(sup, { milestoneId: m1.id, decision: 'approved' }), '409 INVALID_TRANSITION'));
  await t('issue rules: who may do what', async () => {
    eq(await move(a, issue.id, { action: 'addressed' }), '400 VALIDATION_ERROR');
    eq(await move(sup, issue.id, { action: 'addressed', note: 'done' }), '403 FORBIDDEN');
    eq(await move(a, issue.id, { action: 'resolve' }), '403 FORBIDDEN');
    eq(await move(c, issue.id, { action: 'addressed', note: 'done' }), '404 ISSUE_NOT_FOUND');
    eq(await move(sup2, issue.id, { action: 'resolve' }), '404 ISSUE_NOT_FOUND');
    eq(await move(a, issue.id, { action: 'delete' }), '400 VALIDATION_ERROR');
    eq(await move(a, issue.id, { action: 'addressed', note: 'done', status: 'resolved' }), '400 VALIDATION_ERROR');
  });
  await t('team marks it addressed; again -> 409', async () => {
    const r = await move(b, issue.id, { action: 'addressed', note: 'Rewrote section 2 around one idea.' });
    eq(r, '200'); assert.strictEqual(r.body.status, 'addressed'); assert.strictEqual(r.body.addressedByName, 'R B');
    eq(await move(a, issue.id, { action: 'addressed', note: 'again' }), '409 INVALID_TRANSITION');
  });
  await t('resubmit; "addressed" still blocks approval until the supervisor resolves it', async () => {
    eq(await sub(m1, 'https://drive.google.com/v2'), '201');
    eq(await review(sup, { milestoneId: m1.id, decision: 'approved' }), '409 OPEN_ISSUES');
  });
  await t('supervisor reopens, then resolves', async () => {
    let r = await move(sup, issue.id, { action: 'reopen' }); eq(r, '200'); assert.strictEqual(r.body.status, 'open');
    r = await move(sup, issue.id, { action: 'resolve' }); eq(r, '200'); assert.strictEqual(r.body.status, 'resolved'); assert.ok(r.body.resolvedAt);
  });
  await t('approve -> approved, linked to version 2', async () => {
    const r = await review(sup, { milestoneId: m1.id, decision: 'approved', comment: 'Good.' });
    eq(r, '201'); assert.strictEqual(psql(`select status from milestones where id=${m1.id}`), 'approved');
    const h = await hist(a); assert.strictEqual(h.body.reviews.length, 2);
    assert.deepStrictEqual(h.body.reviews.map((x) => `${x.decision}:v${x.submissionVersion}`), ['approved:v2', 'changes_requested:v1']);
    assert.strictEqual(h.body.blockingIssues, 0);
  });
  await t('after approval: issues closed, no new issues, team can move to prototype', async () => {
    eq(await move(sup, issue.id, { action: 'reopen' }), '409 MILESTONE_APPROVED');
    eq(await raise(sup, { milestoneId: m1.id, title: 'Late thought' }), '409 INVALID_TRANSITION');
    eq(await sub(ms[1], 'https://drive.google.com/proto'), '201');
  });

  const risk = (who, query = {}) => call(rvC.riskReport, req({ user: u(who), query }));
  const find = (r, id) => r.body.projects.find((p) => p.projectId === id);
  await t('on track: low risk except "no repository" reason', async () => {
    const r = await risk(admin); eq(r, '200'); const p = find(r, P.id);
    assert.strictEqual(p.level, 'low'); assert.strictEqual(p.behindSchedule, false); assert.deepStrictEqual(p.reasons, ['No GitHub repository linked']);
    assert.strictEqual(p.nextMilestone, 'prototype'); assert.strictEqual(p.approvedMilestones, 1);
  });
  await t('one overdue milestone -> behind schedule, medium', async () => {
    psql(`update milestone_deadlines set due_date = now() - interval '1 day' where type='prototype'`);
    const p = find(await risk(admin), P.id); assert.strictEqual(p.behindSchedule, true); assert.strictEqual(p.level, 'medium'); assert.strictEqual(p.score, 4);
  });
  await t('private repo: activity unknown, no points; idle public repo: +2', async () => {
    psql(`update projects set repo_url='https://github.com/x/y', repo_status='private_or_missing' where id=${P.id}`);
    let p = find(await risk(admin), P.id); assert.strictEqual(p.score, 3); assert.ok(p.reasons.some((x) => /unknown/.test(x)));
    psql(`update projects set repo_status='ok', repo_commits_14d=0 where id=${P.id}`);
    p = find(await risk(admin), P.id); assert.strictEqual(p.score, 5); assert.strictEqual(p.level, 'high');
  });
  await t('stale open issue (> 7 days) adds a point', async () => {
    const r = await raise(sup, { milestoneId: ms[1].id, title: 'Missing tests' }); eq(r, '201');
    psql(`update review_issues set created_at = now() - interval '8 days' where id=${r.body.id}`);
    const p = find(await risk(admin), P.id); assert.strictEqual(p.score, 6); assert.strictEqual(p.openIssues, 1);
  });
  await t('filters and access: supervisor sees own projects only; bad filter -> 400', async () => {
    assert.strictEqual((await risk(admin)).body.projects.length, 2);
    let r = await risk(sup); assert.deepStrictEqual(r.body.projects.map((p) => p.projectId), [P.id]);
    r = await risk(sup2); assert.deepStrictEqual(r.body.projects.map((p) => p.projectId), [Q.id]);
    r = await risk(admin, { level: 'high' }); assert.deepStrictEqual(r.body.projects.map((p) => p.projectId), [P.id]);
    r = await risk(admin, { behind: 'true' }); assert.strictEqual(r.body.totals.behindSchedule, r.body.projects.length);
    eq(await risk(admin, { level: 'critical' }), '400 VALIDATION_ERROR');
  });
  await t('risk history: disabled locally, other team 404', async () => {
    const r = await call(rvC.riskHistory, req({ user: u(a), query: { projectId: String(P.id) } }));
    eq(r, '200'); assert.strictEqual(r.body.historyEnabled, false); assert.strictEqual(r.body.current.level, 'high');
    eq(await call(rvC.riskHistory, req({ user: u(c), query: { projectId: String(P.id) } })), '404 PROJECT_NOT_FOUND');
  });

  const table = [];
  snapshots.setClientForTests({ send: async (cmd) => {
    const i = cmd.input;
    if (cmd.constructor.name === 'PutCommand') {
      const k = table.findIndex((x) => x.projectId === i.Item.projectId && x.snapshotDate === i.Item.snapshotDate);
      if (k >= 0) table[k] = i.Item; else table.push(i.Item); return {};
    }
    const p = i.ExpressionAttributeValues[':p']; const since = i.ExpressionAttributeValues[':since'] || '';
    let items = table.filter((x) => x.projectId === p && x.snapshotDate >= since).sort((x, y) => x.snapshotDate.localeCompare(y.snapshotDate));
    if (i.ScanIndexForward === false) items = items.reverse();
    return { Items: i.Limit ? items.slice(0, i.Limit) : items };
  } });
  settings.snapshotsTable = 'gpt-risk-snapshots';
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  await t('nightly job saves one record per project and alerts on new high risk', async () => {
    const before = notes().length;
    const s = await runRiskSnapshot(yesterday);
    assert.strictEqual(s.saved, 2); assert.strictEqual(s.high, 1); assert.strictEqual(s.alerts, 1);
    const n = notes().slice(before).find((x) => x.eventType === 'ProjectHighRisk'); assert.strictEqual(n.projectId, P.id); assert.strictEqual(n.audience, 'admin');
  });
  await t('still high the next day -> no second alert; rerun same day -> overwrite, no alert', async () => {
    assert.strictEqual((await runRiskSnapshot(today)).alerts, 0);
    assert.strictEqual((await runRiskSnapshot(today)).alerts, 0);
    assert.strictEqual(table.filter((x) => x.projectId === P.id).length, 2);
  });
  await t('history endpoint returns snapshots in date order', async () => {
    const r = await call(rvC.riskHistory, req({ user: u(sup), query: { projectId: String(P.id) } }));
    eq(r, '200'); assert.strictEqual(r.body.historyEnabled, true); assert.deepStrictEqual(r.body.snapshots.map((x) => x.snapshotDate), [yesterday, today]);
  });
  await t('admin can run the snapshot on demand (for the demo)', async () => { const r = await call(rvC.snapshotNow, req({ user: u(admin) })); eq(r, '200'); assert.strictEqual(r.body.projects, 2); });
  await t('logs contain no comments, notes or links', async () => {
    const all = logs.join('\n'); assert.ok(!all.includes('narrow the scope') && !all.includes('Rewrote section') && !all.includes('drive.google.com'));
    assert.ok(all.includes('review.decided') && all.includes('issue.updated') && all.includes('risk.snapshot'));
  });
  finish();
})();
