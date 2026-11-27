# Threat model

Method: STRIDE over the data flows of the Floci deployment. Scale: likelihood and impact are Low, Medium or High for a university system with about 200 students and 30 staff.

## What we protect

| Asset | Why it matters |
|---|---|
| Accounts and passwords | Taking over a supervisor account lets someone approve milestones |
| Project and milestone records | They decide whether a team is on track and are used for grading |
| Submitted files | Unpublished student work; other teams must not copy it |
| Review comments and issues | Feedback that should stay between the team and its supervisor |
| Secrets (database URL, JWT secret, Turnstile secret, GitHub token) | Anyone holding them can read the whole database or forge logins |

## Trust boundaries

1. Browser to API Gateway (the internet in a real deployment; everything sent here is untrusted).
2. Browser to S3 with a presigned link (file uploads and downloads).
3. API Gateway to the three Lambda functions.
4. Lambda to AWS services (Secrets Manager, S3, EventBridge, SNS, DynamoDB) under IAM.
5. Lambda to Neon Postgres and to the GitHub API over HTTPS (outside AWS).
6. Service to service through EventBridge events.

## Threats

| ID | STRIDE | Threat | Likelihood / impact | Controls in the system | Test |
|---|---|---|---|---|---|
| T1 | Spoofing | Password guessing or credential stuffing on `/auth/login` | High / High | bcrypt cost 12, 5 failed logins per 15 minutes per address, Turnstile, same message for wrong email and wrong password, dummy hash so timing does not reveal accounts, failures logged with a hashed IP | ST01, ST02 |
| T2 | Spoofing / Elevation | A student edits the JWT to become admin, or keeps using a token after being disabled | Medium / High | HS256 with a fixed algorithm list and a 32+ character secret from Secrets Manager; the role and the active flag are read from the database on every request, so a forged role is ignored and a disabled account is refused at once | ST03, ST04 |
| T3 | Elevation (IDOR) | A user changes an id in the URL to read or change another team's project, milestone, file, issue or invitation | High / High | Every route loads the resource and checks membership, supervisor or admin in one shared rule (`getProjectForUser`); others get 404 so ids are not confirmed; supervisors can only decide on their own projects | ST05, ST06 |
| T4 | Tampering | Mass assignment: the client sends `role`, `status`, `late` or `supervisionStatus` to skip the workflow | Medium / High | Allow-lists of fields per endpoint; unknown fields are refused with 400; statuses only change through the transition endpoints, and the SQL re-checks the current status in the same statement | ST07 |
| T5 | Tampering | Workflow abuse and race conditions: approving with open issues, submitting a milestone before the previous one is approved, two teammates submitting at once, a fifth member joining | Medium / Medium | Conditional updates and single-statement CTEs (`WHERE status = ...`), unique version numbers, row lock on the project and a database trigger for the 4-member limit | ST08, ST09 |
| T6 | Tampering / DoS | Malicious file upload: executable, oversized file, path traversal in the name, or pointing the submission at another team's file | Medium / High | Type allow-list (PDF, ZIP, DOCX, PPTX); 20 MB limit signed into the presigned URL and checked again from S3; file names cleaned; random key under `projects/<id>/milestones/<id>/`; the key is checked against that prefix; upload links limited to 30 per hour per user; files are downloaded as attachments, never shown inline | ST10, ST11 |
| T7 | Information disclosure | The private bucket or old links leak student work | Medium / High | Bucket has no public access and default encryption; links last 5 minutes and are created only after the access check; the S2 role can only touch `projects/*` and cannot delete or list other prefixes | ST12 |
| T8 | Information disclosure | Secrets end up in Git, the Lambda zip, Lambda settings, logs or the browser | Medium / High | Secrets only in `backend/.env` (git-ignored) and Secrets Manager; the zip builder skips `.env`; `check.sh` fails if a function has a secret in its environment; logs carry ids and event names, never bodies, passwords, tokens, comments or links | ST13 |
| T9 | Tampering (XSS) | A title, comment or issue containing a script runs in a supervisor's browser | Medium / High | All API data is written with `textContent`; user links are shown only when they are `https://`; security headers (`nosniff`, frame denial) and a CSP on the Vercel site | ST14 |
| T10 | Elevation | Lambda credentials are abused if one function is compromised | Low / High | One IAM role per function with only its own actions and resources (`infra/iam/*.json`): S1 cannot read files, S2 cannot publish to SNS, S3 cannot write to S3; none can change IAM | ST15 |
| T11 | Repudiation | A supervisor denies approving, or a team denies a late submission | Medium / Medium | Every decision is saved with who and when (reviews, submission versions, issue history) and logged to CloudWatch with the request id | ST16 |
| T12 | Denial of service | Floods of requests, large bodies, or many GitHub lookups using up the rate limit | Medium / Medium | 10 KB JSON body limit, rate limits on login, register and upload links, GitHub results cached for 10 minutes with a refresh at most once a minute, 5-second timeout on GitHub calls, Lambda timeout of 15 s | ST17 |
| T13 | Spoofing | A forged event on the bus (for example a fake `ProjectAccepted`) | Low / Medium | Only the S1 and S2 roles may `PutEvents` on `gpt-events`; rules match the exact source; S2 creates milestones only if the project is really accepted in the database | ST18 |

## Known limits (stated honestly)

- Floci runs on plain HTTP on localhost. On real AWS the API and S3 would be HTTPS only and the bucket policy would deny non-TLS requests.
- Rate-limit counters live in each Lambda instance, so the limit is per instance. A shared store (DynamoDB or Redis) would make it global.
- Uploaded files are not virus-scanned. On AWS this would be an S3 event that triggers a scanner and holds files until they pass.
- The Turnstile keys used in the demo are Cloudflare's test keys. Production would use the real site and secret keys.
- Floci may not enforce IAM policies or S3 signatures as strictly as AWS does. The policies and bucket settings are written for real AWS; on Floci the application checks (access rules, presigned links issued only after them, unguessable keys) are what protect the files.
