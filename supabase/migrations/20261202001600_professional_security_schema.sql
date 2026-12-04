begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

alter type public.verification_status add value if not exists 'in_review';
alter type public.verification_status add value if not exists 'corrections';

create table public.security_settings (
  singleton boolean primary key default true check (singleton),
  document_key bytea not null,
  location_retention_days integer not null default 30 check (location_retention_days between 1 and 365),
  identity_in_review_retention_days integer not null default 60 check (identity_in_review_retention_days between 1 and 365),
  require_confirmed_phone boolean not null default false
);
insert into public.security_settings (document_key) values (extensions.gen_random_bytes(32));

create table public.professional_submissions (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.worker_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  document_fingerprint bytea,
  document_last_four text,
  approved_at timestamptz,
  photo_url text,
  face_path text,
  face_notice_version text,
  face_notice_at timestamptz,
  face_captured_at timestamptz,
  location_exception text,
  face_exception text,
  phone_confirmed_at timestamptz,
  assistance_requested_at timestamptz,
  assistance_reason text
);
create unique index professional_submissions_draft_idx on public.professional_submissions(worker_id) where submitted_at is null;
create unique index professional_submissions_approved_document_idx on public.professional_submissions(document_fingerprint) where approved_at is not null;
create index professional_submissions_document_idx on public.professional_submissions(document_fingerprint) where document_fingerprint is not null;

-- Una integración con un proveedor puede incorporar eventos autenticados e idempotentes a este contrato.
-- La captura manual nunca crea ni actualiza un resultado del proveedor.
create table public.professional_biometric_checks (
  submission_id uuid primary key references public.professional_submissions(id) on delete cascade,
  provider text not null,
  provider_reference text not null,
  status text not null check (status in ('in_progress','completed','inconclusive','technical_error')),
  liveness_result text check (liveness_result in ('passed','not_passed','inconclusive')),
  face_result text check (face_result in ('passed','not_passed','inconclusive')),
  updated_at timestamptz not null default clock_timestamp(),
  unique(provider,provider_reference)
);

create table public.registration_locations (
  id bigint generated always as identity primary key,
  submission_id uuid not null references public.professional_submissions(id) on delete cascade,
  worker_id uuid not null references public.worker_profiles(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m double precision not null check (accuracy_m between 0 and 50000),
  captured_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  rules_evaluated integer not null default 0 check (rules_evaluated>=0),
  source text not null default 'browser_reported' check (source = 'browser_reported')
);
create index registration_locations_submission_idx on public.registration_locations(submission_id, received_at desc);
create index registration_locations_worker_idx on public.registration_locations(worker_id, received_at desc);
create index registration_locations_received_idx on public.registration_locations(received_at);

create table public.security_geofences (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 3 and 100),
  purpose text not null check (char_length(btrim(purpose)) between 10 and 500),
  active boolean not null default true,
  geometry jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default clock_timestamp()
);

create table public.security_alerts (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.profiles(id) on delete cascade,
  submission_id uuid references public.professional_submissions(id) on delete cascade,
  kind text not null,
  rule text not null,
  level text not null check (level in ('informative','check','priority')),
  details jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolution text
);
create index security_alerts_open_idx on public.security_alerts(worker_id, created_at desc) where resolved_at is null;
create index security_alerts_submission_idx on public.security_alerts(submission_id);

create table public.security_audit (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  resource_id uuid,
  reason text,
  details jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp()
);
create index security_audit_resource_idx on public.security_audit(resource_id, created_at desc);

create table public.account_suspensions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null,
  started_at timestamptz not null default clock_timestamp(),
  until_at timestamptz,
  actor_id uuid references public.profiles(id) on delete set null,
  lifted_at timestamptz,
  lifted_by uuid references public.profiles(id) on delete set null
);
create unique index account_suspensions_open_idx on public.account_suspensions(user_id) where lifted_at is null;

alter table public.security_settings enable row level security;
alter table public.professional_submissions enable row level security;
alter table public.professional_biometric_checks enable row level security;
alter table public.registration_locations enable row level security;
alter table public.security_geofences enable row level security;
alter table public.security_alerts enable row level security;
alter table public.security_audit enable row level security;
alter table public.account_suspensions enable row level security;
revoke all on public.security_settings, public.professional_submissions, public.professional_biometric_checks, public.registration_locations,
  public.security_geofences, public.security_alerts, public.security_audit, public.account_suspensions
  from public, anon, authenticated, service_role;

commit;
