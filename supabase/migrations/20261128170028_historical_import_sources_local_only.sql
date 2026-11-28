-- Historical result imports must never upload or retain source workbooks.
-- Keep this nullable for compatibility with batches created by older releases.
alter table public.historical_import_batches
  alter column storage_path drop not null;

comment on column public.historical_import_batches.storage_path is
  'Deprecated compatibility field. New historical imports must leave this NULL; source workbooks remain on the client device.';
