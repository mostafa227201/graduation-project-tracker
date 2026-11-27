# Graduation Project Tracker

Group project for 26CSCN29H Cloud Computing and Cloud Security (Group 43).

Teams register their graduation project with a supervisor and submit four milestones (proposal, prototype, report, defense). Supervisors raise review issues, request changes or approve milestones. The admin sets the deadlines, manages staff accounts and sees which teams are behind schedule.

| Service | Owner | Lambda function |
|---|---|---|
| S1 Team and Project Registration | Mostafa Zeiad | `gpt-s1-projects` |
| S2 Milestones and Submissions | Seifallah Mohamed | `gpt-s2-milestones` |
| S3 Review and Progress Monitoring | Omar Abdelmonem | `gpt-s3-reviews` |

## Architecture (final phase, on Floci)

```
Browser ── http://localhost:4566/gpt-web ──> S3 website (HTML, CSS, JS)
   │
   ├── API Gateway gpt-http-api ──> Lambda S1 ──┐
   │                            ──> Lambda S2 ──┼──> Neon Postgres (main data)
   │                            ──> Lambda S3 ──┘
   │                                   all three read their secrets from Secrets Manager
   │                                   and write logs to CloudWatch Logs
   └── presigned PUT / GET ──> S3 gpt-submissions (private milestone files)

S1 ──ProjectAccepted──> EventBridge gpt-events ──> S2 (creates the 4 milestones)
S2 ──MilestoneSubmitted──> EventBridge gpt-events ──> S3 ──> SNS "review waiting"
EventBridge schedule (nightly) ──> S3 ──> DynamoDB gpt-risk-snapshots (+ SNS high-risk alert)
S3 review decisions ──> SNS gpt-review-notifications ──> SQS inbox (and any email subscriber)
```

The Phase 1 deployment (frontend and API on Vercel, Neon Postgres) still works as the backup. The same code runs in both places: `backend/server.js` on Vercel and your PC, `backend/lambdas/*.js` on Lambda.

## Folders

```
frontend/        index.html (login), projects.html, project.html, dashboard.html, css/, js/
backend/
  http-app.js    Express app shared by every entry point
  mounts.js      which routes belong to which service
  server.js      local and Vercel entry point (all services in one app)
  lambdas/       one Lambda entry point per service
  routes/ controllers/ services/ shared/
  db/            SQL migrations 001 to 005 (run in the Neon SQL Editor)
  tests/         service tests (npm test)
  scripts/       zip-lambda.js, create-staff.js
infra/           Floci scripts (setup-all.sh, check.sh, ...), iam/ policies, floci/docker-compose.yml
docs/            guides, API contract, threat model, security tests
evidence/        screenshots and test output
```

## Documents

- [docs/floci-deploy.md](docs/floci-deploy.md): build the whole system on Floci, step by step
- [docs/setup-and-deploy.md](docs/setup-and-deploy.md): run locally and the Vercel backup
- [docs/api-contract.md](docs/api-contract.md): every endpoint and the status rules
- [docs/threat-model.md](docs/threat-model.md): 13 threats (STRIDE) and their controls
- [docs/security-tests.md](docs/security-tests.md): 19 security tests and how to run the automated ones

## Secrets

No secret is in this repository. `backend/.env` is git-ignored; `backend/.env.example` lists the names only. On Floci the secrets live in Secrets Manager (`gpt/app-secrets`) and are read by the functions at start-up.
