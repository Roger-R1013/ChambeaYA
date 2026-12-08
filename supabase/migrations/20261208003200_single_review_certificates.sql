-- Un solo original privado, con consentimiento vinculado a la versión revisada.
begin;
alter table public.worker_certificates add column consent_to_publication boolean not null default false;
grant insert (consent_to_publication) on public.worker_certificates to authenticated;
alter table public.certificate_publication_versions add column use_original boolean not null default false;

create function public.record_initial_certificate_consent()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.certificate_publication_versions(id,document_id,worker_id,status,consented_at,use_original)
  values(gen_random_uuid(),new.id,new.worker_id,'pending',clock_timestamp(),true);
  return new;
end;
$$;
create trigger record_initial_certificate_consent after insert on public.worker_certificates
  for each row when (new.consent_to_publication) execute function public.record_initial_certificate_consent();

create function public.request_original_certificate_publication(p_document uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_owner uuid := auth.uid(); v_id uuid;
begin
  perform 1 from public.worker_certificates c where c.id=p_document and c.worker_id=v_owner for update;
  if not found or public.security_is_suspended(v_owner)
    or not public.certificate_copy_original_eligible(p_document,v_owner) then
    raise exception 'certificate_copy_unavailable' using errcode='42501';
  end if;
  if exists(select 1 from public.certificate_publication_versions v where v.document_id=p_document
    and v.withdrawn_at is null and v.status in ('approved','pending')) then return; end if;
  update public.certificate_publication_versions set withdrawn_at=clock_timestamp()
    where document_id=p_document and withdrawn_at is null;
  v_id := gen_random_uuid();
  insert into public.certificate_publication_versions(id,document_id,worker_id,status,consented_at,use_original)
  values(v_id,p_document,v_owner,'pending',clock_timestamp(),true);
  perform public.notify_administrators('admin_publication_pending',v_id,v_id,v_owner);
end;
$$;

create function public.certificate_preview_eligible(p_document uuid,p_worker uuid,p_original boolean)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.worker_certificates c join storage.objects o
    on o.bucket_id='worker-certificates' and o.name=c.storage_path
    where c.id=p_document and c.worker_id=p_worker
      and (c.review_status='verified' or (p_original and c.review_status in ('pending','unverified'))));
$$;

create function public.admin_document_publication(p_document uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.require_admin();
begin
  return (select v.id from public.certificate_publication_versions v
    where v.document_id=p_document and v.worker_id<>v_actor and v.use_original
      and v.status='pending' and v.withdrawn_at is null);
end;
$$;

create function public.admin_certificate_publications_with_source(p_offset integer)
returns table(id uuid,document_id uuid,document_kind public.professional_document_kind,title text,worker text,consented_at timestamptz,use_original boolean)
language sql stable security definer set search_path='' as $$
  select p.id,p.document_id,p.document_kind,p.title,p.worker,p.consented_at,v.use_original
  from public.admin_certificate_publications(p_offset) p
  join public.certificate_publication_versions v on v.id=p.id
  order by p.consented_at,p.id;
$$;
create or replace function public.resolve_certificate_copy(p_version uuid,p_worker uuid,p_viewer uuid,p_scope text)
returns text language sql stable security definer set search_path='' as $$
  select case when v.use_original then c.storage_path else public.certificate_copy_path(v.worker_id,v.id) end
  from public.certificate_publication_versions v
  left join public.worker_certificates c on c.id=v.document_id and c.worker_id=v.worker_id
  where v.id=p_version and v.withdrawn_at is null and v.consented_at is not null and (
    p_scope='public' and v.worker_id=p_worker and public.certificate_copy_publicly_visible(v.id,p_viewer)
    or p_scope='owner' and v.worker_id=p_viewer and v.status<>'draft'
      and exists(select 1 from public.worker_certificates c where c.id=v.document_id and c.worker_id=v.worker_id));
$$;
create or replace function public.admin_authorize_certificate_preview(p_version uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.require_admin();
begin
  return exists(select 1 from public.certificate_publication_versions v where v.id=p_version and v.worker_id<>v_actor
    and v.status='pending' and v.consented_at is not null and v.withdrawn_at is null
    and public.certificate_preview_eligible(v.document_id,v.worker_id,v.use_original));
end;
$$;
create or replace function public.service_certificate_preview(p_version uuid,p_reviewer uuid,p_record boolean)
returns text language plpgsql security definer set search_path='' as $$
declare v_copy public.certificate_publication_versions%rowtype;
begin
  select * into v_copy from public.certificate_publication_versions v where v.id=p_version and v.worker_id<>p_reviewer
    and v.status='pending' and v.consented_at is not null and v.withdrawn_at is null
    and public.certificate_preview_eligible(v.document_id,v.worker_id,v.use_original) for update;
  if not found or not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then return null; end if;
  if p_record then
    insert into public.certificate_copy_previews(version_id,reviewer_id) values(p_version,p_reviewer)
      on conflict (version_id,reviewer_id) do update set opened_at=clock_timestamp();
    insert into public.security_audit(actor_id,action,resource_id) values(p_reviewer,'certificate_copy_opened',p_version);
  end if;
  if v_copy.use_original then
    return (select c.storage_path from public.worker_certificates c where c.id=v_copy.document_id and c.worker_id=v_copy.worker_id);
  end if;
  return public.certificate_copy_path(v_copy.worker_id,v_copy.id);
end;
$$;
-- El flujo existente sigue tomando la decisión profesional y emitiendo su notificación.
-- La publicación forma parte de la misma transacción.
alter function public.admin_apply_decision(uuid,text,uuid,text,text,text[],text,text,uuid,jsonb,timestamptz)
  rename to admin_apply_decision_core;
revoke all on function public.admin_apply_decision_core(uuid,text,uuid,text,text,text[],text,text,uuid,jsonb,timestamptz)
  from public,anon,authenticated,service_role;

create function public.admin_apply_decision(p_event uuid,p_action text,p_resource uuid,p_message text,p_note text,p_reasons text[],p_other text,
  p_expected text default null,p_case uuid default null,p_checks jsonb default '{}',p_until timestamptz default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid := public.require_admin(); v_version uuid;
  v_kind public.professional_document_kind; v_existing_kind public.professional_document_kind;
begin
  if p_action in ('document_approve','document_corrections','document_reject') then
    perform pg_advisory_xact_lock(hashtextextended(p_event::text,737));
    if not exists(select 1 from public.admin_decision_events where id=p_event) then
      select c.document_kind into v_existing_kind from public.worker_certificates c where c.id=p_resource for update;
      select v.id into v_version from public.certificate_publication_versions v
        where v.document_id=p_resource and v.use_original and v.status='pending' and v.withdrawn_at is null for update;
      if v_version is not null and p_action='document_approve' then
        v_kind := coalesce(v_existing_kind,(p_checks->>'document_kind')::public.professional_document_kind);
        if v_kind is null or not coalesce(p_checks @> '{"publication_privacy":true}',false) or not exists(
          select 1 from public.certificate_copy_previews p where p.version_id=v_version and p.reviewer_id=v_actor
            and p.opened_at>clock_timestamp()-interval '1 hour') then
          raise exception 'certificate_copy_preview_required' using errcode='22023';
        end if;
      end if;
    end if;
  end if;

  perform public.admin_apply_decision_core(p_event,p_action,p_resource,p_message,p_note,p_reasons,p_other,p_expected,p_case,p_checks,p_until);

  if v_version is not null then
    update public.certificate_publication_versions
    set status=case when p_action='document_approve' then 'approved' else 'rejected' end,
        document_kind=v_kind, reviewer_id=v_actor, reviewed_at=clock_timestamp()
    where id=v_version;
    perform public.security_record(case when p_action='document_approve' then 'publication_approve' else 'publication_reject' end,
      v_version,p_note,jsonb_build_object('privacy_checked',p_action='document_approve'));
  end if;
end;
$$;

revoke all on function public.record_initial_certificate_consent(),
  public.request_original_certificate_publication(uuid),public.certificate_preview_eligible(uuid,uuid,boolean),
  public.admin_document_publication(uuid),public.admin_certificate_publications_with_source(integer),
  public.admin_apply_decision(uuid,text,uuid,text,text,text[],text,text,uuid,jsonb,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.request_original_certificate_publication(uuid),public.admin_document_publication(uuid),
  public.admin_certificate_publications_with_source(integer),
  public.admin_apply_decision(uuid,text,uuid,text,text,text[],text,text,uuid,jsonb,timestamptz) to authenticated;
commit;
