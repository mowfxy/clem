-- For D1 databases created before admin-schema.sql had these two. Only adds, safe to run again, and nothing depends on it:
-- without them the daily mail cleanup reads every old audit entry, and finding a person by email reads every person.
-- npx wrangler d1 execute clem-workspaces --remote --file cloudflare/cleanup-indexes.sql
CREATE INDEX IF NOT EXISTS desktop_audit_log_mail ON desktop_audit_log(created_at) WHERE action='email.send';
CREATE INDEX IF NOT EXISTS desktop_activity_email_lower ON desktop_activity(lower(email));
