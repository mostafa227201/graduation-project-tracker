# Security tests

Two kinds of evidence:

- **Automated**: `backend/tests/` runs the controllers and the real SQL against a throw-away Postgres in Docker (115 tests across S1, S2 and S3, all passing). Run them with `cd backend && npm test`.
- **On Floci**: repeat the tests marked "Floci" through the API Gateway address with Postman or curl, and save a screenshot of the request and the answer in `evidence/`.

`$API` is the address printed by `bash infra/check.sh`. `$TOKEN` is a token from `POST $API/api/auth/login`.

| ID | Threat | Test | Expected | How |
|---|---|---|---|---|
| ST01 | T1 | 6 wrong passwords in a row for one account | 1 to 5: `401 INVALID_CREDENTIALS`; 6th: `429 TOO_MANY_REQUESTS`; `auth.login.rate_limited` in `bash infra/logs.sh s1` | Floci |
| ST02 | T1 | Log in with an unknown email, then with a known email and wrong password | Same status, same message, similar time | Floci + automated |
| ST03 | T2 | Change the payload of a student token to `"role":"admin"` (signature unchanged) and call `GET /api/users` | `401 AUTH_REQUIRED` (signature fails). A correctly signed token with role admin for a student id is still treated as a student (automated) | Floci + automated |
| ST04 | T2 | Admin disables a student, then the student calls `GET /api/projects` with the token they already have | `403 ACCOUNT_DISABLED` straight away; login also gives 403 | Floci + automated |
| ST05 | T3 | Student of team A calls `GET /api/projects/<team B id>`, `GET /api/milestones?projectId=<B>`, `GET /api/submissions/<B file id>/download` | `404` for all three, same as an id that does not exist | Floci + automated |
| ST06 | T3 | Supervisor X tries `PATCH /api/projects/<id>/supervision` and `POST /api/reviews` on a project supervised by Y | `404`; nothing changes | Floci + automated |
| ST07 | T4 | `POST /api/milestones/<id>/submissions` with `"status":"approved"`; `POST /api/auth/register` with `"role":"admin"`; `PUT /api/projects/<id>` with `"supervisionStatus":"accepted"` | `400 VALIDATION_ERROR`; no record changed | Floci + automated |
| ST08 | T5 | Supervisor approves a milestone that has an open review issue (through the API, and directly through the service to bypass the controller check) | API: `409 OPEN_ISSUES`. Service: no row changed (the SQL condition refuses it) | Floci + automated |
| ST09 | T5 | Two teammates submit the same milestone at the same moment; a fifth member is inserted straight into the database | One `201` and one `409`; only one version saved. The insert fails with `TEAM_FULL` from the trigger | Automated |
| ST10 | T6 | Ask for an upload link for `virus.exe`, for a 25 MB PDF, and with a `size` sent as text | `400` for each; no link issued | Floci + automated |
| ST11 | T6 | Submit with a `fileKey` of another team's milestone, with `..` in the key, and with a key that was never uploaded | `400` for the first two; `400 FILE_NOT_UPLOADED` for the third | Floci + automated |
| ST12 | T7 | Ask for a download link as a member of another team; look at the object key of an upload; read the bucket settings with `aws s3api get-public-access-block --bucket gpt-submissions` | `404` (no link is issued); the key contains a random UUID that cannot be guessed; public access is blocked. Note: Floci may not check S3 signatures the way AWS does, so record what you see; an unsigned URL might still open on Floci. On AWS the same request is refused with `403 AccessDenied` | Floci + automated |
| ST13 | T8 | `bash infra/check.sh`; `git log -p | grep -i "JWT_SECRET="`; open `backend/lambda.zip` | Check prints "environment has no secrets" for all 3 functions; Git and the zip contain no `.env` or secret values | Floci |
| ST14 | T9 | Register a project titled `<img src=x onerror=alert(1)>` and raise an issue with a `<script>` in it; open the pages as the supervisor | The text is shown as typed; no script runs | Floci (browser) |
| ST15 | T10 | `aws iam get-role-policy --role-name gpt-s2-milestones-role --policy-name gpt-s2-milestones-least-privilege` | Only GetSecretValue on `gpt/app-secrets*`, PutEvents on `gpt-events`, Put/GetObject on `gpt-submissions/projects/*`, own log group | Floci |
| ST16 | T11 | Approve a milestone, then read `GET /api/reviews?milestoneId=` and `bash infra/logs.sh s3 review.decided` | The review shows the supervisor, time and version; the log line has the user id and request id but no comment text | Floci + automated |
| ST17 | T12 | Send a 50 KB JSON body to `POST /api/projects`; call `repo-activity?refresh=1` twice in a row | `413` for the body; the second GitHub call returns the saved result (`cached: true`) | Floci + automated |
| ST18 | T13 | Send a fake `ProjectAccepted` for a project that is still pending: `aws lambda invoke --function-name gpt-s2-milestones --payload file://infra/events/project-accepted.json` (edit the id first) | Answer `{"created":0}`; no milestones appear | Floci + automated |
| ST19 | T8, T9 | `curl -s -D - -o /dev/null -H "Origin: https://evil.example" $API/api/health` | No `Access-Control-Allow-Origin` header (CORS allows only `http://localhost:4566`) | Floci (part of `check.sh`) |

## Running the automated tests

```bash
cd backend
npm install
npm test          # starts a Postgres container (gpt-test-db), runs s1, s2, s3, prints the totals
docker stop gpt-test-db
```

The tests never touch Neon, Floci or GitHub: the database driver is replaced by a stub that sends the same SQL to the test container, and GitHub calls are replaced by fake answers.

Results at the time of writing: S1 50 passed, S2 38 passed, S3 27 passed, 0 failed.
