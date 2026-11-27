ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS supervision_decided_at TIMESTAMPTZ;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS supervision_note VARCHAR(500);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS repo_status TEXT
  CHECK (repo_status IN ('ok', 'private_or_missing', 'error'));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS repo_last_commit_at TIMESTAMPTZ;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS repo_commits_14d INTEGER;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS repo_checked_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS invitations (
  id           INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   INTEGER      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  email        VARCHAR(254) NOT NULL CHECK (email = lower(email)),
  invited_by   INTEGER      NOT NULL REFERENCES users (id),
  status       TEXT         NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ  NOT NULL,
  responded_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS invitations_one_pending
  ON invitations (project_id, email) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS invitations_email_idx ON invitations (email);

CREATE OR REPLACE FUNCTION enforce_team_max() RETURNS trigger AS $$
BEGIN
  PERFORM 1 FROM projects WHERE id = NEW.project_id FOR UPDATE;
  IF (SELECT count(*) FROM project_members WHERE project_id = NEW.project_id) >= 4 THEN
    RAISE EXCEPTION 'TEAM_FULL' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS project_members_max_4 ON project_members;
CREATE TRIGGER project_members_max_4
  BEFORE INSERT ON project_members
  FOR EACH ROW EXECUTE FUNCTION enforce_team_max();

