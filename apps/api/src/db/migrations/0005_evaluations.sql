CREATE TABLE evaluation_suites (
  id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  snapshot jsonb NOT NULL,
  PRIMARY KEY (id, version)
);
--> statement-breakpoint
CREATE TABLE evaluation_runs (
  id text PRIMARY KEY,
  suite_id text NOT NULL,
  suite_version integer NOT NULL,
  created_at text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
  snapshot jsonb NOT NULL,
  results jsonb NOT NULL DEFAULT '[]',
  FOREIGN KEY (suite_id, suite_version) REFERENCES evaluation_suites(id, version)
);
--> statement-breakpoint
CREATE INDEX evaluation_runs_order_idx ON evaluation_runs (created_at DESC, id DESC);
