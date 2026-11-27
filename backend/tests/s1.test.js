const { B, assert, cfg, logs, out, psql, req, res, call, code, t, eq, finish } = require('./common');
const auth = require(`${B}/shared/auth`);
const authC = require(`${B}/controllers/auth`);
const projC = require(`${B}/controllers/projects`);
const invC = require(`${B}/controllers/invitations`);
const usersC = require(`${B}/controllers/users`);
const users = require(`${B}/services/userService`);
const events = require(`${B}/shared/events`);

const published = [];
events.subscribeLocal('ProjectAccepted', async (d) => { published.push(d); });

(async () => {
  const pw = 'Password123!';
  const mk = async (name, email, role) => users.createUser({ name, email, password: pw, role });
  const sup1 = await mk('Dr One', 'sup1@uni.edu', 'supervisor');
  const sup2 = await mk('Dr Two', 'sup2@uni.edu', 'supervisor');
  const admin = await mk('Coord', 'admin@uni.edu', 'admin');
  const S = {};
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) S[n] = await mk(`Stu ${n}`, `${n}@uni.edu`, 'student');
  const u = (x) => ({ id: x.id, role: x.role, email: x.email, name: x.name });

  let tokenA;
  await t('login ok', async () => {
    const r = await call(authC.login, req({ body: { email: 'a@uni.edu', password: pw } }));
    eq(r, '200'); tokenA = r.body.token; assert.strictEqual(r.body.user.active, true);
  });
  await t('requireAuth sets role FROM DATABASE', async () => {
    const rq = req({ headers: { authorization: `Bearer ${tokenA}` } }); let ok = false;
    await auth.requireAuth(rq, res(), () => { ok = true; });
    assert.ok(ok); assert.strictEqual(rq.user.role, 'student'); assert.strictEqual(rq.user.email, 'a@uni.edu');
  });

  let P;
  await t('A creates project (team of 1)', async () => {
    const r = await call(projC.createProject, req({ user: u(S.a), body: { title: 'Smart Attendance', description: 'Face recognition attendance.', teamName: 'Falcon', supervisorId: sup1.id } }));
    eq(r, '201'); P = r.body; assert.strictEqual(P.memberCount, 1); assert.strictEqual(P.supervisionStatus, 'pending');
  });
  const inv = (by, email, id = P.id) => call(invC.createInvitation, req({ user: u(by), params: { id: String(id) }, body: { email } }));
  let invB, invC1, invD;
  await t('invite B (201), case-insensitive email', async () => { const r = await inv(S.a, 'B@Uni.edu'); eq(r, '201'); invB = r.body; assert.strictEqual(invB.email, 'b@uni.edu'); assert.strictEqual(invB.status, 'pending'); });
  await t('duplicate invite -> 409 ALREADY_INVITED', async () => eq(await inv(S.a, 'b@uni.edu'), '409 ALREADY_INVITED'));
  await t('invite yourself -> 400', async () => eq(await inv(S.a, 'a@uni.edu'), '400 VALIDATION_ERROR'));
  await t('invite with role field -> 400', async () => {
    const r = await call(invC.createInvitation, req({ user: u(S.a), params: { id: String(P.id) }, body: { email: 'z@uni.edu', role: 'admin' } }));
    eq(r, '400 VALIDATION_ERROR');
  });
  await t('invite C and D (1 member + 3 pending = 4)', async () => {
    let r = await inv(S.a, 'c@uni.edu'); eq(r, '201'); invC1 = r.body;
    r = await inv(S.a, 'd@uni.edu'); eq(r, '201'); invD = r.body;
  });
  await t('5th person -> 409 TEAM_FULL (pending invites count)', async () => eq(await inv(S.a, 'e@uni.edu'), '409 TEAM_FULL'));
  await t('non-member invites to someone else\'s project -> 404', async () => eq(await inv(S.h, 'x@uni.edu'), '404 PROJECT_NOT_FOUND'));
  await t('B sees 1 invitation in /mine', async () => {
    const r = await call(invC.listMyInvitations, req({ user: u(S.b) }));
    eq(r, '200'); assert.strictEqual(r.body.length, 1); assert.strictEqual(r.body[0].projectTitle, 'Smart Attendance');
  });
  await t('C tries to answer B\'s invitation -> 404', async () => {
    const r = await call(invC.respondToInvitation, req({ user: u(S.c), params: { id: String(invB.id) }, body: { decision: 'accepted' } }));
    eq(r, '404 INVITATION_NOT_FOUND');
  });
  await t('B accepts -> joins team (2 members)', async () => {
    const r = await call(invC.respondToInvitation, req({ user: u(S.b), params: { id: String(invB.id) }, body: { decision: 'accepted' } }));
    eq(r, '200'); assert.strictEqual(r.body.status, 'accepted');
    assert.strictEqual(psql(`select count(*) from project_members where project_id=${P.id}`), '2');
  });
  await t('B answers again -> 409 INVALID_TRANSITION', async () => {
    const r = await call(invC.respondToInvitation, req({ user: u(S.b), params: { id: String(invB.id) }, body: { decision: 'declined' } }));
    eq(r, '409 INVALID_TRANSITION');
  });
  await t('C declines', async () => {
    const r = await call(invC.respondToInvitation, req({ user: u(S.c), params: { id: String(invC1.id) }, body: { decision: 'declined' } }));
    eq(r, '200'); assert.strictEqual(psql(`select status from invitations where id=${invC1.id}`), 'declined');
  });
  await t('expired invitation: D accept -> 409 INVITATION_EXPIRED, hidden from /mine', async () => {
    psql(`update invitations set expires_at = now() - interval '1 minute' where id=${invD.id}`);
    const r = await call(invC.respondToInvitation, req({ user: u(S.d), params: { id: String(invD.id) }, body: { decision: 'accepted' } }));
    eq(r, '409 INVITATION_EXPIRED');
    const m = await call(invC.listMyInvitations, req({ user: u(S.d) })); assert.strictEqual(m.body.length, 0);
  });
  await t('expired invite no longer blocks: re-invite D (201)', async () => { const r = await inv(S.b, 'd@uni.edu'); eq(r, '201'); invD = r.body; });
  let PF;
  await t('student already in a project cannot accept another (409)', async () => {
    let r = await call(projC.createProject, req({ user: u(S.f), body: { title: 'Solo Thing', description: 'A solo project here.', teamName: 'Lone', supervisorId: sup1.id } }));
    eq(r, '201'); PF = r.body;
    r = await inv(S.a, 'f@uni.edu'); eq(r, '201');
    r = await call(invC.respondToInvitation, req({ user: u(S.f), params: { id: String(r.body.id) }, body: { decision: 'accepted' } }));
    eq(r, '409 ALREADY_IN_PROJECT');
  });
  await t('member can cancel pending invite; cancel again -> 409', async () => {
    let r = await inv(S.a, 'g@uni.edu');
    eq(r, '409 TEAM_FULL');
    const fInv = Number(psql(`select id from invitations where email='f@uni.edu' and status='pending'`));
    r = await call(invC.cancelInvitation, req({ user: u(S.b), params: { id: String(P.id), invitationId: String(fInv) } })); eq(r, '204');
    r = await call(invC.cancelInvitation, req({ user: u(S.b), params: { id: String(P.id), invitationId: String(fInv) } })); eq(r, '409 INVALID_TRANSITION');
  });
  await t('getProject: members see invitations, supervisor does not', async () => {
    let r = await call(projC.getProject, req({ user: u(S.a), params: { id: String(P.id) } }));
    eq(r, '200'); assert.ok(Array.isArray(r.body.invitations)); assert.strictEqual(r.body.members.length, 2); assert.strictEqual(r.body.editable, true);
    r = await call(projC.getProject, req({ user: u(sup1), params: { id: String(P.id) } }));
    eq(r, '200'); assert.strictEqual(r.body.invitations, undefined);
  });

  const decide = (who, id, body) => call(projC.decideSupervision, req({ user: u(who), params: { id: String(id) }, body }));
  await t('other supervisor cannot decide (404, not their project)', async () => eq(await decide(sup2, P.id, { decision: 'accepted' }), '404 PROJECT_NOT_FOUND'));
  await t('team of 1 cannot be accepted -> 409 TEAM_TOO_SMALL', async () => eq(await decide(sup1, PF.id, { decision: 'accepted' }), '409 TEAM_TOO_SMALL'));
  await t('decline without reason -> 400', async () => eq(await decide(sup1, P.id, { decision: 'declined' }), '400 VALIDATION_ERROR'));
  await t('invalid decision value -> 400', async () => eq(await decide(sup1, P.id, { decision: 'approved' }), '400 VALIDATION_ERROR'));
  await t('decline with reason -> declined', async () => {
    const r = await decide(sup1, P.id, { decision: 'declined', note: 'My group is full this year.' });
    eq(r, '200'); assert.strictEqual(r.body.supervisionStatus, 'declined'); assert.ok(r.body.supervisionDecidedAt);
  });
  await t('decide again -> 409 INVALID_TRANSITION', async () => eq(await decide(sup1, P.id, { decision: 'accepted' }), '409 INVALID_TRANSITION'));
  const edit = (who, id, extra = {}) => call(projC.updateProject, req({ user: u(who), params: { id: String(id) },
    body: { title: 'Smart Attendance v2', description: 'Face recognition attendance.', teamName: 'Falcon', supervisorId: sup2.id, ...extra } }));
  await t('edit with status field -> 400', async () => eq(await edit(S.a, P.id, { supervisionStatus: 'accepted' }), '400 VALIDATION_ERROR'));
  await t('non-member edit -> 404', async () => eq(await edit(S.h, P.id), '404 PROJECT_NOT_FOUND'));
  await t('team picks another supervisor after decline -> pending again, note cleared', async () => {
    const r = await edit(S.b, P.id);
    eq(r, '200'); assert.strictEqual(r.body.supervisionStatus, 'pending'); assert.strictEqual(r.body.supervisorId, sup2.id);
    assert.strictEqual(r.body.supervisionNote, null); assert.strictEqual(r.body.title, 'Smart Attendance v2');
  });
  await t('old supervisor no longer sees it (404)', async () => eq(await call(projC.getProject, req({ user: u(sup1), params: { id: String(P.id) } })), '404 PROJECT_NOT_FOUND'));
  await t('new supervisor accepts -> accepted + ProjectAccepted event', async () => {
    const r = await decide(sup2, P.id, { decision: 'accepted', note: 'Welcome' });
    eq(r, '200'); assert.strictEqual(r.body.supervisionStatus, 'accepted');
    assert.strictEqual(published.length, 1); assert.strictEqual(published[0].projectId, P.id); assert.strictEqual(published[0].supervisorId, sup2.id);
  });
  await t('accepted project: edit -> 409 PROJECT_LOCKED', async () => eq(await edit(S.a, P.id), '409 PROJECT_LOCKED'));
  await t('accepted project: invite -> 409 PROJECT_LOCKED', async () => eq(await inv(S.a, 'h@uni.edu'), '409 PROJECT_LOCKED'));
  await t('accepted project: D accepts pending invite -> 409 PROJECT_LOCKED', async () => {
    const r = await call(invC.respondToInvitation, req({ user: u(S.d), params: { id: String(invD.id) }, body: { decision: 'accepted' } }));
    eq(r, '409 PROJECT_LOCKED');
  });
  await t('accepted project: leave -> 409 PROJECT_LOCKED', async () => eq(await call(projC.leaveProject, req({ user: u(S.b), params: { id: String(P.id) } })), '409 PROJECT_LOCKED'));

  await t('leave: last member -> 409, after a teammate joins -> 204', async () => {
    let r = await call(projC.leaveProject, req({ user: u(S.f), params: { id: String(PF.id) } })); eq(r, '409 LAST_MEMBER');
    r = await inv(S.f, 'g@uni.edu', PF.id); eq(r, '201');
    r = await call(invC.respondToInvitation, req({ user: u(S.g), params: { id: String(r.body.id) }, body: { decision: 'accepted' } })); eq(r, '200');
    r = await call(projC.leaveProject, req({ user: u(S.g), params: { id: String(PF.id) } })); eq(r, '204');
    assert.strictEqual(psql(`select count(*) from project_members where project_id=${PF.id}`), '1');
  });

  await t('database trigger refuses a 5th member', async () => {
    for (const n of ['g', 'h', 'e']) psql(`insert into project_members(project_id,user_id) select ${PF.id}, id from users where email='${n}@uni.edu'`);
    assert.strictEqual(psql(`select count(*) from project_members where project_id=${PF.id}`), '4');
    let err = ''; try { psql(`insert into project_members(project_id,user_id) select ${PF.id}, id from users where email='c@uni.edu'`); } catch (e) { err = e.message; }
    assert.match(err, /TEAM_FULL/);
  });

  await t('admin reassigns supervisor; same supervisor -> 409', async () => {
    let r = await call(projC.reassignSupervisor, req({ user: u(admin), params: { id: String(P.id) }, body: { supervisorId: sup1.id } }));
    eq(r, '200'); assert.strictEqual(r.body.supervisorId, sup1.id); assert.strictEqual(r.body.supervisionStatus, 'accepted');
    r = await call(projC.reassignSupervisor, req({ user: u(admin), params: { id: String(P.id) }, body: { supervisorId: sup1.id } })); eq(r, '409 NO_CHANGE');
  });
  await t('admin lists users with filters', async () => {
    let r = await call(usersC.listUsers, req({ user: u(admin), query: { role: 'supervisor' } }));
    eq(r, '200'); assert.strictEqual(r.body.length, 2); assert.ok(!('password_hash' in r.body[0]));
    r = await call(usersC.listUsers, req({ user: u(admin), query: { search: 'stu a' } })); assert.strictEqual(r.body.length, 1); assert.strictEqual(r.body[0].projectId, P.id);
    r = await call(usersC.listUsers, req({ user: u(admin), query: { role: 'boss' } })); eq(r, '400 VALIDATION_ERROR');
  });
  await t('admin cannot deactivate self / last admin', async () => {
    eq(await call(usersC.setUserStatus, req({ user: u(admin), params: { id: String(admin.id) }, body: { active: false } })), '409 CANNOT_DEACTIVATE_SELF');
  });
  await t('admin deactivates H; again -> 409 NO_CHANGE; unknown user -> 404; "false" string -> 400', async () => {
    let r = await call(usersC.setUserStatus, req({ user: u(admin), params: { id: String(S.h.id) }, body: { active: false } }));
    eq(r, '200'); assert.strictEqual(r.body.active, false);
    eq(await call(usersC.setUserStatus, req({ user: u(admin), params: { id: String(S.h.id) }, body: { active: false } })), '409 NO_CHANGE');
    eq(await call(usersC.setUserStatus, req({ user: u(admin), params: { id: '9999' }, body: { active: false } })), '404 USER_NOT_FOUND');
    eq(await call(usersC.setUserStatus, req({ user: u(admin), params: { id: String(S.h.id) }, body: { active: 'false' } })), '400 VALIDATION_ERROR');
  });
  await t('deactivated H: login -> 403 ACCOUNT_DISABLED, old token -> 403', async () => {
    const r = await call(authC.login, req({ body: { email: 'h@uni.edu', password: pw } })); eq(r, '403 ACCOUNT_DISABLED');
    const token = auth.signToken({ id: S.h.id, role: 'student' });
    const rs = res(); await auth.requireAuth(req({ headers: { authorization: `Bearer ${token}` } }), rs, () => {});
    eq(rs, '403 ACCOUNT_DISABLED');
  });
  await t('deactivated H: wrong password still generic 401', async () => eq(await call(authC.login, req({ body: { email: 'h@uni.edu', password: 'wrongpass1' } })), '401 INVALID_CREDENTIALS'));
  await t('forged admin role in token is ignored (DB role used)', async () => {
    const token = auth.signToken({ id: S.a.id, role: 'admin' });
    const rq = req({ headers: { authorization: `Bearer ${token}` } }); await auth.requireAuth(rq, res(), () => {});
    assert.strictEqual(rq.user.role, 'student');
  });
  await t('admin creates staff; student role refused; duplicate -> 409', async () => {
    let r = await call(usersC.createUser, req({ user: u(admin), body: { name: 'Dr Three', email: 'sup3@uni.edu', password: pw, role: 'supervisor' } })); eq(r, '201');
    eq(await call(usersC.createUser, req({ user: u(admin), body: { name: 'X', email: 'x1@uni.edu', password: pw, role: 'student' } })), '400 VALIDATION_ERROR');
    eq(await call(usersC.createUser, req({ user: u(admin), body: { name: 'Dr Three', email: 'sup3@uni.edu', password: pw, role: 'supervisor' } })), '409 EMAIL_TAKEN');
  });
  await t('deactivated supervisor disappears from drop-down and cannot be chosen', async () => {
    await call(usersC.setUserStatus, req({ user: u(admin), params: { id: String(sup1.id) }, body: { active: false } }));
    const r = await call(usersC.listSupervisors, req({ user: u(S.a) }));
    assert.ok(!r.body.some((s) => s.id === sup1.id));
    const c = await call(projC.createProject, req({ user: u(S.c), body: { title: 'Another', description: 'Another project idea.', teamName: 'Tm', supervisorId: sup1.id } }));
    eq(c, '400 VALIDATION_ERROR');
  });

  const realFetch = global.fetch;
  await t('repo activity: no repo -> status none', async () => {
    const r = await call(projC.getRepoActivity, req({ user: u(S.a), params: { id: String(P.id) } })); eq(r, '200'); assert.strictEqual(r.body.status, 'none');
  });
  await t('repo activity: private repo -> private_or_missing, then cached', async () => {
    psql(`update projects set repo_url='https://github.com/org/secret' where id=${P.id}`);
    let calls = 0; global.fetch = async () => { calls++; return { status: 404, ok: false, json: async () => ({}) }; };
    let r = await call(projC.getRepoActivity, req({ user: u(S.a), params: { id: String(P.id) } }));
    eq(r, '200'); assert.strictEqual(r.body.status, 'private_or_missing'); assert.match(r.body.message, /collaborator/);
    r = await call(projC.getRepoActivity, req({ user: u(S.a), params: { id: String(P.id) } }));
    assert.strictEqual(r.body.cached, true); assert.strictEqual(calls, 1);
  });
  await t('repo activity: public repo counts commits, sends token, builds URL itself', async () => {
    psql(`update projects set repo_url='https://github.com/falcon/attendance', repo_status=null, repo_checked_at=null where id=${P.id}`);
    const urls = []; let auth = null;
    global.fetch = async (url, opts) => {
      urls.push(url); auth = opts.headers.Authorization || null;
      if (url.endsWith('/repos/falcon/attendance')) return { status: 200, ok: true, json: async () => ({}) };
      return { status: 200, ok: true, json: async () => [{ commit: { committer: { date: '2026-11-20T10:00:00Z' } } }, {}, {}] };
    };
    cfg.setConfigForTests({ DATABASE_URL: 'postgres://local/test', JWT_SECRET: 'x'.repeat(40), GITHUB_TOKEN: 'ghp_test' });
    const r = await call(projC.getRepoActivity, req({ user: u(sup1), params: { id: String(P.id) } }));
    eq(r, '200'); assert.strictEqual(r.body.status, 'ok'); assert.strictEqual(r.body.commitsLast14Days, 3);
    assert.ok(urls.every((x) => x.startsWith('https://api.github.com/repos/falcon/attendance'))); assert.strictEqual(auth, 'Bearer ghp_test');
    assert.strictEqual(psql(`select repo_commits_14d from projects where id=${P.id}`), '3');
  });
  global.fetch = realFetch;

  await t('logs never contain passwords, tokens or GitHub token', () => {
    const all = logs.join('\n');
    assert.ok(!all.includes(pw) && !all.includes(tokenA) && !all.includes('ghp_test'));
    assert.ok(all.includes('invitation.accepted') && all.includes('project.supervision_decided') && all.includes('user.deactivated'));
  });

  finish();
})();
