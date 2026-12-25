-- The order GUC's events were written in. One sync writes many at one moment, and their order says which came first
-- (Quiz 1 before Quiz 2); the time alone doesn't, and without this Postgres may give them in any order. Rows from before
-- are numbered as they are stored, which is the order they were written.
alter table guc_events add column if not exists seq bigint generated always as identity;
