CREATE TABLE IF NOT EXISTS reviews (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  milestone_id  INTEGER       NOT NULL REFERENCES milestones (id) ON DELETE CASCADE,
  submission_id INTEGER       REFERENCES submissions (id) ON DELETE SET NULL,
  reviewer_id   INTEGER       NOT NULL REFERENCES users (id),
  decision      TEXT          NOT NULL CHECK (decision IN ('approved', 'changes_requested')),
  comment       VARCHAR(2000),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_issues (
  id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  milestone_id  INTEGER       NOT NULL REFERENCES milestones (id) ON DELETE CASCADE,
  raised_by     INTEGER       NOT NULL REFERENCES users (id),
  title         VARCHAR(120)  NOT NULL,
  detail        VARCHAR(1000),
  status        TEXT          NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'addressed', 'resolved')),
  response_note VARCHAR(1000),
  addressed_by  INTEGER       REFERENCES users (id),
  addressed_at  TIMESTAMPTZ,
  resolved_by   INTEGER       REFERENCES users (id),
  resolved_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reviews_milestone_idx ON reviews (milestone_id, created_at);
CREATE INDEX IF NOT EXISTS review_issues_milestone_idx ON review_issues (milestone_id) WHERE status <> 'resolved';
