begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('worker-photo-review','worker-photo-review',false,5242880,array['image/jpeg','image/png','image/webp']);

alter table public.worker_avatar_reviews alter column proposed_url drop not null,
  add column private_source boolean not null default false,
  add column affirmed_at timestamptz,
  add column publication_started_at timestamptz,
  add column publication_reviewer uuid references public.profiles(id) on delete set null,
  add column publication_reason text,
  add constraint avatar_review_source check (private_source or proposed_url is not null);
alter table public.professional_submissions add column photo_review_id uuid references public.worker_avatar_reviews(id) on delete set null;

create function public.worker_photo_private_upload(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select split_part(p_name,'/',1)=auth.uid()::text
    and p_name ~ '^[0-9a-f-]{36}/avatar-[0-9a-f-]{36}[.](webp|jpg|png)$'
    and exists(select 1 from public.worker_profiles w where w.id=auth.uid()
      and w.verification_status in ('unverified','rejected','corrections','verified'))
    and not public.security_is_suspended(auth.uid());
$$;

create function public.worker_photo_private_removable(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select split_part(p_name,'/',1)=auth.uid()::text and not exists (
    select 1 from public.worker_avatar_reviews a where a.storage_path=p_name and a.private_source and a.resolved_at is null);
$$;

create policy "worker photo drafts: owner can upload" on storage.objects for insert to authenticated
  with check(bucket_id='worker-photo-review' and public.worker_photo_private_upload(name));
create policy "worker photo drafts: owner can preview" on storage.objects for select to authenticated
  using(bucket_id='worker-photo-review' and split_part(name,'/',1)=auth.uid()::text);
create policy "worker photo drafts: owner can discard unlinked objects" on storage.objects for delete to authenticated
  using(bucket_id='worker-photo-review' and public.worker_photo_private_removable(name));

-- El bucket público sigue sirviendo los avatares existentes y permite al servidor publicar la foto revisada del trabajador.
create policy "public avatars: worker intake is private" on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'avatars' or (name !~ '/reviewed-' and exists (
    select 1 from public.profiles p where p.id=auth.uid() and p.account_type='client')));
create policy "public avatars: reviewed paths are managed by server on update" on storage.objects as restrictive for update to authenticated
  using(bucket_id<>'avatars' or name !~ '/reviewed-') with check(bucket_id<>'avatars' or name !~ '/reviewed-');
create policy "public avatars: reviewed paths are managed by server on delete" on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'avatars' or name !~ '/reviewed-');

create function public.guard_reviewed_worker_avatar_pointer()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user='authenticated' and new.account_type='worker' and new.avatar_url is not null
     and new.avatar_url is distinct from old.avatar_url then
    raise exception 'worker_photo_requires_private_review' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger profiles_worker_avatar_review_guard before update of avatar_url on public.profiles
for each row execute function public.guard_reviewed_worker_avatar_pointer();

create function public.stage_private_worker_photo(p_path text,p_face_photo boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_worker uuid := auth.uid(); v_prior public.worker_avatar_reviews%rowtype; v_id uuid;
begin
  perform 1 from public.worker_profiles w where w.id=v_worker for update;
  if not found or p_face_photo is distinct from true or not coalesce(public.worker_photo_private_upload(p_path),false)
    or not exists(select 1 from storage.objects o where o.bucket_id='worker-photo-review' and o.name=p_path
      and o.created_at>now()-interval '1 hour') then
    raise exception 'worker_photo_unavailable' using errcode='42501';
  end if;
  select a.* into v_prior from public.worker_avatar_reviews a where a.worker_id=v_worker and a.resolved_at is null for update;
  if v_prior.publication_started_at is not null then
    raise exception 'worker_photo_publication_in_progress' using errcode='55000';
  end if;
  if v_prior.storage_path=p_path and v_prior.private_source then return jsonb_build_object('id',v_prior.id); end if;
  if v_prior.id is not null then
    update public.worker_avatar_reviews set approved=false,resolved_at=clock_timestamp(),reason='Sustituida por el trabajador' where id=v_prior.id;
    update public.security_alerts set resolved_at=clock_timestamp(),resolution='Foto sustituida por el trabajador'
    where worker_id=v_worker and details->>'photo_review'=v_prior.id::text and resolved_at is null;
  end if;
  insert into public.worker_avatar_reviews(worker_id,storage_path,private_source,affirmed_at)
    values(v_worker,p_path,true,clock_timestamp()) returning id into v_id;
  if exists(select 1 from public.worker_profiles w where w.id=v_worker and w.verification_status='verified') then
    insert into public.security_alerts(worker_id,kind,rule,level,details)
      values(v_worker,'sensitive_change','public_photo_review','check',jsonb_build_object('photo_review',v_id));
  end if;
  perform public.security_record('public_photo_submitted',v_worker,null,jsonb_build_object('photo_review',v_id));
  return jsonb_build_object('id',v_id,'previous_path',case when v_prior.private_source then v_prior.storage_path end);
end;
$$;
revoke execute on function public.stage_worker_public_avatar(text,text) from authenticated;

create function public.my_pending_worker_photo()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('pending',a.resolved_at is null and exists(select 1 from storage.objects o
    where o.bucket_id='worker-photo-review' and o.name=a.storage_path),
    'correction',case when a.approved=false and a.reviewer is not null then a.reason end)
    from public.worker_avatar_reviews a where a.worker_id=auth.uid() and a.private_source
    order by a.requested_at desc,a.id limit 1;
$$;

create or replace function public.security_professional_profile_complete(p_worker uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.worker_profiles w join public.profiles p on p.id=w.id where w.id=p_worker
    and nullif(btrim(p.last_name),'') is not null and p.phone is not null
    and (exists(select 1 from storage.objects o where o.bucket_id='avatars' and split_part(o.name,'/',1)=p_worker::text
      and right(p.avatar_url,length('/storage/v1/object/public/avatars/'||o.name))='/storage/v1/object/public/avatars/'||o.name)
      or exists(select 1 from public.worker_avatar_reviews a join storage.objects o
        on o.bucket_id='worker-photo-review' and o.name=a.storage_path
        where a.worker_id=p_worker and a.private_source and a.affirmed_at is not null and a.resolved_at is null))
    and w.profession is not null and w.description is not null and w.experience_years is not null and w.pricing_mode is not null
    and (w.pricing_mode='quote' or w.base_rate_bob is not null)
    and exists(select 1 from public.worker_categories wc join public.categories c on c.id=wc.category_id and c.is_active where wc.worker_id=w.id));
$$;

create function public.bind_professional_submission_photo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.submitted_at is null and new.submitted_at is not null then
    select a.id into new.photo_review_id from public.worker_avatar_reviews a
      where a.worker_id=new.worker_id and a.private_source and a.resolved_at is null;
  end if;
  return new;
end;
$$;
create trigger professional_submissions_bind_photo before update of submitted_at on public.professional_submissions
for each row execute function public.bind_professional_submission_photo();

create function public.worker_review_photo_in_scope(p_worker uuid,p_photo uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.worker_profiles w where w.id=p_worker and
    (w.verification_status='verified' or w.verification_status in ('pending','in_review') and exists(
      select 1 from public.professional_submissions s where s.id=w.verification_request_id and s.photo_review_id=p_photo)));
$$;

create or replace function public.admin_pending_worker_avatar(p_worker uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if public.require_admin()=p_worker then raise exception 'review_self_forbidden' using errcode='42501'; end if;
  return (select jsonb_build_object('id',r.id,'url',r.proposed_url,'private_source',r.private_source,
    'publishing',r.publication_started_at is not null) from public.worker_avatar_reviews r
    where r.worker_id=p_worker and r.resolved_at is null and public.worker_review_photo_in_scope(r.worker_id,r.id));
end;
$$;

alter function public.admin_security_case(uuid) rename to admin_security_case_core;
revoke execute on function public.admin_security_case_core(uuid) from public,anon,authenticated,service_role;
create function public.admin_security_case(p_worker uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_case jsonb := public.admin_security_case_core(p_worker);
begin
  if v_case is null then return null; end if;
  return v_case || jsonb_build_object('photo',(select p.avatar_url from public.profiles p where p.id=p_worker));
end;
$$;
revoke execute on function public.admin_security_case(uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_security_case(uuid) to authenticated;

create function public.security_worker_photo_file(p_reviewer uuid,p_photo_id uuid)
returns table(bucket_id text,object_name text) language plpgsql security definer set search_path = '' as $$
declare v_rows integer;
begin
  if not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then raise exception 'admin_required' using errcode='42501'; end if;
  return query select o.bucket_id,o.name from public.worker_avatar_reviews a
    join storage.objects o on o.bucket_id='worker-photo-review' and o.name=a.storage_path
    where a.id=p_photo_id and a.worker_id<>p_reviewer and a.private_source and a.resolved_at is null
      and public.worker_review_photo_in_scope(a.worker_id,a.id);
  get diagnostics v_rows=row_count;
  if v_rows>0 then insert into public.security_audit(actor_id,action,resource_id,details)
    values(p_reviewer,'review_file_accessed',p_photo_id,'{"kind":"photo_candidate"}'); end if;
end;
$$;

create function public.worker_review_photo_destination(p_review public.worker_avatar_reviews)
returns text language sql immutable set search_path = '' as $$
  select p_review.worker_id::text||'/reviewed-'||p_review.id::text||'.'||split_part(p_review.storage_path,'.',2);
$$;

-- El controlador Edge solo llama a esta función después de validar la sesión con Auth y superar la comprobación de la RPC de AAL2.
create function public.prepare_worker_photo_publication(p_reviewer uuid,p_photo_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_review public.worker_avatar_reviews%rowtype; v_worker uuid; v_reason text := btrim(p_reason);
begin
  if not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then raise exception 'admin_required' using errcode='42501'; end if;
  if v_reason is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  select a.worker_id into v_worker from public.worker_avatar_reviews a where a.id=p_photo_id and a.private_source;
  perform 1 from public.worker_profiles w where w.id=v_worker for update;
  select a.* into v_review from public.worker_avatar_reviews a where a.id=p_photo_id and a.private_source for update;
  if not found or v_worker=p_reviewer then raise exception 'worker_photo_unavailable' using errcode='42501'; end if;
  if v_review.approved then return '{"published":true}'::jsonb; end if;
  if v_review.resolved_at is not null or v_review.affirmed_at is null or public.security_is_suspended(v_worker)
    or not public.worker_review_photo_in_scope(v_worker,p_photo_id) or not exists(
      select 1 from storage.objects o where o.bucket_id='worker-photo-review' and o.name=v_review.storage_path) then
    raise exception 'worker_photo_unavailable' using errcode='22023';
  end if;
  if v_review.publication_started_at is null or v_review.publication_reviewer is distinct from p_reviewer then
    update public.worker_avatar_reviews set publication_started_at=coalesce(publication_started_at,clock_timestamp()),
      publication_reviewer=p_reviewer,publication_reason=v_reason where id=p_photo_id;
    insert into public.security_audit(actor_id,action,resource_id,reason,details)
      values(p_reviewer,'public_photo_publication_authorized',v_worker,v_reason,jsonb_build_object('photo_review',p_photo_id));
  end if;
  return jsonb_build_object('source',v_review.storage_path,'destination',public.worker_review_photo_destination(v_review));
end;
$$;

create function public.finish_worker_photo_publication(p_reviewer uuid,p_photo_id uuid,p_public_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_review public.worker_avatar_reviews%rowtype; v_worker uuid; v_path text;
begin
  if not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then raise exception 'admin_required' using errcode='42501'; end if;
  select a.worker_id into v_worker from public.worker_avatar_reviews a where a.id=p_photo_id and a.private_source;
  perform 1 from public.worker_profiles w where w.id=v_worker for update;
  select a.* into v_review from public.worker_avatar_reviews a where a.id=p_photo_id and a.private_source for update;
  if not found or v_worker=p_reviewer then raise exception 'worker_photo_unavailable' using errcode='42501'; end if;
  if v_review.approved then return; end if;
  v_path := public.worker_review_photo_destination(v_review);
  if v_review.resolved_at is not null or v_review.publication_reviewer is distinct from p_reviewer
    or v_review.publication_started_at is null or not public.worker_review_photo_in_scope(v_worker,p_photo_id)
    or p_public_url is null or right(p_public_url,length('/storage/v1/object/public/avatars/'||v_path))<>'/storage/v1/object/public/avatars/'||v_path
    or not exists(select 1 from storage.objects o where o.bucket_id='avatars' and o.name=v_path) then
    raise exception 'worker_photo_unavailable' using errcode='22023';
  end if;
  update public.profiles set avatar_url=p_public_url where id=v_worker;
  update public.professional_submissions set photo_url=p_public_url where photo_review_id=p_photo_id;
  update public.worker_avatar_reviews set proposed_url=p_public_url,resolved_at=clock_timestamp(),approved=true,
    reviewer=p_reviewer,reason=publication_reason where id=p_photo_id;
  update public.security_alerts set resolved_at=clock_timestamp(),resolved_by=p_reviewer,resolution=v_review.publication_reason
    where worker_id=v_worker and details->>'photo_review'=p_photo_id::text and resolved_at is null;
  insert into public.security_audit(actor_id,action,resource_id,reason,details)
    values(p_reviewer,'public_photo_approved',v_worker,v_review.publication_reason,jsonb_build_object('photo_review',p_photo_id));
end;
$$;

alter function public.admin_professional_decision(uuid,uuid,text,text,jsonb) rename to admin_professional_decision_core;
revoke execute on function public.admin_professional_decision_core(uuid,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
create function public.admin_professional_decision(p_worker uuid,p_case uuid,p_action text,p_note text,p_checks jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := public.require_admin(); v_photo_id uuid; v_case_id uuid; v_worker public.worker_profiles%rowtype;
declare v_note text := nullif(btrim(p_note),'');
begin
  if v_actor=p_worker then raise exception 'review_self_forbidden' using errcode='42501'; end if;
  if p_action in ('approve','reject','corrections','replace_photo') then
    select w.* into v_worker from public.worker_profiles w where w.id=p_worker for update;
    select photo_review_id into v_photo_id from public.professional_submissions s where s.id=p_case and s.worker_id=p_worker;
    if p_action='approve' and (not coalesce(p_checks @> '{"photo_appropriate":true}',false) or v_photo_id is not null
      and not exists(select 1 from public.worker_avatar_reviews a where a.id=v_photo_id and a.worker_id=p_worker and a.approved)) then
      raise exception 'worker_photo_review_required' using errcode='22023';
    end if;
    if p_action<>'approve' and exists(select 1 from public.worker_avatar_reviews a where a.id=v_photo_id
      and a.resolved_at is null and a.publication_started_at is not null) then
      raise exception 'worker_photo_publication_in_progress' using errcode='55000';
    end if;
  end if;
  if p_action='replace_photo' then
    if v_note is null or char_length(v_note) not between 5 and 500 then raise exception 'invalid_review_note' using errcode='22023'; end if;
    if exists(select 1 from public.worker_avatar_reviews a where a.worker_id=p_worker and a.resolved_at is null) then
      raise exception 'worker_photo_review_required' using errcode='22023';
    end if;
    if v_worker.verification_status='verified' then
      select coalesce((select s.id from public.professional_submissions s where s.worker_id=p_worker and s.submitted_at is null),
        v_worker.verification_request_id) into v_case_id;
      if v_case_id is distinct from p_case then raise exception 'review_not_pending' using errcode='P0002'; end if;
      update public.worker_profiles set verification_status='corrections',verification_note=v_note,availability_status='offline' where id=p_worker;
    else
      perform public.admin_professional_decision_core(p_worker,p_case,'corrections',v_note,p_checks);
    end if;
    update public.profiles set avatar_url=null where id=p_worker;
    perform public.security_record('public_photo_replacement_requested',p_worker,v_note,jsonb_build_object('case',p_case));
    return;
  end if;
  perform public.admin_professional_decision_core(p_worker,p_case,p_action,p_note,p_checks);
end;
$$;

create function public.admin_reject_private_worker_photo(p_photo_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_admin(); v_review public.worker_avatar_reviews%rowtype;
declare v_worker public.worker_profiles%rowtype; v_id uuid; v_reason text := btrim(p_reason);
begin
  if v_reason is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  select a.worker_id into v_id from public.worker_avatar_reviews a where a.id=p_photo_id and a.private_source;
  select w.* into v_worker from public.worker_profiles w where w.id=v_id for update;
  select a.* into v_review from public.worker_avatar_reviews a where a.id=p_photo_id and a.private_source for update;
  if not found or v_id=v_admin or v_review.resolved_at is not null or v_review.publication_started_at is not null
    or not public.worker_review_photo_in_scope(v_id,p_photo_id) then raise exception 'worker_photo_unavailable' using errcode='42501'; end if;
  update public.worker_avatar_reviews set resolved_at=clock_timestamp(),reviewer=v_admin,approved=false,reason=v_reason where id=p_photo_id;
  update public.security_alerts set resolved_at=clock_timestamp(),resolved_by=v_admin,resolution=v_reason
    where worker_id=v_id and details->>'photo_review'=p_photo_id::text and resolved_at is null;
  if v_worker.verification_status in ('pending','in_review') then
    perform public.admin_professional_decision_core(v_id,v_worker.verification_request_id,'corrections',v_reason,'{}');
  end if;
  perform public.security_record('public_photo_rejected',v_id,v_reason,jsonb_build_object('photo_review',p_photo_id));
end;
$$;

-- Conserva el flujo de las fotografías candidatas cargadas anteriormente, con la lista de comprobaciones explícita para comparar la foto de perfil y la captura facial.
alter function public.admin_review_worker_avatar(uuid,boolean,text) rename to admin_review_worker_avatar_legacy;
revoke execute on function public.admin_review_worker_avatar_legacy(uuid,boolean,text) from public,anon,authenticated,service_role;
create function public.admin_review_worker_avatar(p_id uuid,p_approve boolean,p_reason text,p_face_photo boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if p_approve and p_face_photo is distinct from true then raise exception 'worker_photo_review_required' using errcode='22023'; end if;
  if not exists(select 1 from public.worker_avatar_reviews a where a.id=p_id and not a.private_source) then
    raise exception 'worker_photo_unavailable' using errcode='42501';
  end if;
  perform public.admin_review_worker_avatar_legacy(p_id,p_approve,p_reason);
end;
$$;

create function public.worker_photo_purge_due()
returns table(bucket_id text,object_name text,reason text) language sql stable security definer set search_path = '' as $$
  select o.bucket_id,o.name,'private_photo_retention' from storage.objects o
  left join public.worker_avatar_reviews r on r.storage_path=o.name and r.private_source
  where o.bucket_id='worker-photo-review' and ((r.id is null and o.created_at<now()-interval '24 hours')
    or r.resolved_at<now()-interval '30 days') order by o.created_at limit 200;
$$;

revoke execute on function public.worker_photo_private_upload(text),public.worker_photo_private_removable(text),
  public.guard_reviewed_worker_avatar_pointer(),public.stage_private_worker_photo(text,boolean),public.my_pending_worker_photo(),
  public.bind_professional_submission_photo(),public.worker_review_photo_in_scope(uuid,uuid),
  public.security_worker_photo_file(uuid,uuid),public.worker_review_photo_destination(public.worker_avatar_reviews),
  public.prepare_worker_photo_publication(uuid,uuid,text), public.finish_worker_photo_publication(uuid,uuid,text),
  public.admin_professional_decision(uuid,uuid,text,text,jsonb),public.admin_reject_private_worker_photo(uuid,text),
  public.admin_review_worker_avatar(uuid,boolean,text,boolean),public.worker_photo_purge_due()
from public,anon,authenticated,service_role;
grant execute on function public.worker_photo_private_upload(text),public.worker_photo_private_removable(text),
  public.stage_private_worker_photo(text,boolean),public.my_pending_worker_photo(),public.admin_professional_decision(uuid,uuid,text,text,jsonb),
  public.admin_reject_private_worker_photo(uuid,text),public.admin_review_worker_avatar(uuid,boolean,text,boolean) to authenticated;
grant execute on function public.security_worker_photo_file(uuid,uuid),public.prepare_worker_photo_publication(uuid,uuid,text),
  public.finish_worker_photo_publication(uuid,uuid,text),public.worker_photo_purge_due() to service_role;

commit;
