begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('professional-certificate-copies','professional-certificate-copies',false,5242880,array['image/jpeg']);

-- Se conserva el identificador original para la auditoría, incluso si el titular lo elimina.
create table public.certificate_publication_versions (
  id uuid primary key,
  document_id uuid not null,
  worker_id uuid not null references public.worker_profiles(id) on delete cascade,
  document_kind public.professional_document_kind,
  status text not null default 'draft' check (status in ('draft','pending','approved','rejected')),
  created_at timestamptz not null default clock_timestamp(),
  consented_at timestamptz,
  reviewed_at timestamptz,
  reviewer_id uuid,
  withdrawn_at timestamptz,
  check ((status='draft')=(consented_at is null)),
  check ((status in ('approved','rejected'))=(reviewed_at is not null and reviewer_id is not null)),
  check ((status='approved')=(document_kind is not null))
);
create unique index certificate_publication_active_idx on public.certificate_publication_versions(document_id)
where withdrawn_at is null and status<>'draft';
create unique index certificate_publication_drafts_idx on public.certificate_publication_versions(document_id)
where withdrawn_at is null and status='draft';
create index certificate_publication_worker_idx on public.certificate_publication_versions(worker_id,document_id);
create index certificate_publication_pending_idx on public.certificate_publication_versions(consented_at,id) where status='pending' and withdrawn_at is null;

create table public.certificate_copy_previews (
  version_id uuid not null references public.certificate_publication_versions(id) on delete cascade,
  reviewer_id uuid not null,
  opened_at timestamptz not null default clock_timestamp(),
  primary key(version_id,reviewer_id)
);
alter table public.certificate_publication_versions enable row level security;
alter table public.certificate_copy_previews enable row level security;
revoke all on public.certificate_publication_versions,public.certificate_copy_previews from public,anon,authenticated,service_role;

create function public.certificate_copy_path(p_worker uuid,p_version uuid)
returns text language sql immutable strict set search_path='' as $$
  select p_worker::text||'/'||p_version::text||'.jpg';
$$;

create function public.certificate_copy_original_eligible(p_document uuid,p_worker uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.worker_certificates c join storage.objects o
    on o.bucket_id='worker-certificates' and o.name=c.storage_path
    where c.id=p_document and c.worker_id=p_worker and c.review_status='verified');
$$;

create function public.certificate_copy_can_upload(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.certificate_publication_versions v where v.worker_id=auth.uid()
    and v.status='draft' and v.withdrawn_at is null and v.created_at>now()-interval '1 day'
    and p_name=public.certificate_copy_path(v.worker_id,v.id)
    and public.certificate_copy_original_eligible(v.document_id,v.worker_id));
$$;
create policy "professional certificate copy draft upload" on storage.objects for insert to authenticated
  with check (bucket_id='professional-certificate-copies' and public.certificate_copy_can_upload(name));

create function public.begin_certificate_copy(p_document uuid,p_version uuid,p_expected uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_owner uuid := auth.uid(); v_active uuid; v_draft uuid;
begin
  perform 1 from public.worker_certificates c where c.id=p_document and c.worker_id=v_owner for update;
  if not found or not public.certificate_copy_original_eligible(p_document,v_owner) then
    raise exception 'certificate_copy_unavailable' using errcode='42501';
  end if;
  select v.id into v_active from public.certificate_publication_versions v where v.document_id=p_document
    and v.withdrawn_at is null and v.status<>'draft';
  if v_active=p_version then return v_active; end if;
  if v_active is distinct from p_expected then raise exception 'review_not_pending' using errcode='P0002'; end if;
  select v.id into v_draft from public.certificate_publication_versions v where v.document_id=p_document
    and v.withdrawn_at is null and v.status='draft' for update;
  if v_draft=p_version then return v_draft; end if;
  update public.certificate_publication_versions set withdrawn_at=clock_timestamp() where id=v_draft;
  insert into public.certificate_publication_versions(id,document_id,worker_id) values(p_version,p_document,v_owner);
  return p_version;
end;
$$;

create function public.submit_certificate_copy(p_version uuid,p_expected uuid,p_consent boolean)
returns void language plpgsql security definer set search_path='' as $$
declare v_owner uuid := auth.uid(); v_copy public.certificate_publication_versions%rowtype; v_active uuid;
begin
  if p_consent is distinct from true then raise exception 'certificate_copy_consent_required' using errcode='22023'; end if;
  select * into v_copy from public.certificate_publication_versions where id=p_version and worker_id=v_owner;
  perform 1 from public.worker_certificates c where c.id=v_copy.document_id and c.worker_id=v_owner for update;
  if not found or not public.certificate_copy_original_eligible(v_copy.document_id,v_owner) then
    raise exception 'certificate_copy_unavailable' using errcode='42501';
  end if;
  select * into v_copy from public.certificate_publication_versions where id=p_version and worker_id=v_owner for update;
  if v_copy.withdrawn_at is not null then raise exception 'review_not_pending' using errcode='P0002'; end if;
  if v_copy.status<>'draft' then return; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id='professional-certificate-copies'
    and o.name=public.certificate_copy_path(v_owner,p_version) and o.metadata->>'mimetype'='image/jpeg'
    and (o.metadata->>'size')::bigint between 1 and 5242880) then
    raise exception 'certificate_copy_unavailable' using errcode='22023';
  end if;
  select v.id into v_active from public.certificate_publication_versions v where v.document_id=v_copy.document_id
    and v.withdrawn_at is null and v.status<>'draft' for update;
  if v_active is distinct from p_expected then raise exception 'review_not_pending' using errcode='P0002'; end if;
  update public.certificate_publication_versions set withdrawn_at=clock_timestamp() where id=v_active;
  update public.certificate_publication_versions set status='pending',consented_at=clock_timestamp() where id=p_version;
end;
$$;

create function public.withdraw_certificate_copy(p_version uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.certificate_publication_versions set withdrawn_at=clock_timestamp()
    where id=p_version and worker_id=auth.uid() and withdrawn_at is null and status<>'draft';
  if not found and not exists(select 1 from public.certificate_publication_versions v where v.id=p_version
    and v.worker_id=auth.uid() and v.withdrawn_at is not null and v.status<>'draft') then
    raise exception 'certificate_copy_unavailable' using errcode='42501';
  end if;
end;
$$;

create function public.certificate_copy_publicly_visible(p_version uuid,p_viewer uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.certificate_publication_versions v join public.worker_directory_profiles w on w.id=v.worker_id
    where v.id=p_version and v.status='approved' and v.consented_at is not null and v.withdrawn_at is null
      and v.document_kind in ('technical_certificate','training_certificate','employment_statement','employer_recommendation','company_employment_certificate')
      and public.certificate_copy_original_eligible(v.document_id,v.worker_id)
      and not public.security_is_suspended(v.worker_id)
      and (p_viewer is null or not exists(select 1 from public.user_blocks b where
        (b.blocker=p_viewer and b.blocked=v.worker_id) or (b.blocker=v.worker_id and b.blocked=p_viewer))));
$$;

create function public.public_professional_certificates(p_worker uuid)
returns table(id uuid,document_kind public.professional_document_kind) language sql stable security definer set search_path='' as $$
  select v.id,v.document_kind from public.certificate_publication_versions v
  where v.worker_id=p_worker and public.certificate_copy_publicly_visible(v.id,auth.uid())
  order by v.consented_at desc,v.id limit 10;
$$;

create function public.my_certificate_publications()
returns table(id uuid,document_id uuid,status text,message text,visible boolean) language sql stable security definer set search_path='' as $$
  select distinct on (v.document_id) v.id,v.document_id,case when v.withdrawn_at is not null then 'withdrawn' else v.status end,m.user_message,
    public.certificate_copy_publicly_visible(v.id,auth.uid())
  from public.certificate_publication_versions v join public.worker_certificates c on c.id=v.document_id and c.worker_id=v.worker_id
  left join lateral (select e.user_message from public.admin_decision_events e where e.resource_id=v.id and e.recipient_id=v.worker_id
    and e.action in ('publication_approve','publication_reject') order by e.created_at desc,e.id limit 1) m on true
  where v.worker_id=auth.uid() and v.status<>'draft'
  order by v.document_id,(v.withdrawn_at is null) desc,v.consented_at desc,v.id;
$$;

create function public.admin_certificate_publications(p_offset integer)
returns table(id uuid,document_id uuid,document_kind public.professional_document_kind,title text,worker text,consented_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.require_admin();
begin
  return query select v.id,c.id,c.document_kind,c.title,p.full_name,v.consented_at
  from public.certificate_publication_versions v join public.worker_certificates c on c.id=v.document_id and c.worker_id=v.worker_id
  join public.profiles p on p.id=v.worker_id
  where v.status='pending' and v.withdrawn_at is null and v.worker_id<>v_actor
    and public.certificate_copy_original_eligible(v.document_id,v.worker_id)
  order by v.consented_at,v.id limit 26 offset greatest(coalesce(p_offset,0),0);
end;
$$;

create function public.admin_certificate_publication_history(p_offset integer)
returns table(id uuid,title text,worker text,status text,consented_at timestamptz,withdrawn_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.require_admin();
begin
  return query select v.id,coalesce(c.title,'Documento retirado'),p.full_name,v.status,v.consented_at,v.withdrawn_at
  from public.certificate_publication_versions v
  left join public.worker_certificates c on c.id=v.document_id and c.worker_id=v.worker_id
  join public.profiles p on p.id=v.worker_id
  where v.worker_id<>v_actor and v.status<>'draft' and (v.status<>'pending' or v.withdrawn_at is not null)
  order by coalesce(v.withdrawn_at,v.reviewed_at,v.consented_at) desc,v.id limit 26 offset greatest(coalesce(p_offset,0),0);
end;
$$;

-- El visitante solo puede pedir un identificador opaco. La ruta se entrega exclusivamente al servidor.
create function public.resolve_certificate_copy(p_version uuid,p_worker uuid,p_viewer uuid,p_scope text)
returns text language sql stable security definer set search_path='' as $$
  select public.certificate_copy_path(v.worker_id,v.id) from public.certificate_publication_versions v
  where v.id=p_version and v.withdrawn_at is null and v.consented_at is not null and (
    p_scope='public' and v.worker_id=p_worker and public.certificate_copy_publicly_visible(v.id,p_viewer)
    or p_scope='owner' and v.worker_id=p_viewer and v.status<>'draft'
      and exists(select 1 from public.worker_certificates c where c.id=v.document_id and c.worker_id=v.worker_id));
$$;

-- Se requiere el JWT administrativo con AAL2 incluso cuando la consulta procede de la función Edge.
create function public.admin_authorize_certificate_preview(p_version uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.require_admin();
begin
  return exists(select 1 from public.certificate_publication_versions v where v.id=p_version and v.worker_id<>v_actor
    and v.status='pending' and v.consented_at is not null and v.withdrawn_at is null
    and public.certificate_copy_original_eligible(v.document_id,v.worker_id));
end;
$$;

create function public.service_certificate_preview(p_version uuid,p_reviewer uuid,p_record boolean)
returns text language plpgsql security definer set search_path='' as $$
declare v_copy public.certificate_publication_versions%rowtype;
begin
  select * into v_copy from public.certificate_publication_versions v where v.id=p_version and v.worker_id<>p_reviewer
    and v.status='pending' and v.consented_at is not null and v.withdrawn_at is null
    and public.certificate_copy_original_eligible(v.document_id,v.worker_id) for update;
  if not found or not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then return null; end if;
  if p_record then
    insert into public.certificate_copy_previews(version_id,reviewer_id) values(p_version,p_reviewer)
      on conflict (version_id,reviewer_id) do update set opened_at=clock_timestamp();
    insert into public.security_audit(actor_id,action,resource_id) values(p_reviewer,'certificate_copy_opened',p_version);
  end if;
  return public.certificate_copy_path(v_copy.worker_id,v_copy.id);
end;
$$;

create function public.admin_review_certificate_copy(p_version uuid,p_event uuid,p_action text,p_message text,p_note text,p_reasons text[],p_other text,
  p_checks boolean,p_kind public.professional_document_kind)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid := public.require_admin(); v_copy public.certificate_publication_versions%rowtype; v_outcome text;
declare v_original_kind public.professional_document_kind;
declare v_note text := nullif(btrim(p_note,E' \t\r\n'),''); v_message text := nullif(btrim(p_message,E' \t\r\n'),'');
declare v_other text := nullif(btrim(p_other,E' \t\r\n'),''); v_prior public.admin_decision_events%rowtype;
begin
  if p_event is null or p_action is null or p_action not in ('publication_approve','publication_reject') then
    raise exception 'invalid_security_action' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event::text,737));
  select * into v_prior from public.admin_decision_events where id=p_event;
  if found then
    if v_prior.actor_id=v_actor and v_prior.resource_id=p_version and v_prior.action=p_action then return; end if;
    raise exception 'review_not_pending' using errcode='P0002';
  end if;
  perform public.admin_validate_decision_message(p_action,v_message,v_note,p_reasons,v_other);
  select * into v_copy from public.certificate_publication_versions where id=p_version;
  select c.document_kind into v_original_kind from public.worker_certificates c
    where c.id=v_copy.document_id and c.worker_id=v_copy.worker_id for update;
  if not found then raise exception 'review_not_pending' using errcode='P0002'; end if;
  select * into v_copy from public.certificate_publication_versions where id=p_version for update;
  if not found or v_copy.worker_id=v_actor or v_copy.status<>'pending' or v_copy.withdrawn_at is not null or v_copy.consented_at is null
    or not public.certificate_copy_original_eligible(v_copy.document_id,v_copy.worker_id) then
    raise exception 'review_not_pending' using errcode='P0002';
  end if;
  if p_action='publication_approve' and (p_checks is distinct from true or p_kind is null
    or (v_original_kind is not null and v_original_kind<>p_kind) or not exists(
    select 1 from public.certificate_copy_previews p where p.version_id=p_version and p.reviewer_id=v_actor
      and p.opened_at>clock_timestamp()-interval '1 hour')) then
    raise exception 'certificate_copy_preview_required' using errcode='22023';
  end if;
  v_outcome := case when p_action='publication_approve' then 'approved' else 'rejected' end;
  update public.certificate_publication_versions set status=v_outcome,reviewed_at=clock_timestamp(),reviewer_id=v_actor,
    document_kind=case when v_outcome='approved' then p_kind end where id=p_version;
  perform public.security_record(p_action,p_version,v_note,jsonb_build_object('privacy_checked',p_action='publication_approve'));
  insert into public.admin_decision_events(id,action,resource_id,recipient_id,actor_id,user_message,internal_reason,reason_codes,other_reason,outcome)
  values(p_event,p_action,p_version,v_copy.worker_id,v_actor,v_message,v_note,p_reasons,v_other,v_outcome);
end;
$$;

revoke execute on function public.certificate_copy_path(uuid,uuid),public.certificate_copy_original_eligible(uuid,uuid),
  public.certificate_copy_can_upload(text),public.begin_certificate_copy(uuid,uuid,uuid),public.submit_certificate_copy(uuid,uuid,boolean),
  public.withdraw_certificate_copy(uuid),public.certificate_copy_publicly_visible(uuid,uuid),public.public_professional_certificates(uuid),
  public.my_certificate_publications(),public.admin_certificate_publications(integer),public.admin_certificate_publication_history(integer),
  public.resolve_certificate_copy(uuid,uuid,uuid,text),
  public.admin_authorize_certificate_preview(uuid),public.service_certificate_preview(uuid,uuid,boolean),
  public.admin_review_certificate_copy(uuid,uuid,text,text,text,text[],text,boolean,public.professional_document_kind)
from public,anon,authenticated,service_role;
grant execute on function public.certificate_copy_can_upload(text),public.begin_certificate_copy(uuid,uuid,uuid),public.submit_certificate_copy(uuid,uuid,boolean),
  public.withdraw_certificate_copy(uuid),public.my_certificate_publications(),public.admin_certificate_publications(integer),public.admin_certificate_publication_history(integer),
  public.admin_authorize_certificate_preview(uuid),public.admin_review_certificate_copy(uuid,uuid,text,text,text,text[],text,boolean,public.professional_document_kind) to authenticated;
grant execute on function public.public_professional_certificates(uuid) to anon,authenticated;
grant execute on function public.resolve_certificate_copy(uuid,uuid,uuid,text),public.service_certificate_preview(uuid,uuid,boolean) to service_role;

commit;
