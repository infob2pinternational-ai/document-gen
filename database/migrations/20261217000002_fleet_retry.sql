-- Trip saves enqueue immediately. Recover unattended from connection loss
-- or a timed-out worker, including after everyone closes the CRM.
create extension if not exists pg_cron;
select cron.schedule('b2p-fleet-retry','*/5 * * * *',
  'select fleet_internal.dispatch() where exists(select from fleet_internal.trips where synced_revision < revision)');
