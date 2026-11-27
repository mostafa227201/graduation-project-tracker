CREATE TABLE IF NOT EXISTS milestone_deadlines (
  type          TEXT        NOT NULL CHECK (type IN ('proposal', 'prototype', 'report', 'defense')),
  academic_year VARCHAR(7)  NOT NULL CHECK (academic_year ~ '^[0-9]{4}-[0-9]{2}$'),
  due_date      TIMESTAMPTZ NOT NULL,
  updated_by    INTEGER     NOT NULL REFERENCES users (id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (type, academic_year)
);

CREATE TABLE IF NOT EXISTS milestones (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   INTEGER     NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  type         TEXT        NOT NULL CHECK (type IN ('proposal', 'prototype', 'report', 'defense')),
  position     SMALLINT    NOT NULL CHECK (position BETWEEN 1 AND 4),
  academic_year VARCHAR(7) NOT NULL,
  status       TEXT        NOT NULL DEFAULT 'not_started'
               CHECK (status IN ('not_started', 'submitted', 'changes_requested', 'approved')),
  submitted_at TIMESTAMPTZ,
  late         BOOLEAN     NOT NULL DEFAULT false,
  reviewed_by  INTEGER     REFERENCES users (id),
  reviewed_at  TIMESTAMPTZ,
  approved_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, type),
  UNIQUE (project_id, position)
);

CREATE TABLE IF NOT EXISTS submissions (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  milestone_id INTEGER       NOT NULL REFERENCES milestones (id) ON DELETE CASCADE,
  version      SMALLINT      NOT NULL CHECK (version >= 1),
  submitted_by INTEGER       NOT NULL REFERENCES users (id),
  link_url     VARCHAR(500),
  file_key     VARCHAR(500),
  file_name    VARCHAR(200),
  file_size    INTEGER       CHECK (file_size > 0),
  notes        VARCHAR(1000),
  late         BOOLEAN       NOT NULL DEFAULT false,
  submitted_at TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
  withdrawn_at TIMESTAMPTZ,
  UNIQUE (milestone_id, version),
  CHECK (link_url IS NOT NULL OR file_key IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS milestones_status_idx ON milestones (status, academic_year);
CREATE INDEX IF NOT EXISTS submissions_milestone_idx ON submissions (milestone_id);
