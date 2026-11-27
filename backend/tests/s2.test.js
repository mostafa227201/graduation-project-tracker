const { B, assert, psql, req, call, t, eq, u, finish, logs } = require('./common');
const { settings } = require(`${B}/shared/config`);
const users = require(`${B}/services/userService`);
const events = require(`${B}/shared/events`);
const storage = require(`${B}/shared/storage`);
const projC = require(`${B}/controllers/projects`);
const invC = require(`${B}/controllers/invitations`);
const msC = require(`${B}/controllers/milestones`);
const msS = require(`${B}/services/milestoneService`);
const { onProjectAccepted } = require(`${B}/services/milestoneEvents`);

const submitted = [];
events.subscribeLocal('ProjectAccepted', onProjectAccepted);
events.subscribeLocal('MilestoneSubmitted', async (d) => { submitted.push(d); });

(async () => {
  const pw = 'Password123!';
  const mk = (name, email, role) => users.createUser({ name, email, password: pw, role });
  const sup = await mk('Dr S2', 's2sup@uni.edu', 'supervisor');
  const sup2 = await mk('Dr Other', 's2sup2@uni.edu', 'supervisor');
  const admin = await mk('Admin S2', 's2admin@uni.edu', 'admin');
  const [a, b, c, d] = [await mk('S2 A', 's2a@uni.edu', 'student'), await mk('S2 B', 's2b@uni.edu', 'student'),
    await mk('S2 C', 's2c@uni.edu', 'student'), await mk('S2 D', 's2d@uni.edu', 'student')];

  const makeTeam = async (x, y, title) => {
    const p = (await call(projC.createProject, req({ user: u(x), body: { title, description: 'Milestone test project.', teamName: 'Team S2', supervisorId: sup.id } }))).body;
    const i = (await call(invC.createInvitation, req({ user: u(x), params: { id: String(p.id) }, body: { email: y.email } }))).body;
    await call(invC.respondToInvitation, req({ user: u(y), params: { id: String(i.id) }, body: { decision: 'accepted' } }));
    return p;
  };
  const P = await makeTeam(a, b, 'S2 Project');
  const Q = await makeTeam(c, d, 'S2 Other Project');
  const list = (who, pid = P.id) => call(msC.listMilestones, req({ user: u(who), query: { projectId: String(pid) } }));

  await t('pending project has no milestones yet', async () => { const r = await list(a); eq(r, '200'); assert.strictEqual(r.body.milestones.length, 0); });
  await t('ProjectAccepted event creates 4 milestones in order', async () => {
    eq(await call(projC.decideSupervision, req({ user: u(sup), params: { id: String(P.id) }, body: { decision: 'accepted' } })), '200');
    const r = await list(a); eq(r, '200');
    assert.deepStrictEqual(r.body.milestones.map((m) => `${m.position}:${m.type}:${m.status}`),
      ['1:proposal:not_started', '2:prototype:not_started', '3:report:not_started', '4:defense:not_started']);
  });
  await t('event delivered twice creates nothing new (idempotent)', async () => {
    assert.strictEqual((await onProjectAccepted({ projectId: P.id })).created, 0);
    assert.strictEqual(psql(`select count(*) from milestones where project_id=${P.id}`), '4');
  });
  await t('event for a project that is not accepted creates nothing', async () => assert.strictEqual((await onProjectAccepted({ projectId: Q.id })).created, 0));
  await t('bad event (no projectId) is ignored safely', async () => assert.strictEqual((await onProjectAccepted({})).created, 0));
  await t('lost event: timeline repairs itself when opened', async () => {
    await call(projC.decideSupervision, req({ user: u(sup), params: { id: String(Q.id) }, body: { decision: 'accepted' } }));
    psql(`delete from milestones where project_id=${Q.id}`);
    const r = await list(c, Q.id); eq(r, '200'); assert.strictEqual(r.body.milestones.length, 4);
  });
  await t('access: other team 404, other supervisor 404, admin 200, own supervisor 200', async () => {
    eq(await list(c), '404 PROJECT_NOT_FOUND'); eq(await list(sup2), '404 PROJECT_NOT_FOUND');
    eq(await list(admin), '200'); eq(await list(sup), '200');
  });
  await t('bad projectId -> 400', async () => eq(await call(msC.listMilestones, req({ user: u(a), query: { projectId: '1 or 1=1' } })), '400 VALIDATION_ERROR'));

  const ms = (await list(a)).body.milestones; const [m1, m2, m3] = ms;
  const sub = (who, m, body) => call(msC.createSubmission, req({ user: u(who), params: { id: String(m.id) }, body }));
  const getM = (who, m) => call(msC.getMilestone, req({ user: u(who), params: { id: String(m.id) } }));

  const year = msS.academicYearOf();
  const put = (body, y = year) => call(msC.saveDeadlines, req({ user: u(admin), params: { year: y }, body }));
  await t('academic year format', async () => { assert.strictEqual(msS.academicYearOf(new Date('2026-11-25')), '2026-27'); assert.strictEqual(msS.academicYearOf(new Date('2027-03-01')), '2026-27'); });
  await t('deadlines out of order -> 400', async () => eq(await put({ proposal: '2027-02-01', prototype: '2027-01-01', report: '2027-04-01', defense: '2027-06-01' }), '400 VALIDATION_ERROR'));
  await t('deadlines bad year / missing type / extra field -> 400', async () => {
    eq(await put({ proposal: '2027-01-01', prototype: '2027-02-01', report: '2027-04-01', defense: '2027-06-01' }, '2026-29'), '400 VALIDATION_ERROR');
    eq(await put({ proposal: '2027-01-01', prototype: '2027-02-01', report: '2027-04-01' }), '400 VALIDATION_ERROR');
    eq(await put({ proposal: '2027-01-01', prototype: '2027-02-01', report: '2027-04-01', defense: '2027-06-01', extra: 'x' }), '400 VALIDATION_ERROR');
  });
  await t('admin saves deadlines; everyone can read them; milestones show due dates', async () => {
    eq(await put({ proposal: '2027-01-10T23:59:00Z', prototype: '2027-02-20T23:59:00Z', report: '2027-04-30T23:59:00Z', defense: '2027-06-15T10:00:00Z' }), '200');
    const r = await call(msC.listDeadlines, req({ user: u(a), query: {} })); eq(r, '200'); assert.strictEqual(r.body.deadlines.length, 4);
    const l = await list(a); assert.ok(l.body.milestones[0].dueDate); assert.strictEqual(l.body.milestones[0].overdue, false);
  });

  await t('prototype before proposal approved -> 409 PREVIOUS_NOT_APPROVED', async () => eq(await sub(a, m2, { linkUrl: 'https://drive.google.com/x' }), '409 PREVIOUS_NOT_APPROVED'));
  await t('no link and no file -> 400; http link -> 400; javascript: link -> 400', async () => {
    eq(await sub(a, m1, {}), '400 VALIDATION_ERROR');
    eq(await sub(a, m1, { linkUrl: 'http://example.com/a' }), '400 VALIDATION_ERROR');
    eq(await sub(a, m1, { linkUrl: 'javascript:alert(1)' }), '400 VALIDATION_ERROR');
  });
  await t('client cannot send status or late -> 400', async () => eq(await sub(a, m1, { linkUrl: 'https://x.com/a', status: 'approved' }), '400 VALIDATION_ERROR'));
  await t('other team cannot submit to this milestone (404)', async () => eq(await sub(c, m1, { linkUrl: 'https://x.com/a' }), '404 MILESTONE_NOT_FOUND'));
  await t('submit proposal (v1) -> submitted, not late, event sent', async () => {
    const r = await sub(a, m1, { linkUrl: 'https://drive.google.com/proposal', notes: 'First draft' });
    eq(r, '201'); assert.strictEqual(r.body.version, 1); assert.strictEqual(r.body.late, false);
    assert.strictEqual(submitted.length, 1); assert.strictEqual(submitted[0].milestoneId, m1.id);
  });
  await t('submit again while waiting -> 409 INVALID_TRANSITION', async () => eq(await sub(b, m1, { linkUrl: 'https://x.com/b' }), '409 INVALID_TRANSITION'));
  await t('teammate sees history and can withdraw', async () => {
    const r = await getM(b, m1); eq(r, '200'); assert.strictEqual(r.body.submissions.length, 1);
    assert.strictEqual(r.body.canWithdraw, true); assert.strictEqual(r.body.canSubmit, false);
    assert.ok(!('fileKey' in r.body.submissions[0]));
  });
  await t('withdraw -> back to not_started, history keeps the withdrawn version', async () => {
    const r = await call(msC.withdrawSubmission, req({ user: u(b), params: { id: String(m1.id) } }));
    eq(r, '200'); assert.strictEqual(r.body.status, 'not_started');
    const g = await getM(a, m1); assert.ok(g.body.submissions[0].withdrawnAt); assert.strictEqual(g.body.submissionCount, 0);
  });
  await t('withdraw when nothing is waiting -> 409', async () => eq(await call(msC.withdrawSubmission, req({ user: u(b), params: { id: String(m1.id) } })), '409 INVALID_TRANSITION'));
  await t('resubmit -> version 2', async () => { const r = await sub(a, m1, { linkUrl: 'https://drive.google.com/proposal-v2' }); eq(r, '201'); assert.strictEqual(r.body.version, 2); });
  await t('changes_requested -> resubmit (v3); withdraw goes back to changes_requested', async () => {
    psql(`update milestones set status='changes_requested' where id=${m1.id}`);
    eq(await sub(a, m1, { linkUrl: 'https://drive.google.com/proposal-v3' }), '201');
    const w = await call(msC.withdrawSubmission, req({ user: u(a), params: { id: String(m1.id) } }));
    assert.strictEqual(w.body.status, 'changes_requested');
  });
  await t('approved milestone cannot be submitted again', async () => {
    psql(`update milestones set status='approved', approved_at=now() where id=${m1.id}`);
    eq(await sub(a, m1, { linkUrl: 'https://x.com/again' }), '409 INVALID_TRANSITION');
  });
  await t('two teammates submit at the same moment: one wins, one gets 409', async () => {
    const [r1, r2] = await Promise.all([sub(a, m2, { linkUrl: 'https://x.com/p1' }), sub(b, m2, { linkUrl: 'https://x.com/p2' })]);
    const codes = [r1, r2].map((r) => r.statusCode).sort(); assert.deepStrictEqual(codes, [201, 409]);
    assert.strictEqual(psql(`select count(*) from submissions where milestone_id=${m2.id}`), '1');
  });
  await t('late submission is flagged; overdue milestone is calculated', async () => {
    psql(`update milestones set status='approved' where id=${m2.id}`);
    psql(`update milestone_deadlines set due_date = now() - interval '2 days' where type in ('report')`);
    let l = await list(a); assert.strictEqual(l.body.milestones[2].overdue, true);
    const r = await sub(a, m3, { linkUrl: 'https://x.com/report' }); eq(r, '201'); assert.strictEqual(r.body.late, true);
    l = await list(a); assert.strictEqual(l.body.milestones[2].late, true); assert.strictEqual(l.body.milestones[2].overdue, true);
  });

  const up = (who, m, body) => call(msC.createUploadUrl, req({ user: u(who), params: { id: String(m.id) }, body }));
  const m4 = ms[3];
  await t('uploads off locally -> 503 UPLOADS_DISABLED', async () => eq(await up(a, m4, { fileName: 'a.pdf', contentType: 'application/pdf', size: 10 }), '503 UPLOADS_DISABLED'));
  settings.submissionsBucket = 'gpt-submissions';
  const objects = {};
  storage.presignUpload = async (key, type, size) => `http://localhost:4566/gpt-submissions/${key}?sig=1&type=${type}&size=${size}`;
  storage.objectSize = async (key) => (key in objects ? objects[key] : null);
  storage.presignDownload = async (key) => `http://localhost:4566/gpt-submissions/${key}?sig=get`;
  psql(`update milestones set status='approved' where id=${m3.id}`);
  await t('upload: exe type -> 400, 25 MB -> 400 FILE_TOO_LARGE, size as string -> 400', async () => {
    eq(await up(a, m4, { fileName: 'virus.exe', contentType: 'application/x-msdownload', size: 10 }), '400 VALIDATION_ERROR');
    eq(await up(a, m4, { fileName: 'big.pdf', contentType: 'application/pdf', size: 25 * 1024 * 1024 }), '400 FILE_TOO_LARGE');
    eq(await up(a, m4, { fileName: 'a.pdf', contentType: 'application/pdf', size: '10' }), '400 FILE_TOO_LARGE');
  });
  await t('upload: other team -> 404; blocked milestone -> 409', async () => {
    eq(await up(c, m4, { fileName: 'a.pdf', contentType: 'application/pdf', size: 10 }), '404 MILESTONE_NOT_FOUND');
    eq(await up(a, m1, { fileName: 'a.pdf', contentType: 'application/pdf', size: 10 }), '409 INVALID_TRANSITION');
  });
  let key;
  await t('upload URL is for this milestone only, file name cleaned', async () => {
    const r = await up(a, m4, { fileName: '../../etc/passwd defense slides.pdf', contentType: 'application/pdf', size: 2048 });
    eq(r, '200'); key = r.body.fileKey;
    assert.ok(key.startsWith(`projects/${P.id}/milestones/${m4.id}/`)); assert.ok(!key.includes('..')); assert.ok(key.endsWith('passwd_defense_slides.pdf'));
  });
  await t('submit with a key from another milestone -> 400', async () => eq(await sub(a, m4, { fileKey: `projects/${Q.id}/milestones/1/x.pdf` }), '400 VALIDATION_ERROR'));
  await t('submit with ".." in key -> 400', async () => eq(await sub(a, m4, { fileKey: `projects/${P.id}/milestones/${m4.id}/../../x.pdf` }), '400 VALIDATION_ERROR'));
  await t('submit before the file reached S3 -> 400 FILE_NOT_UPLOADED', async () => eq(await sub(a, m4, { fileKey: key }), '400 FILE_NOT_UPLOADED'));
  let fileSub;
  await t('submit uploaded file -> 201, size read from S3 (not from the client)', async () => {
    objects[key] = 2048;
    const r = await sub(a, m4, { fileKey: key, fileName: 'defense slides.pdf' }); eq(r, '201'); fileSub = r.body;
    assert.strictEqual(psql(`select file_size from submissions where id=${fileSub.id}`), '2048');
  });
  const dl = (who, id) => call(msC.downloadSubmission, req({ user: u(who), params: { id: String(id) } }));
  await t('download: team, supervisor, admin get a short link; other team 404', async () => {
    for (const who of [b, sup, admin]) { const r = await dl(who, fileSub.id); eq(r, '200'); assert.strictEqual(r.body.expiresIn, 300); }
    eq(await dl(c, fileSub.id), '404 SUBMISSION_NOT_FOUND'); eq(await dl(sup2, fileSub.id), '404 SUBMISSION_NOT_FOUND');
  });
  await t('download of a link submission -> 404 NO_FILE', async () => {
    const id = psql(`select id from submissions where milestone_id=${m3.id} limit 1`); eq(await dl(a, id), '404 NO_FILE');
  });
  await t('safeFileName removes folders and odd characters', async () => {
    assert.strictEqual(storage.safeFileName('C:\\x\\..\\évil<script>.pdf'), '_vil_script_.pdf');
    assert.strictEqual(storage.safeFileName('...hidden'), 'hidden');
  });
  await t('logs contain no file keys or links', async () => {
    const all = logs.join('\n'); assert.ok(!all.includes(key) && !all.includes('drive.google.com'));
    assert.ok(all.includes('submission.created') && all.includes('milestones.created'));
  });
  finish();
})();
