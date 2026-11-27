# Deploy on Floci (final phase)

This puts the whole system on Floci, the local copy of AWS used in Labs 7 and 8. The Vercel deployment from Phase 1 stays as the backup.

## What gets built

| Part | AWS service | Name |
|---|---|---|
| Website | S3 (static website) | `gpt-web` |
| One public API address | API Gateway (HTTP API) | `gpt-http-api` |
| S1 Team and Project Registration | Lambda | `gpt-s1-projects` |
| S2 Milestones and Submissions | Lambda | `gpt-s2-milestones` |
| S3 Review and Progress Monitoring | Lambda | `gpt-s3-reviews` |
| Secrets (database URL, JWT secret, Turnstile, GitHub) | Secrets Manager | `gpt/app-secrets` |
| Milestone files (private) | S3 | `gpt-submissions` |
| Messages between services | EventBridge bus + 2 rules | `gpt-events` |
| Nightly risk job | EventBridge schedule | `gpt-nightly-risk` |
| Review notifications | SNS topic (+ SQS inbox to read them) | `gpt-review-notifications` |
| Daily risk history | DynamoDB | `gpt-risk-snapshots` |
| Logs | CloudWatch Logs | `/aws/lambda/gpt-*` |
| Permissions | IAM, one role per function | `gpt-*-role` |
| Main database | Neon Postgres (outside Floci) | |

AWS services per component (the brief asks for at least 3):

| Component | Services it uses |
|---|---|
| S1 | Lambda, API Gateway, Secrets Manager, EventBridge (publishes ProjectAccepted), IAM, CloudWatch Logs |
| S2 | Lambda, API Gateway, Secrets Manager, S3 (presigned uploads and downloads), EventBridge (receives ProjectAccepted, publishes MilestoneSubmitted), IAM, CloudWatch Logs |
| S3 | Lambda, API Gateway, Secrets Manager, SNS, DynamoDB, EventBridge (receives MilestoneSubmitted, nightly schedule), IAM, CloudWatch Logs |

## Before the first run (once)

1. **Install the tools** from the Floci Quick Installation Guide: Docker Desktop (with WSL 2), Git Bash, Node.js 20 or newer, AWS CLI v2.
2. **Create the `floci` AWS profile** (same as Lab 7). In Git Bash:
   ```bash
   aws configure --profile floci          # Access key: test   Secret: test   Region: us-east-1   Output: json
   aws configure set endpoint_url http://localhost:4566 --profile floci
   ```
3. **Run the new database migrations on Neon.** Open Neon > SQL Editor, choose the **development** branch, and run these files in order, pasting each one whole:
   `backend/db/003_s1_final_phase.sql`, `backend/db/004_s2_milestones.sql`, `backend/db/005_s3_reviews.sql`.
   They are safe to run twice. Later, run the same three on the production branch.
4. **Check `backend/.env`** has `DATABASE_URL`, `JWT_SECRET` (32+ characters) and `TURNSTILE_SECRET_KEY`. `GITHUB_TOKEN` is optional. The setup script copies these into Secrets Manager. They never go into the zip, the Lambda settings or Git.

## Build everything

Open Git Bash in the project folder (the one that contains `backend`, `frontend` and `infra`):

```bash
docker compose -f infra/floci/docker-compose.yml up -d      # start Floci (wait about 20 seconds)
bash infra/setup-all.sh                                      # builds steps 1 to 7, then runs the check
```

The last lines print the website and API addresses. Open the website:
**http://localhost:4566/gpt-web/index.html**

`setup-all.sh` runs these steps. Each one can be run again on its own:

| Script | Does |
|---|---|
| `infra/01-secrets.sh` | Copies the secrets from `backend/.env` into Secrets Manager (values are never printed) |
| `infra/02-iam.sh` | Creates one IAM role per function with the policy in `infra/iam/` |
| `infra/03-resources.sh` | S3 buckets, DynamoDB table, SNS topic and SQS inbox, EventBridge bus, log groups |
| `infra/04-lambdas.sh` | `npm install`, `npm run zip`, creates or updates the 3 functions |
| `infra/05-api.sh` | API Gateway with every route sent to the right function |
| `infra/06-events.sh` | EventBridge rules and the nightly schedule |
| `infra/07-website.sh` | Writes the API address into `frontend/js/config.js` and uploads the website |
| `infra/check.sh` | Checks all of the above and changes nothing |

## After changing code

```bash
bash infra/update-code.sh      # new zip for the 3 functions + upload the website again
```

## First accounts

Students register on the website. Create the first admin and a supervisor from your PC (same as Phase 1). The script asks for the password, so it never appears in the shell history:

```bash
cd backend
npm run create-staff -- admin "Project Coordinator" coordinator@example.edu
npm run create-staff -- supervisor "Dr Sara Ali" sara.ali@example.edu
```

After that, the admin can add more staff on the Dashboard page.

## Useful commands for the demo

```bash
bash infra/logs.sh s1                      # last CloudWatch lines of S1 (s2, s3 also work)
bash infra/logs.sh s1 auth.login.failed    # only failed logins
bash infra/inbox.sh                        # notifications SNS delivered (review decisions, "review waiting", high risk)
bash infra/run-risk-job.sh                 # run the nightly risk job now and show the DynamoDB records
aws --profile floci s3 ls s3://gpt-submissions --recursive     # uploaded milestone files
```

Floci Dash (looks like the AWS Console): http://localhost:4566/_floci/ui

## Problems

| You see | Fix |
|---|---|
| `Floci is not running` | Start Docker Desktop, then `docker compose -f infra/floci/docker-compose.yml up -d` |
| Health shows `secrets_unavailable` | Run `bash infra/01-secrets.sh` again, then `bash infra/02-iam.sh` |
| Health shows `misconfigured` | A value is missing in `backend/.env`. Fix it and run `bash infra/01-secrets.sh` |
| Website says "Cannot reach the server" | Run `bash infra/07-website.sh` (it writes the current API address into `config.js`) |
| CORS error in the browser console | Open the site at `http://localhost:4566/...`, not by double-clicking the HTML file |
| Milestones do not appear after a project is accepted | Open the project page once: the timeline repairs itself. Then check `bash infra/logs.sh s2` for the event |
| File upload fails | Run `bash infra/03-resources.sh` again (it sets the bucket CORS rule) |
| A function says `Cannot find module` | Run `bash infra/04-lambdas.sh` (it reinstalls and rebuilds the zip) |

## Stop and start

```bash
docker compose -f infra/floci/docker-compose.yml down     # stop (everything is kept)
docker compose -f infra/floci/docker-compose.yml up -d    # start again
```
