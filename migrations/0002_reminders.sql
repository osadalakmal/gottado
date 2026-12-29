ALTER TABLE tasks ADD COLUMN remind INTEGER;      -- minutes before due; 0 = at due time; NULL = none
ALTER TABLE tasks ADD COLUMN reminded TEXT;       -- server only: key of the last reminder sent
ALTER TABLE users ADD COLUMN tz TEXT;             -- IANA zone, so "17:00" means the user's 17:00

CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX push_subs_user ON push_subs(user_id);

CREATE INDEX tasks_remind ON tasks(due) WHERE remind IS NOT NULL AND done_at IS NULL AND deleted_at IS NULL;
