-- One row per like: who (a salted hash of the browser's random id) liked which post.
CREATE TABLE IF NOT EXISTS likes (
  slug   TEXT    NOT NULL,
  client TEXT    NOT NULL,   -- sha256(salt + the browser's random id): no personal data
  ipday  TEXT    NOT NULL,   -- sha256(salt + IP + day): caps likes per network per day
  at     INTEGER NOT NULL,
  PRIMARY KEY (slug, client)
);
CREATE INDEX IF NOT EXISTS likes_ipday ON likes (slug, ipday);
-- Requests per network per minute, for the rate limit; old rows are pruned.
CREATE TABLE IF NOT EXISTS hits (
  ipmin TEXT    NOT NULL PRIMARY KEY,   -- sha256(salt + IP) + ':' + minute
  n     INTEGER NOT NULL,
  at    INTEGER NOT NULL
);
