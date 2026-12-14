-- Telegram (docs/DESKTOP.md "Telegram"): one Clem bot on the account Worker (cloudflare/telegram.js).
-- `npm run db:telegram` applies it; every statement is safe to run again.
-- A paired chat: one per account, one account per chat. last_seen: when the person's engine last pulled the inbox.
CREATE TABLE IF NOT EXISTS telegram_links (
 user_id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL UNIQUE, from_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL DEFAULT 0, offline_noted INTEGER NOT NULL DEFAULT 0
);
-- Early access: who signed up for Telegram, and who was let in (approved_at). Owners never need a row. Everyone paired
-- before early access keeps it.
CREATE TABLE IF NOT EXISTS telegram_access (user_id TEXT PRIMARY KEY, requested_at INTEGER NOT NULL, approved_at INTEGER);
INSERT OR IGNORE INTO telegram_access(user_id,requested_at,approved_at) SELECT user_id,created_at,created_at FROM telegram_links;
-- Pairing codes: 6 digits, kept only as an HMAC (hash), single use, 10 minutes.
CREATE TABLE IF NOT EXISTS telegram_pairings (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS telegram_pairings_user ON telegram_pairings(user_id, created_at);
-- What a paired chat sent (messages and button taps), sealed like provider_links (AES-GCM bound to owner and id),
-- until the person's engine acknowledges it. lease_until: handed out and not yet acknowledged.
CREATE TABLE IF NOT EXISTS telegram_inbox (
 user_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('message','tap')), sealed BLOB NOT NULL,
 created_at INTEGER NOT NULL, lease_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, id)
) WITHOUT ROWID;
-- Messages sent in the last day, by the key their engine gave them: one asked for twice (the first answer was lost on
-- the way) is sent once. Cleared by the hourly cron.
CREATE TABLE IF NOT EXISTS telegram_sent (
 user_id TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS telegram_sent_at ON telegram_sent(at);
-- A VPS worker's relay token (docs/GUC-VPS-ENGINE.md "What goes to the VPS"): works only for /telegram/*, kept as a
-- SHA-256 hash, one per account (a new one replaces the old), revocable from the app.
CREATE TABLE IF NOT EXISTS engine_tokens (
 user_id TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER
);
-- Send to computer (/send): files sent from the paired chat for Clem on the person's PC, which puts them in the thread
-- open there. Sealed like the inbox (file id, name, type, size, the Telegram message). claimed: the person sent /send
-- for it (a file sent before the command waits a few minutes, unclaimed, for one). grp: the album it came in (several
-- screenshots in one message), so the whole album goes together. Only the PC pulls these, never a VPS.
CREATE TABLE IF NOT EXISTS telegram_drops (
 user_id TEXT NOT NULL, id TEXT NOT NULL, sealed BLOB NOT NULL, created_at INTEGER NOT NULL, grp TEXT NOT NULL DEFAULT '',
 claimed INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, id)
) WITHOUT ROWID;
-- Per account: until when files go to the PC without another /send, when the PC last looked, the messages to delete
-- from the chat once the PC has the files (the /send command, Clem's short notes), and when a note was last sent.
CREATE TABLE IF NOT EXISTS telegram_laptops (
 user_id TEXT PRIMARY KEY, armed_until INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0,
 cleanup TEXT NOT NULL DEFAULT '[]', hinted INTEGER NOT NULL DEFAULT 0, noted INTEGER NOT NULL DEFAULT 0
);
