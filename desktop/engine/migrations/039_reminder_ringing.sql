-- The organizer's log gains one state: ringing, a reminder claimed by whoever rings it (the reminder job or the
-- ten-minute tick) while it is being said. It becomes 'said' only once the reminder was posted; one that failed is
-- let go and rung again, and one left ringing by a crash is taken over after a few minutes.
alter table organizer_actions drop constraint if exists organizer_actions_status_check;
alter table organizer_actions add constraint organizer_actions_status_check
  check (status in ('apply', 'applied', 'undone', 'confirm', 'dismissed', 'failed', 'said', 'held', 'skipped', 'revert', 'ringing'));
