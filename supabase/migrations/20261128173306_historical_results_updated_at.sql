-- The existing historical-results touch trigger maintains updated_at; add the column it expects.
alter table public.historical_results
  add column if not exists updated_at timestamptz not null default now();
