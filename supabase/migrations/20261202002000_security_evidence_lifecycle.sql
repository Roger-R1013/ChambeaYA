begin;

create function public.save_private_identity_attachment(p_kind public.identity_document_kind,p_path text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public.security_professional_draft(); v_saved public.identity_documents%rowtype;
begin
  if p_kind is null or split_part(p_path,'/',1) is distinct from auth.uid()::text or not exists(
    select 1 from storage.objects o where o.bucket_id='identity-documents' and o.name=p_path) then
    raise exception 'security_file_unavailable' using errcode='22023';
  end if;
  if p_kind='selfie' and not exists(select 1 from public.professional_submissions s where s.id=v_id and s.face_notice_at is not null) then
    raise exception 'privacy_notice_required' using errcode='22023';
  end if;
  insert into public.identity_documents(worker_id,kind,storage_path) values(auth.uid(),p_kind,p_path)
  on conflict (worker_id,kind) do update set storage_path=excluded.storage_path,created_at=clock_timestamp()
  returning * into v_saved;
  if p_kind='selfie' then
    update public.professional_submissions set face_path=p_path,face_captured_at=clock_timestamp() where id=v_id;
    perform public.security_record('face_capture_received',v_id);
  end if;
  return jsonb_build_object('kind',v_saved.kind,'storage_path',v_saved.storage_path,'created_at',v_saved.created_at);
end;
$$;
revoke execute on function public.register_professional_face(text) from authenticated;

create function public.security_identity_path_linked(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.identity_documents d where d.worker_id=auth.uid() and d.storage_path=p_name);
$$;
revoke execute on function public.security_identity_path_linked(text) from public,anon,authenticated,service_role;
grant execute on function public.security_identity_path_linked(text) to authenticated;
create policy "security protects attached identity objects" on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'identity-documents' or not public.security_identity_path_linked(name));

create or replace function public.identity_documents_editable()
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  perform 1 from public.worker_profiles w where w.id=auth.uid() and w.verification_status in ('unverified','rejected','corrections') for share;
  return found and not public.security_is_suspended(auth.uid());
end;
$$;

create table public.worker_avatar_reviews (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.worker_profiles(id) on delete cascade,
  proposed_url text not null check(char_length(proposed_url)<=2048),
  storage_path text not null unique,
  requested_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  approved boolean,
  reviewer uuid references public.profiles(id) on delete set null,
  reason text
);
create unique index worker_avatar_reviews_pending_idx on public.worker_avatar_reviews(worker_id) where resolved_at is null;
alter table public.worker_avatar_reviews enable row level security;
revoke all on public.worker_avatar_reviews from public,anon,authenticated,service_role;

create function public.security_profile_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_state public.verification_status;
begin
  if new.account_type is distinct from 'worker' or auth.uid() is distinct from new.id then return new; end if;
  if (new.first_name,new.last_name,new.phone,new.avatar_url) is not distinct from (old.first_name,old.last_name,old.phone,old.avatar_url) then return new; end if;
  -- Evita tomar aquí el bloqueo del trabajador. El envío ya bloquea primero al trabajador y después al perfil.
  select w.verification_status into v_state from public.worker_profiles w where w.id=new.id;
  if v_state in ('pending','in_review') or v_state='verified' and (new.first_name,new.last_name,new.avatar_url) is distinct from (old.first_name,old.last_name,old.avatar_url) then
    raise exception 'verified_profile_change_requires_review' using errcode='42501';
  end if;
  if v_state='verified' and new.phone is distinct from old.phone then
    insert into public.security_alerts(worker_id,kind,rule,level) values(new.id,'sensitive_change','verified_contact_changed','informative');
    perform public.security_record('verified_contact_changed',new.id);
  end if;
  return new;
end;
$$;
create trigger profiles_security_guard before update of first_name,last_name,phone,avatar_url on public.profiles
for each row execute function public.security_profile_guard();

create function public.security_proposal_fields_locked()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_worker uuid; v_state public.verification_status;
begin
  if tg_table_name='worker_profiles' then
    if auth.uid()=new.id and old.verification_status in ('pending','in_review') then
      raise exception 'verification_not_editable' using errcode='42501';
    end if;
    return new;
  end if;
  v_worker := case when tg_op='DELETE' then old.worker_id else new.worker_id end;
  if auth.uid()=v_worker then
    select w.verification_status into v_state from public.worker_profiles w where w.id=v_worker for update;
    if v_state in ('pending','in_review') then raise exception 'verification_not_editable' using errcode='42501'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke execute on function public.security_proposal_fields_locked() from public,anon,authenticated,service_role;
create trigger worker_profiles_lock_submission_fields before update of profession,description,experience_years,pricing_mode,base_rate_bob
on public.worker_profiles for each row execute function public.security_proposal_fields_locked();
create trigger worker_categories_lock_submission_fields before insert or update or delete on public.worker_categories
for each row execute function public.security_proposal_fields_locked();

create function public.stage_worker_public_avatar(p_path text,p_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_worker uuid := auth.uid(); v_state public.verification_status; v_existing text; v_id uuid;
begin
  if v_worker is null then raise exception 'not_authenticated' using errcode='42501'; end if;
  select w.verification_status into v_state from public.worker_profiles w where w.id=v_worker for update;
  if v_state is distinct from 'verified' then return false; end if;
  if public.security_is_suspended(v_worker) then raise exception 'interaction_restricted' using errcode='42501'; end if;
  select p.avatar_url into v_existing from public.profiles p where p.id=v_worker;
  if p_path is null or p_url is null or split_part(p_path,'/',1)<>v_worker::text
    or right(p_url,length('/storage/v1/object/public/avatars/'||p_path))<>'/storage/v1/object/public/avatars/'||p_path
    or p_url !~ '^https?://[a-zA-Z0-9.:-]+/storage/v1/object/public/avatars/'
    or (v_existing is not null and substring(p_url from '^https?://[^/]+') is distinct from substring(v_existing from '^https?://[^/]+'))
    or not exists(select 1 from storage.objects o where o.bucket_id='avatars' and o.name=p_path) then
    raise exception 'security_file_unavailable' using errcode='22023';
  end if;
  insert into public.worker_avatar_reviews(worker_id,proposed_url,storage_path) values(v_worker,p_url,p_path) returning id into v_id;
  insert into public.security_alerts(worker_id,kind,rule,level,details)
    values(v_worker,'sensitive_change','public_photo_review','check',jsonb_build_object('photo_review',v_id));
  perform public.security_record('public_photo_submitted',v_worker,null,jsonb_build_object('photo_review',v_id));
  return true;
end;
$$;

create function public.security_avatar_locked(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.worker_profiles w join public.profiles p on p.id=w.id where w.id=auth.uid()
    and w.verification_status in ('pending','in_review','verified')
    and right(p.avatar_url,length('/storage/v1/object/public/avatars/'||p_path))='/storage/v1/object/public/avatars/'||p_path)
    or exists(select 1 from public.worker_avatar_reviews r where r.worker_id=auth.uid() and r.storage_path=p_path and r.resolved_at is null);
$$;
create policy "security preserves current and pending avatar on update" on storage.objects as restrictive for update to authenticated
  using(bucket_id<>'avatars' or not public.security_avatar_locked(name))
  with check(bucket_id<>'avatars' or not public.security_avatar_locked(name));
create policy "security preserves current and pending avatar on delete" on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'avatars' or not public.security_avatar_locked(name));

create function public.admin_pending_worker_avatar(p_worker uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if public.require_admin()=p_worker then raise exception 'review_self_forbidden' using errcode='42501'; end if;
  return (select jsonb_build_object('id',r.id,'url',r.proposed_url) from public.worker_avatar_reviews r where r.worker_id=p_worker and r.resolved_at is null);
end;
$$;

create function public.admin_review_worker_avatar(p_id uuid,p_approve boolean,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_admin(); v_row public.worker_avatar_reviews%rowtype; v_reason text := btrim(p_reason);
begin
  if p_approve is null or v_reason is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  select * into v_row from public.worker_avatar_reviews r where r.id=p_id and r.resolved_at is null for update;
  if not found or v_row.worker_id=v_admin then raise exception 'review_not_pending' using errcode='42501'; end if;
  perform 1 from public.worker_profiles w where w.id=v_row.worker_id and w.verification_status='verified' for update;
  if not found then raise exception 'review_not_pending' using errcode='42501'; end if;
  if p_approve then
    if not exists(select 1 from storage.objects o where o.bucket_id='avatars' and o.name=v_row.storage_path) then
      raise exception 'security_file_unavailable' using errcode='22023';
    end if;
    update public.profiles set avatar_url=v_row.proposed_url where id=v_row.worker_id;
  end if;
  update public.worker_avatar_reviews set resolved_at=clock_timestamp(),approved=p_approve,reviewer=v_admin,reason=v_reason where id=p_id;
  update public.security_alerts set resolved_at=clock_timestamp(),resolved_by=v_admin,resolution=v_reason where worker_id=v_row.worker_id
    and kind='sensitive_change' and details->>'photo_review'=p_id::text and resolved_at is null;
  perform public.security_record(case when p_approve then 'public_photo_approved' else 'public_photo_rejected' end,v_row.worker_id,v_reason,
    jsonb_build_object('photo_review',p_id));
end;
$$;

create function public.admin_security_geofence_history(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc) from (
    select a.action,a.reason,a.created_at,a.details from public.security_audit a where a.resource_id=p_id
    and a.action in ('geofence_created','geofence_updated') order by a.created_at desc limit 100) h),'[]'::jsonb);
end;
$$;

create function public.security_audit_admin_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.security_record(case when tg_op='INSERT' then 'admin_granted' else 'admin_revoked' end,
    case when tg_op='INSERT' then new.user_id else old.user_id end,null,jsonb_build_object('database_actor',session_user));
  if tg_op='INSERT' then return new; end if;
  return old;
end;
$$;
create trigger administrators_security_audit after insert or delete on public.administrators
for each row execute function public.security_audit_admin_membership();

alter table public.security_settings add column evidence_retention_days integer not null default 90 check(evidence_retention_days between 1 and 730);
alter table public.security_reports add column evidence_purge_reserved_at timestamptz;

alter function public.storage_objects_due_for_purge() rename to storage_objects_due_for_legacy_purge;
revoke execute on function public.storage_objects_due_for_legacy_purge() from service_role;
create function public.storage_objects_due_for_purge()
returns table(bucket_id text,object_name text,reason text)
language sql stable security definer set search_path = '' as $$
  select r.bucket_id,r.object_name,r.reason from public.storage_objects_due_for_legacy_purge() r
  union all
  select 'identity-documents',d.storage_path,'review_retention'
  from public.identity_documents d join public.worker_profiles w on w.id=d.worker_id
  where w.verification_status in ('pending','in_review','corrections') and d.created_at<now()-make_interval(days =>
    (select identity_in_review_retention_days from public.security_settings where singleton));
$$;
revoke execute on function public.storage_objects_due_for_purge() from public,anon,authenticated,service_role;
grant execute on function public.storage_objects_due_for_purge() to service_role;

create function public.admin_preserve_report_evidence(p_id uuid,p_preserve boolean,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_admin uuid:=public.require_admin(); v_reason text:=btrim(p_reason);
begin
  if p_preserve is null or v_reason is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  update public.security_reports set preserve_evidence=p_preserve where id=p_id and evidence_path is not null
    and evidence_purge_reserved_at is null
    and v_admin not in (reporter_id,reported_id);
  if not found then raise exception 'report_unavailable' using errcode='42501'; end if;
  perform public.security_record(case when p_preserve then 'report_evidence_hold' else 'report_evidence_hold_released' end,p_id,v_reason);
end;
$$;

create function public.security_evidence_due()
returns table(bucket_id text,object_name text,reason text)
language sql volatile security definer set search_path = '' as $$
  with due as (
    select r.id from public.security_reports r where r.evidence_path is not null and not r.preserve_evidence
      and r.status in ('resolved','dismissed') and r.reviewed_at<now()-make_interval(days =>
        (select evidence_retention_days from public.security_settings where singleton))
    order by r.reviewed_at limit 250 for update skip locked
  ), reserved as (
    update public.security_reports r set evidence_purge_reserved_at=coalesce(r.evidence_purge_reserved_at,clock_timestamp())
    from due where r.id=due.id returning r.evidence_path
  )
  select 'security-evidence',r.evidence_path,'expired_report_evidence' from reserved r
  union all
  (select o.bucket_id,o.name,'orphan_report_evidence' from storage.objects o where o.bucket_id='security-evidence'
    and o.created_at<now()-interval '24 hours' and not exists(select 1 from public.security_reports r where r.evidence_path=o.name)
    order by o.created_at limit 250);
$$;

create function public.finalize_security_evidence_purge(p_paths text[])
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_count bigint;
begin
  update public.security_reports r set evidence_path=null,evidence_purge_reserved_at=null where r.evidence_path=any(p_paths)
    and not exists(select 1 from storage.objects o where o.bucket_id='security-evidence' and o.name=r.evidence_path);
  get diagnostics v_count=row_count;
  update public.professional_submissions s set face_path=null where s.face_path is not null
    and not exists(select 1 from storage.objects o where o.bucket_id='identity-documents' and o.name=s.face_path);
  return v_count;
end;
$$;

create function public.request_sensitive_profile_review(p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_worker uuid := auth.uid(); v_note text := btrim(p_reason);
begin
  if v_note is null or char_length(v_note) not between 10 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  perform 1 from public.worker_profiles w where w.id=v_worker for update;
  if not found then raise exception 'interaction_restricted' using errcode='42501'; end if;
  if exists(select 1 from public.security_alerts a where a.worker_id=v_worker and a.kind='sensitive_review' and a.resolved_at is null) then return; end if;
  insert into public.security_alerts(worker_id,kind,rule,level,details) values(v_worker,'sensitive_review','worker_review_request','check',jsonb_build_object('reason',v_note));
  perform public.security_record('sensitive_review_requested',v_worker);
end;
$$;

create function public.admin_reopen_sensitive_review(p_worker uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_admin(); v_note text := btrim(p_reason);
begin
  if v_admin=p_worker or v_note is null or char_length(v_note) not between 10 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  update public.worker_profiles w set verification_status='corrections',verification_note=v_note,availability_status='offline'
  where w.id=p_worker and w.verification_status='verified' and exists(select 1 from public.security_alerts a
    where a.worker_id=w.id and a.kind='sensitive_review' and a.resolved_at is null);
  if not found then raise exception 'review_not_pending' using errcode='42501'; end if;
  perform public.security_record('sensitive_review_reopened',p_worker,v_note);
end;
$$;

create function public.my_security_reports(p_target uuid,p_request uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc),'[]'::jsonb) from (
    select r.id,r.reason,r.status,r.created_at from public.security_reports r where r.reporter_id=auth.uid()
      and r.reported_id=p_target and r.request_id is not distinct from p_request order by r.created_at desc limit 20
  ) q;
$$;

revoke execute on function public.save_private_identity_attachment(public.identity_document_kind,text),public.security_profile_guard(),
  public.stage_worker_public_avatar(text,text),public.security_avatar_locked(text),public.admin_pending_worker_avatar(uuid),
  public.admin_review_worker_avatar(uuid,boolean,text),public.admin_security_geofence_history(uuid),public.security_audit_admin_membership(),
  public.request_sensitive_profile_review(text),public.admin_reopen_sensitive_review(uuid,text),public.my_security_reports(uuid,uuid),
  public.admin_preserve_report_evidence(uuid,boolean,text),public.security_evidence_due(),public.finalize_security_evidence_purge(text[])
from public,anon,authenticated,service_role;
grant execute on function public.save_private_identity_attachment(public.identity_document_kind,text),public.stage_worker_public_avatar(text,text),
  public.security_avatar_locked(text),public.admin_pending_worker_avatar(uuid),public.admin_review_worker_avatar(uuid,boolean,text),
  public.admin_security_geofence_history(uuid),public.admin_preserve_report_evidence(uuid,boolean,text),
  public.request_sensitive_profile_review(text),public.admin_reopen_sensitive_review(uuid,text),public.my_security_reports(uuid,uuid) to authenticated;
grant execute on function public.security_evidence_due(),public.finalize_security_evidence_purge(text[]) to service_role;

commit;
