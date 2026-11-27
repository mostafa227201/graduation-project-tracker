# API contract (final phase)

Base URL: `http://<API_ID>.execute-api.localhost.floci.io:4566/api` on Floci, `http://localhost:3000/api` on your PC, `https://gradtracker-api.vercel.app/api` on Vercel (backup).

General rules:

- Requests with a body must send `Content-Type: application/json` (else `415`). Bodies over 10 KB get `413`.
- Protected routes need `Authorization: Bearer <token>` (else `401 AUTH_REQUIRED`). The token lasts one hour.
- The role is read from the database on every request, not from the token. A disabled account gets `403 ACCOUNT_DISABLED` even with a valid token.
- Fields the client may not set (`role`, `status`, `supervisionStatus`, `late`, ...) are refused with `400 VALIDATION_ERROR`.
- Resources the user may not see answer `404`, the same as resources that do not exist, so other teams' ids are not revealed.
- Every error has the same shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Title must contain between 3 and 120 characters." } }
```

## Status rules (Phase 1 feedback)

**Project supervision** (S1)

| From | Event | To | Who | Condition |
|---|---|---|---|---|
| (new) | team registers | pending | student | not already in a team |
| pending | accept | accepted | requested supervisor | team has 2 to 4 members |
| pending | decline | declined | requested supervisor | reason of 5 to 500 characters |
| declined | team picks another supervisor | pending | team member | |
| any | admin reassigns supervisor | same status | admin | new supervisor is active |

Accepted projects are locked: no edits, invitations, joining or leaving.

**Team invitation** (S1): `pending` → `accepted` / `declined` (by the invitee) or `cancelled` (by a team member). A pending invitation past its 7-day expiry shows as `expired`. A team can have at most 4 members counting pending invitations; the database also refuses a fifth member.

**Milestone** (S2 and S3)

| From | Event | To | Who | Condition |
|---|---|---|---|---|
| not_started | submit | submitted | team member | project accepted, previous milestone approved |
| submitted | withdraw | not_started or changes_requested | team member | before the review |
| submitted | approve | approved (final) | project's supervisor | no open or addressed issue |
| submitted | request changes | changes_requested | project's supervisor | comment of 5 to 2000 characters |
| changes_requested | resubmit | submitted | team member | new version number |

`overdue` is calculated: the deadline has passed and the milestone is not approved. `late` is saved on each submission made after the deadline.

**Review issue** (S3): `open` → `addressed` (team, with a note) → `resolved` (supervisor). The supervisor can resolve directly or reopen. Nothing changes once the milestone is approved.

## Endpoints

### Shared and S1 Team and Project Registration (Lambda `gpt-s1-projects`)

| Method | Path | Role | Success | Main errors |
|---|---|---|---|---|
| GET | /health | public | 200 `{status, service, runtime}` | |
| POST | /auth/register | public (Turnstile) | 201 student account | 400, 403 BOT_CHECK_FAILED, 409 EMAIL_TAKEN, 429 |
| POST | /auth/login | public (Turnstile) | 200 `{token, user}` | 401 INVALID_CREDENTIALS, 403 ACCOUNT_DISABLED, 429 |
| GET | /auth/me | any | 200 user | 401 |
| POST | /projects | student | 201 project | 400, 409 ALREADY_IN_PROJECT |
| GET | /projects?search=&status= | any | 200 list (student: own, supervisor: theirs, admin: all) | 400 |
| GET | /projects/:id | member, its supervisor, admin | 200 project + members + editable (+ invitations for members and admin) | 404 |
| PUT | /projects/:id | member | 200 project | 400, 404, 409 PROJECT_LOCKED |
| PATCH | /projects/:id/supervision `{decision, note}` | requested supervisor | 200 project | 400, 404, 409 INVALID_TRANSITION / TEAM_TOO_SMALL / STATE_CHANGED |
| PATCH | /projects/:id/supervisor `{supervisorId}` | admin | 200 project | 400, 404, 409 NO_CHANGE |
| DELETE | /projects/:id/members/me | member | 204 | 404, 409 PROJECT_LOCKED / LAST_MEMBER |
| GET | /projects/:id/repo-activity?refresh=1 | member, its supervisor, admin | 200 `{status: none / ok / private_or_missing / error, commitsLast14Days, lastCommitAt, message}` | 404 |
| POST | /projects/:id/invitations `{email}` | member | 201 invitation | 400, 404, 409 PROJECT_LOCKED / ALREADY_MEMBER / ALREADY_INVITED / TEAM_FULL |
| GET | /projects/:id/invitations | member | 200 list | 404 |
| DELETE | /projects/:id/invitations/:invitationId | member | 204 | 404, 409 INVALID_TRANSITION |
| GET | /invitations/mine | student | 200 open invitations for this email | |
| PATCH | /invitations/:id `{decision: accepted / declined}` | the invitee | 200 invitation | 404, 409 INVITATION_EXPIRED / ALREADY_IN_PROJECT / PROJECT_LOCKED / TEAM_FULL |
| GET | /supervisors | any | 200 active supervisors | |
| GET | /users?role=&search=&active= | admin | 200 list | 400 |
| POST | /users `{name, email, password, role}` | admin | 201 staff account (supervisor or admin only) | 400, 409 EMAIL_TAKEN |
| PATCH | /users/:id/status `{active}` | admin | 200 user | 400, 404, 409 CANNOT_DEACTIVATE_SELF / LAST_ADMIN / NO_CHANGE |

S1 publishes `ProjectAccepted {projectId, supervisorId, acceptedAt}` on EventBridge.

### S2 Milestones and Submissions (Lambda `gpt-s2-milestones`)

| Method | Path | Role | Success | Main errors |
|---|---|---|---|---|
| GET | /milestones?projectId= | member, its supervisor, admin | 200 `{projectId, supervisionStatus, milestones[4]}` | 400, 404 |
| GET | /milestones/:id | same | 200 milestone + all submission versions (+ canSubmit, canWithdraw for students) | 404 |
| POST | /milestones/:id/upload-url `{fileName, contentType, size}` | member | 200 `{uploadUrl, fileKey, expiresIn: 300}` | 400, 400 FILE_TOO_LARGE, 404, 409, 429, 503 UPLOADS_DISABLED |
| POST | /milestones/:id/submissions `{linkUrl?, fileKey?, fileName?, notes?}` | member | 201 `{id, version, late, status}` | 400, 400 FILE_NOT_UPLOADED, 404, 409 PREVIOUS_NOT_APPROVED / INVALID_TRANSITION / STATE_CHANGED |
| DELETE | /milestones/:id/submissions/latest | member | 200 `{status}` | 404, 409 |
| GET | /submissions/:id/download | member, its supervisor, admin | 200 `{downloadUrl, expiresIn: 300}` | 404, 404 NO_FILE |
| GET | /milestone-deadlines?year=2026-27 | any | 200 `{academicYear, deadlines}` | 400 |
| PUT | /milestone-deadlines/:year `{proposal, prototype, report, defense}` | admin | 200 | 400 (dates must be in order) |

Files: PDF, ZIP, DOCX or PPTX, at most 20 MB, uploaded by the browser straight to the private bucket with a 5-minute presigned link. The key must start with `projects/<projectId>/milestones/<milestoneId>/`; the size is read from S3, not trusted from the client.

S2 receives `ProjectAccepted` (creates the 4 milestones, safe to receive twice) and publishes `MilestoneSubmitted {projectId, milestoneId, type, version, late}`.

### S3 Review and Progress Monitoring (Lambda `gpt-s3-reviews`)

| Method | Path | Role | Success | Main errors |
|---|---|---|---|---|
| GET | /reviews?milestoneId= | member, its supervisor, admin | 200 `{reviews, issues, blockingIssues}` | 400, 404 |
| POST | /reviews `{milestoneId, decision, comment}` | project's supervisor | 201 review | 400, 404, 409 INVALID_TRANSITION / OPEN_ISSUES / STATE_CHANGED |
| GET | /issues?milestoneId= | member, its supervisor, admin | 200 list | 400, 404 |
| POST | /issues `{milestoneId, title, detail?}` | project's supervisor | 201 issue | 400, 404, 409 |
| PATCH | /issues/:id `{action, note?}` | `addressed`: member; `resolve`, `reopen`: project's supervisor | 200 issue | 400, 403, 404, 409 MILESTONE_APPROVED / INVALID_TRANSITION |
| GET | /reports/risk?level=&behind= | admin (all), supervisor (own) | 200 `{totals, projects[]}` with level, score, reasons | 400, 403 |
| GET | /reports/risk/history?projectId= | member, its supervisor, admin | 200 current risk + daily snapshots from DynamoDB | 400, 404 |
| POST | /reports/risk/snapshot | admin | 200 summary of the job | 403 |

Risk score: +3 per overdue milestone, +1 per round of changes after the second, +1 per issue open for over 7 days, +2 for no commits in 14 days, +1 for no repository. A private repository adds nothing and is reported as "unknown". 0 to 1 is low, 2 to 4 medium, 5 or more high.

S3 receives `MilestoneSubmitted` (SNS "review waiting" to the supervisor) and the nightly schedule (DynamoDB snapshot, SNS alert when a project becomes high risk). SNS messages hold ids, the milestone type and the decision only: no names, emails, comments or links.
