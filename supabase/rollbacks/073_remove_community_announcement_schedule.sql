select cron.unschedule(jobid) from cron.job
where jobname='lifeledger-community-announcement-delivery';
