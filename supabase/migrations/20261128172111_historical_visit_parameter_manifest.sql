alter table public.historical_visit_tests
  add column if not exists parameter_names text[] not null default '{}',
  add column if not exists missing_parameter_names text[] not null default '{}';
