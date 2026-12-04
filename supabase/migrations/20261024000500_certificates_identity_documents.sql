-- =============================================================================
-- ChambeaYA! - Migración 0005: certificados y documentos de identidad privados
--
-- ESTADO: BORRADOR - SIN APLICAR. Incluye decisiones de seguridad que requieren
-- aprobación explícita (véase «DECISIONES»). Migración aditiva y no destructiva.
--
-- Principios:
--   * Solo buckets privados, sin URL públicas para certificados ni documentos de
--     identidad. El titular lee con URL firmadas de corta duración. Los revisores
--     acceden mediante service_role o el panel de Supabase.
--   * Las tablas guardan únicamente la ruta en Storage, sin datos en Base64.
--   * El trabajador nunca puede cambiar verification_status a 'verified' o 'rejected'.
--     La única transición que puede iniciar es unverified/rejected ->
--     pending, después de cargar las tres imágenes requeridas.
--   * El sistema no realiza ni afirma realizar verificaciones automáticas de identidad.
--     La comparación facial, la prueba de vida y la validación documental requieren un proveedor especializado.
--
-- DECISIONES (APROBADAS EL 2026-11-02):
--   D1. Revisores: solo service_role o el panel de Supabase. Aún no hay rol de revisión en la aplicación.
--   D2. submit_identity_verification() permite al trabajador pasar de unverified/rejected
--       -> pending, solo si las tres imágenes existen en la tabla y en Storage.
--       El UPDATE directo de la columna sigue prohibido.
--   D3. Conservación y eliminación segura: véase la migración 0006 y la Edge Function
--       purge-identity-documents.
--
-- CORRECCIONES DE SEGURIDAD (revisión del 2026-11-02):
--   H2. identity_documents_editable() no recibe argumentos para impedir consultas sobre otros usuarios.
--   H3. La RPC de envío comprueba que los archivos existan en Storage.
--   H4. Las filas solo pueden apuntar a objetos existentes en el bucket correspondiente.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Buckets privados
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('worker-certificates', 'worker-certificates', false, 5242880,
     array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('identity-documents',  'identity-documents',  false, 5242880,
     array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Certificados y licencias
-- ---------------------------------------------------------------------------
create table public.worker_certificates (
  id            uuid primary key default gen_random_uuid(),
  worker_id     uuid not null default auth.uid() references public.worker_profiles (id) on delete cascade,
  title         text not null,
  issuer        text,
  issued_on     date,
  storage_path  text not null unique,
  review_status public.verification_status not null default 'pending',
  created_at    timestamptz not null default now(),

  constraint worker_certificates_title_length  check (char_length(btrim(title)) between 3 and 120),
  constraint worker_certificates_issuer_length check (issuer is null or char_length(btrim(issuer)) <= 120),
  constraint worker_certificates_issued_past   check (issued_on is null or issued_on <= current_date),
  constraint worker_certificates_path_owner    check (split_part(storage_path, '/', 1) = worker_id::text)
);

comment on table public.worker_certificates is 'Worker certificates/licences. Files live in the PRIVATE bucket worker-certificates. review_status is set by reviewers only.';

create index worker_certificates_worker_idx on public.worker_certificates (worker_id);

alter table public.worker_certificates enable row level security;
revoke all on public.worker_certificates from anon, authenticated;
grant select, delete on public.worker_certificates to authenticated;
-- Los usuarios no pueden insertar valores en review_status, id ni created_at.
grant insert (worker_id, title, issuer, issued_on, storage_path) on public.worker_certificates to authenticated;

create policy "worker_certificates: owner can read"
  on public.worker_certificates for select
  to authenticated
  using ((select auth.uid()) = worker_id);

create policy "worker_certificates: owner can add"
  on public.worker_certificates for insert
  to authenticated
  with check (
    (select auth.uid()) = worker_id
    -- H4: el archivo debe existir en el bucket de certificados, en la carpeta propia según RLS de Storage.
    and exists (
      select 1 from storage.objects o
       where o.bucket_id = 'worker-certificates' and o.name = storage_path
    )
  );

create policy "worker_certificates: owner can remove"
  on public.worker_certificates for delete
  to authenticated
  using ((select auth.uid()) = worker_id);

-- Máximo de 10 certificados por trabajador. La base de datos aplica el límite.
create or replace function public.enforce_worker_certificate_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.worker_certificates c where c.worker_id = new.worker_id) >= 10 then
    raise exception 'certificate_limit_reached' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger worker_certificates_enforce_limit
  before insert on public.worker_certificates
  for each row execute function public.enforce_worker_certificate_limit();

-- Políticas de Storage: solo el titular accede a su carpeta (<uid>/...). Se excluye el rol anon.
create policy "worker-certificates: owner can read own files"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'worker-certificates' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "worker-certificates: worker can upload to own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'worker-certificates'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.worker_profiles w where w.id = (select auth.uid()))
  );

create policy "worker-certificates: owner can delete own files"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'worker-certificates' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- 3. Documentos de identidad (anverso, reverso y fotografía facial)
-- ---------------------------------------------------------------------------
create type public.identity_document_kind as enum ('id_front', 'id_back', 'selfie');

create table public.identity_documents (
  worker_id    uuid not null default auth.uid() references public.worker_profiles (id) on delete cascade,
  kind         public.identity_document_kind not null,
  storage_path text not null unique,
  created_at   timestamptz not null default now(),
  primary key (worker_id, kind),

  constraint identity_documents_path_owner check (split_part(storage_path, '/', 1) = worker_id::text)
);

comment on table public.identity_documents is 'Pointers to PRIVATE identity images (bucket identity-documents). Never public, never Base64.';

alter table public.identity_documents enable row level security;
revoke all on public.identity_documents from anon, authenticated;
grant select, delete on public.identity_documents to authenticated;
grant insert (worker_id, kind, storage_path) on public.identity_documents to authenticated;

-- Función auxiliar: solo permite editar al usuario si su expediente no está en revisión ni verificado.
-- H2: sin parámetros. Siempre usa auth.uid() para impedir consultas sobre otros usuarios.
create or replace function public.identity_documents_editable()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.worker_profiles w
     where w.id = (select auth.uid()) and w.verification_status in ('unverified', 'rejected')
  );
$$;

revoke execute on function public.identity_documents_editable() from public, anon;
grant execute on function public.identity_documents_editable() to authenticated;

create policy "identity_documents: owner can read"
  on public.identity_documents for select
  to authenticated
  using ((select auth.uid()) = worker_id);

create policy "identity_documents: owner can add while editable"
  on public.identity_documents for insert
  to authenticated
  with check (
    (select auth.uid()) = worker_id
    and public.identity_documents_editable()
    -- H4: el archivo debe existir en el bucket de identidad.
    and exists (
      select 1 from storage.objects o
       where o.bucket_id = 'identity-documents' and o.name = storage_path
    )
  );

create policy "identity_documents: owner can remove while editable"
  on public.identity_documents for delete
  to authenticated
  using ((select auth.uid()) = worker_id and public.identity_documents_editable());

-- Políticas de Storage para el bucket privado.
create policy "identity-documents: owner can read own files"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'identity-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "identity-documents: worker can upload while editable"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.identity_documents_editable()
  );

create policy "identity-documents: worker can delete while editable"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'identity-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.identity_documents_editable()
  );

-- ---------------------------------------------------------------------------
-- 4. RPC para enviar a revisión manual (decisión D2). El envío nunca asigna 'verified'.
-- ---------------------------------------------------------------------------
create or replace function public.submit_identity_verification()
returns public.verification_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- H3: los tres tipos deben existir en la tabla y sus archivos deben estar en Storage.
  if (
    select count(distinct d.kind)
      from public.identity_documents d
      join storage.objects o on o.bucket_id = 'identity-documents' and o.name = d.storage_path
     where d.worker_id = v_uid
  ) < 3 then
    raise exception 'identity_documents_incomplete' using errcode = '22023';
  end if;

  update public.worker_profiles
     set verification_status = 'pending'
   where id = v_uid
     and verification_status in ('unverified', 'rejected');

  if not found then
    if exists (select 1 from public.worker_profiles where id = v_uid) then
      raise exception 'verification_not_editable' using errcode = 'P0001';
    end if;
    raise exception 'worker_profile_not_found' using errcode = 'P0002';
  end if;

  return 'pending';
end;
$$;

revoke execute on function public.submit_identity_verification() from public, anon;
grant execute on function public.submit_identity_verification() to authenticated;
