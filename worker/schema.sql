CREATE TABLE runs (
  player_id    TEXT NOT NULL,
  date         TEXT NOT NULL,
  current_q    INTEGER NOT NULL DEFAULT 0,
  q_started_at INTEGER,
  score        INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (player_id, date)
) WITHOUT ROWID;

CREATE TABLE answers (
  player_id  TEXT NOT NULL,
  date       TEXT NOT NULL,
  q_index    INTEGER NOT NULL,
  submitted  TEXT,
  outcome    TEXT NOT NULL,
  answer     TEXT,
  rarity     TEXT,
  points     INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, date, q_index)
) WITHOUT ROWID;

CREATE TABLE misses (        -- wrong guesses
  player_id  TEXT NOT NULL,
  date       TEXT NOT NULL,
  q_index    INTEGER NOT NULL,
  guess      TEXT NOT NULL,   -- normalized
  created_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, date, q_index, guess)
) WITHOUT ROWID;