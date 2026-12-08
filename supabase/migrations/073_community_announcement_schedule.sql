create extension if not exists pg_cron;
select cron.schedule(
  'lifeledger-community-announcement-delivery',
  '* * * * *',
  'select lifeledger_internal.hoa_dispatch_due_community_announcements()'
);
