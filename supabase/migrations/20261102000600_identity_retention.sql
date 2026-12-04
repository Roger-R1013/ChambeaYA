-- =============================================================================
-- ChambeaYA! - Migración 0006: conservación de documentos de identidad y auditoría (D3)
--
-- ESTADO: BORRADOR - SIN APLICAR. Requiere 0004 y 0005. Migración aditiva y
-- no destructiva: solo añade columnas, una tabla, disparadores y funciones.
--
-- Política de conservación (aprobada el 2026-11-02):
--   * verified  -> se eliminan las imágenes de identidad 30 días después de la revisión.
--   * rejected  -> se eliminan 60 días después de la última actividad (revisión o carga)
--                  si el trabajador no vuelve a enviar el expediente.
--   * Sin presentar (unverified) -> se eliminan 30 días después de la última carga.
--   * pending   -> se conservan mientras estén en revisión.
--   * Archivos huérfanos en los buckets privados, sin fila asociada, por ejemplo, de
--     cuentas eliminadas o cargas interrumpidas -> se eliminan después de 24 horas.
-- Tras la eliminación solo queda un registro mínimo de auditoría (quién, cuándo,
-- resultado y nota de revisión). Excluye imágenes y rutas de Storage.
--
-- Los archivos solo se pueden eliminar con la API de Storage. Supabase bloquea
-- DELETE directo sobre storage.objects. La eliminación la realiza la Edge Function
-- supabase/functions/purge-identity-documents, que llama a las dos funciones
-- reservadas al rol service_role que se definen a continuación.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Metadatos de revisión en worker_profiles. El titular puede leerlos con la
--    política SELECT existente. Los usuarios carecen de permisos para modificarlos.
-- ---------------------------------------------------------------------------
alter table public.worker_profiles
  add column verification_submitted_at timestamptz,
  add column verification_reviewed_at  timestamptz,
  -- Nota de revisión, por ejemplo, el motivo de rechazo. Solo la ve el titular.
  add column verification_note         text;

alter table public.worker_profiles
  add constraint worker_profiles_verification_note_length
    check (verification_note is null or char_length(verification_note) <= 500);

comment on column public.worker_profiles.verification_note is 'Reviewer note / rejection reason. Set by reviewers (service_role). Visible only to the owner.';

-- ---------------------------------------------------------------------------
-- 2. Registro de auditoría sin imágenes
-- ---------------------------------------------------------------------------
create type public.identity_verification_event as enum ('submitted', 'approved', 'rejected', 'reset', 'purged');

create table public.identity_verification_events (
  id         bigint generated always as identity primary key,
  worker_id  uuid not null references public.worker_profiles (id) on delete cascade,
  event      public.identity_verification_event not null,
  note       text,
  created_at timestamptz not null default now(),

  constraint identity_verification_events_note_length check (note is null or char_length(note) <= 500)
);

comment on table public.identity_verification_events is 'Minimal audit of identity reviews. Never stores images or storage paths.';

create index identity_verification_events_worker_idx on public.identity_verification_events (worker_id, created_at desc);

alter table public.identity_verification_events enable row level security;
revoke all on public.identity_verification_events from anon, authenticated;
grant select on public.identity_verification_events to authenticated;

create policy "identity_verification_events: owner can read"
  on public.identity_verification_events for select
  to authenticated
  using ((select auth.uid()) = worker_id);

-- ---------------------------------------------------------------------------
-- 3. Registra cada cambio de verification_status, desde la RPC de envío o el
--    panel de Supabase. Se ejecuta después de protect_worker_profile_fields
--    por el orden alfabético de disparadores. Los usuarios siguen sin editar el estado directamente.
-- ---------------------------------------------------------------------------
create or replace function public.track_verification_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.identity_verification_event;
begin
  if new.verification_status is not distinct from old.verification_status then
    return new;
  end if;

  case new.verification_status
    when 'pending' then
      v_event := 'submitted';
      new.verification_submitted_at := now();
      new.verification_reviewed_at := null;
      new.verification_note := null;
    when 'verified' then
      v_event := 'approved';
      new.verification_reviewed_at := now();
    when 'rejected' then
      v_event := 'rejected';
      new.verification_reviewed_at := now();
    else
      v_event := 'reset';
      new.verification_submitted_at := null;
      new.verification_reviewed_at := null;
  end case;

  insert into public.identity_verification_events (worker_id, event, note)
  values (new.id, v_event, case when v_event in ('approved', 'rejected') then new.verification_note end);

  return new;
end;
$$;

revoke execute on function public.track_verification_status() from public, anon, authenticated;

create trigger worker_profiles_track_verification
  before update of verification_status on public.worker_profiles
  for each row execute function public.track_verification_status();

-- ---------------------------------------------------------------------------
-- 4. Funciones auxiliares de purga para la Edge Function, reservadas a service_role
-- ---------------------------------------------------------------------------

-- Archivos cuya eliminación corresponde en este momento, según la política de conservación.
create or replace function public.storage_objects_due_for_purge()
returns table (bucket_id text, object_name text, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  with activity as (
    select w.id as worker_id,
           w.verification_status,
           w.verification_reviewed_at,
           max(d.created_at) as last_upload_at
      from public.worker_profiles w
      join public.identity_documents d on d.worker_id = w.id
     group by w.id
  ),
  expired_workers as (
    select a.worker_id,
           case a.verification_status
             when 'verified' then 'verified_30d'
             when 'rejected' then 'rejected_60d'
             else 'not_submitted_30d'
           end as reason
      from activity a
     where (a.verification_status = 'verified'
              and a.verification_reviewed_at < now() - interval '30 days')
        or (a.verification_status = 'rejected'
              and greatest(coalesce(a.verification_reviewed_at, a.last_upload_at), a.last_upload_at) < now() - interval '60 days')
        or (a.verification_status = 'unverified'
              and a.last_upload_at < now() - interval '30 days')
  )
  -- Imágenes de identidad de solicitudes vencidas.
  select 'identity-documents'::text, d.storage_path, e.reason
    from expired_workers e
    join public.identity_documents d on d.worker_id = e.worker_id
  union all
  -- Archivos de identidad huérfanos por cuentas eliminadas o cargas sustituidas o interrumpidas.
  select o.bucket_id, o.name, 'orphan_24h'
    from storage.objects o
   where o.bucket_id = 'identity-documents'
     and o.created_at < now() - interval '24 hours'
     and not exists (select 1 from public.identity_documents d where d.storage_path = o.name)
  union all
  -- Archivos de certificados huérfanos.
  select o.bucket_id, o.name, 'orphan_24h'
    from storage.objects o
   where o.bucket_id = 'worker-certificates'
     and o.created_at < now() - interval '24 hours'
     and not exists (select 1 from public.worker_certificates c where c.storage_path = o.name);
$$;

revoke execute on function public.storage_objects_due_for_purge() from public, anon, authenticated;
grant execute on function public.storage_objects_due_for_purge() to service_role;

-- Elimina las filas de archivos ya borrados de Storage y registra un evento
-- 'purged' por trabajador afectado. Si un archivo aún existe, se conserva
-- su fila. La eliminación en Storage falló y volverá a intentarse.
create or replace function public.finalize_storage_purge(p_bucket text, p_paths text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  if p_bucket = 'identity-documents' then
    with removed as (
      delete from public.identity_documents d
       where d.storage_path = any (p_paths)
         and not exists (
           select 1 from storage.objects o where o.bucket_id = p_bucket and o.name = d.storage_path
         )
      returning d.worker_id
    ),
    logged as (
      insert into public.identity_verification_events (worker_id, event)
      select distinct r.worker_id, 'purged'::public.identity_verification_event from removed r
      returning 1
    )
    select count(*) into v_count from removed;
  elsif p_bucket = 'worker-certificates' then
    with removed as (
      delete from public.worker_certificates c
       where c.storage_path = any (p_paths)
         and not exists (
           select 1 from storage.objects o where o.bucket_id = p_bucket and o.name = c.storage_path
         )
      returning 1
    )
    select count(*) into v_count from removed;
  else
    raise exception 'unsupported_bucket' using errcode = '22023';
  end if;

  return v_count;
end;
$$;

revoke execute on function public.finalize_storage_purge(text, text[]) from public, anon, authenticated;
grant execute on function public.finalize_storage_purge(text, text[]) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Programación diaria opcional. Ejecutar por separado después de habilitar
--    pg_cron y pg_net, desplegar la Edge Function y guardar el secreto en Vault.
--    Se deja comentada deliberadamente porque requiere autorización explícita.
-- ---------------------------------------------------------------------------
-- select vault.create_secret('<PURGE_CRON_SECRET>', 'purge_cron_secret');
-- select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--
-- select cron.schedule(
--   'purge-identity-documents-daily',
--   '30 7 * * *',  -- 03:30 Bolivia (UTC-4)
--   $cron$
--     select net.http_post(
--       url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
--                  || '/functions/v1/purge-identity-documents',
--       headers := jsonb_build_object(
--                    'Content-Type', 'application/json',
--                    'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'purge_cron_secret')
--                  ),
--       body    := '{}'::jsonb
--     );
--   $cron$
-- );
