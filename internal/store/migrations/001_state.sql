CREATE TABLE IF NOT EXISTS agentforge_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  payload jsonb NOT NULL
);
INSERT INTO agentforge_state (singleton, payload) VALUES (true, '{}') ON CONFLICT DO NOTHING;
