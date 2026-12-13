CREATE TABLE IF NOT EXISTS app_user (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL
);

CREATE TABLE IF NOT EXISTS app_session (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS reading (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  reading_date date NOT NULL,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 4),
  value smallint NOT NULL CHECK (value BETWEEN 40 AND 600),
  CONSTRAINT reading_one_per_slot UNIQUE (user_id, reading_date, slot)
);
