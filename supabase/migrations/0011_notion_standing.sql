-- Last standing pushed to Notion, stamped by the sync-notion function
-- after each successful create/update. The 10-minute refresh cron diffs
-- the live ranking against these to re-sync only the pages that actually
-- moved (a signup with 0 referrals lands last and changes nobody's rank,
-- so most runs touch nothing).
alter table public.leads
  add column if not exists notion_rank int,
  add column if not exists notion_referrals int;
