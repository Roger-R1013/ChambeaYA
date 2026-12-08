begin;

alter table public.professional_document_reviews drop constraint professional_document_reviews_outcome_check;
alter table public.professional_document_reviews add constraint professional_document_reviews_outcome_check
  check (outcome in ('verified','corrections','rejected'));

create table public.admin_decision_events (
  id uuid primary key,
  action text not null,
  resource_id uuid not null,
  recipient_id uuid references public.profiles(id) on delete set null,
  actor_id uuid not null,
  user_message text check (char_length(user_message) between 5 and 1500),
  internal_reason text check (char_length(internal_reason) between 1 and 500),
  reason_codes text[] not null default '{}',
  other_reason text check (char_length(other_reason) between 15 and 350),
  outcome text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index admin_decision_recipient_idx on public.admin_decision_events(recipient_id, action, resource_id, created_at desc);
alter table public.admin_decision_events enable row level security;
revoke all on public.admin_decision_events from public,anon,authenticated,service_role;

-- El borrador se consume al completar la publicación mediante el controlador existente.
create table public.admin_photo_decision_drafts (
  id uuid primary key,
  photo_id uuid not null references public.worker_avatar_reviews(id) on delete cascade,
  actor_id uuid not null,
  user_message text not null,
  internal_reason text,
  created_at timestamptz not null default clock_timestamp(),
  unique(photo_id, actor_id)
);
alter table public.admin_photo_decision_drafts enable row level security;
revoke all on public.admin_photo_decision_drafts from public,anon,authenticated,service_role;

create function public.admin_validate_decision_message(p_action text,p_message text,p_note text,p_reasons text[],p_other text)
returns void language plpgsql set search_path='' as $$
declare v_allowed text[] := case p_action
  when 'professional_corrections' then array['name','phone','photo_quality','photo_subject','photo_private','identity_number','identity_front','identity_back','face','professional','location','other']
  when 'professional_reject' then array['identity_mismatch','document_altered','duplicate_identity','verified_violation','other']
  when 'professional_replace_photo' then array['photo_quality','photo_subject','photo_private','other']
  when 'photo_replace' then array['photo_quality','photo_subject','photo_private','other']
  when 'document_reject' then array['certificate_quality','certificate_scope','certificate_privacy','other']
  when 'document_corrections' then array['certificate_quality','certificate_scope','certificate_privacy','other']
  when 'publication_reject' then array['certificate_quality','certificate_scope','certificate_privacy','other']
  when 'account_suspend' then array['verified_violation','service_risk','identity_mismatch','other']
  else '{}'::text[] end;
begin
  if p_action in ('alert_resolve','evidence_preserve') then
    if p_message is not null then raise exception 'invalid_admin_decision_message' using errcode='22023'; end if;
  elsif p_message is null or char_length(p_message) not between 5 and 1500 then
    raise exception 'invalid_admin_decision_message' using errcode='22023';
  end if;
  if char_length(p_note)>500 or position('[…]' in p_note)>0 or (p_action in ('professional_reject','professional_location_exception','professional_face_exception',
    'professional_reopen','document_reject','publication_reject','account_suspend','account_restore','report_reviewing','report_needs_info',
    'report_resolved','report_dismissed','alert_resolve','evidence_preserve') and coalesce(char_length(p_note),0)<15) then
    raise exception 'invalid_admin_decision_note' using errcode='22023';
  end if;
  if p_reasons is null or array_position(p_reasons,null) is not null or not p_reasons <@ v_allowed
    or cardinality(p_reasons)>cardinality(v_allowed) or (cardinality(v_allowed)>0 and cardinality(p_reasons)=0)
    or (p_action='account_suspend' and cardinality(p_reasons)<>1)
    or ('other'=any(p_reasons) and coalesce(char_length(p_other),0) not between 15 and 350)
    or (not ('other'=any(p_reasons)) and p_other is not null) then
    raise exception 'invalid_admin_decision_reasons' using errcode='22023';
  end if;
end;
$$;

create function public.admin_apply_decision(p_event uuid,p_action text,p_resource uuid,p_message text,p_note text,p_reasons text[],p_other text,
  p_expected text default null,p_case uuid default null,p_checks jsonb default '{}',p_until timestamptz default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid := public.require_admin(); v_recipient uuid; v_resource uuid := p_resource;
declare v_note text := nullif(btrim(p_note,E' \t\r\n'),''); v_message text := nullif(btrim(p_message,E' \t\r\n'),'');
declare v_other text := nullif(btrim(p_other,E' \t\r\n'),''); v_status text; v_reviewed text; v_outcome text;
declare v_suspension uuid; v_flag boolean; v_related uuid; v_legacy_note text;
declare v_existing public.admin_decision_events%rowtype;
begin
  if p_event is null or p_resource is null or p_action is null then raise exception 'review_not_pending' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event::text,737));
  select * into v_existing from public.admin_decision_events e where e.id=p_event;
  if found then
    if v_existing.actor_id=v_actor and v_existing.action=p_action and v_existing.resource_id=coalesce(p_case,p_resource) then return; end if;
    raise exception 'review_not_pending' using errcode='P0002';
  end if;
  perform public.admin_validate_decision_message(p_action,v_message,v_note,p_reasons,v_other);
  -- Los campos de los flujos anteriores se conservan como historial administrativo.
  v_legacy_note := case when char_length(v_note)>=5 then v_note else 'Decisión registrada mediante el panel administrativo' end;
  if p_action in ('professional_start','professional_approve','professional_corrections','professional_reject',
    'professional_replace_photo','professional_location_exception','professional_face_exception','professional_reopen') then
    select w.verification_status::text into v_status from public.worker_profiles w where w.id=p_resource for update;
    if not found or v_status is distinct from p_expected or p_resource=v_actor then raise exception 'review_not_pending' using errcode='P0002'; end if;
    v_recipient := p_resource;
    v_resource := coalesce(p_case,p_resource);
    if p_action='professional_reopen' then
      perform public.admin_reopen_sensitive_review(p_resource,v_legacy_note);
    else
      if p_action='professional_start' and v_status<>'pending' then raise exception 'review_not_pending' using errcode='P0002'; end if;
      if p_action in ('professional_location_exception','professional_face_exception') and not exists(
        select 1 from public.professional_submissions s where s.id=p_case and s.worker_id=p_resource and s.submitted_at is null
          and case when p_action='professional_location_exception' then s.location_exception is null else s.face_exception is null end
        for update) then raise exception 'review_not_pending' using errcode='P0002'; end if;
      perform public.admin_professional_decision(p_resource,p_case,substr(p_action,14),v_legacy_note,p_checks);
    end if;
    select w.verification_status::text into v_outcome from public.worker_profiles w where w.id=p_resource;
  elsif p_action in ('photo_approve','photo_replace') then
    select worker_id into v_recipient from public.worker_avatar_reviews where id=p_resource;
    perform 1 from public.worker_profiles where id=v_recipient for update;
    select private_source,resolved_at::text into v_flag,v_reviewed from public.worker_avatar_reviews where id=p_resource for update;
    if not found or v_reviewed is not null or v_recipient=v_actor then raise exception 'review_not_pending' using errcode='P0002'; end if;
    if p_action='photo_approve' and not coalesce(p_checks @> '{"photo":true}',false) then
      raise exception 'worker_photo_review_required' using errcode='22023';
    end if;
    if v_flag and p_action='photo_approve' then
      insert into public.admin_photo_decision_drafts(id,photo_id,actor_id,user_message,internal_reason)
      values(p_event,p_resource,v_actor,v_message,v_note)
      on conflict (photo_id,actor_id) do update set id=excluded.id,user_message=excluded.user_message,
        internal_reason=excluded.internal_reason,created_at=clock_timestamp()
      where admin_photo_decision_drafts.id is distinct from excluded.id;
      return;
    elsif v_flag then
      perform public.admin_reject_private_worker_photo(p_resource,v_legacy_note);
    else
      perform public.admin_review_worker_avatar(p_resource,p_action='photo_approve',v_legacy_note,
        coalesce(p_checks @> '{"photo":true}',false));
    end if;
    v_outcome := case when p_action='photo_approve' then 'approved' else 'replacement_required' end;
  elsif p_action in ('document_approve','document_corrections','document_reject') then
    select c.worker_id,c.review_status::text into v_recipient,v_status from public.worker_certificates c where c.id=p_resource for update;
    if not found or v_status is distinct from p_expected or v_status not in ('unverified','pending') then
      raise exception 'review_not_pending' using errcode='P0002';
    end if;
    if v_recipient=v_actor then raise exception 'review_self_forbidden' using errcode='42501'; end if;
    if p_action='document_corrections' then
      update public.worker_certificates set review_status='corrections' where id=p_resource;
      insert into public.professional_document_reviews(document_id,worker_id,document_title,document_kind,reviewer_id,outcome,note)
        select c.id,c.worker_id,c.title,c.document_kind,v_actor,'corrections',v_note from public.worker_certificates c where c.id=p_resource;
      v_outcome := 'corrections';
    else
      perform public.admin_review_document(p_resource,p_action='document_approve',v_note);
      v_outcome := case when p_action='document_approve' then 'approved' else 'rejected' end;
    end if;
  elsif p_action in ('account_suspend','account_restore') then
    perform 1 from public.worker_profiles where id=p_resource for update;
    perform 1 from public.profiles where id=p_resource for update;
    select s.id into v_suspension from public.account_suspensions s where s.user_id=p_resource and s.lifted_at is null
      and (s.until_at is null or s.until_at>now()) for update;
    if coalesce(v_suspension::text,'none') is distinct from p_expected
      or (p_action='account_suspend') is distinct from (v_suspension is null) then raise exception 'review_not_pending' using errcode='P0002'; end if;
    perform public.admin_set_security_suspension(p_resource,p_action='account_suspend',v_note,p_until);
    v_recipient := p_resource;
    v_outcome := case when p_action='account_suspend' then 'suspended' else 'restored' end;
  elsif p_action='alert_resolve' then
    select a.worker_id into v_related from public.security_alerts a where a.id=p_resource;
    perform 1 from public.worker_profiles where id=v_related for update;
    perform 1 from public.security_alerts a where a.id=p_resource and a.resolved_at is null for update;
    if not found then raise exception 'review_not_pending' using errcode='P0002'; end if;
    perform public.admin_resolve_security_alert(p_resource,v_note);
    v_outcome := 'resolved';
  elsif p_action in ('report_reviewing','report_needs_info','report_resolved','report_dismissed') then
    select r.reporter_id,r.status,coalesce(extract(epoch from r.reviewed_at)::text,'initial') into v_recipient,v_status,v_reviewed
      from public.security_reports r where r.id=p_resource for update;
    v_outcome := substr(p_action,8);
    if not found or v_reviewed is distinct from p_expected or v_status=v_outcome then raise exception 'review_not_pending' using errcode='P0002'; end if;
    perform public.admin_review_security_report(p_resource,v_status,v_outcome,v_note);
  elsif p_action='evidence_preserve' then
    select r.preserve_evidence into v_flag from public.security_reports r where r.id=p_resource for update;
    if not found or v_flag::text is distinct from p_expected then raise exception 'review_not_pending' using errcode='P0002'; end if;
    perform public.admin_preserve_report_evidence(p_resource,not v_flag,v_note);
    v_outcome := case when v_flag then 'released' else 'preserved' end;
  else
    raise exception 'invalid_security_action' using errcode='22023';
  end if;
  insert into public.admin_decision_events(id,action,resource_id,recipient_id,actor_id,user_message,internal_reason,reason_codes,other_reason,outcome)
  values(p_event,p_action,v_resource,v_recipient,v_actor,v_message,v_note,p_reasons,v_other,v_outcome);
end;
$$;

alter function public.prepare_worker_photo_publication(uuid,uuid,text) rename to prepare_worker_photo_publication_core;
revoke execute on function public.prepare_worker_photo_publication_core(uuid,uuid,text) from public,anon,authenticated,service_role;
create function public.prepare_worker_photo_publication(p_reviewer uuid,p_photo_id uuid,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_worker uuid; v_review public.worker_avatar_reviews%rowtype;
begin
  select a.worker_id into v_worker from public.worker_avatar_reviews a where a.id=p_photo_id;
  perform 1 from public.worker_profiles w where w.id=v_worker for update;
  select a.* into v_review from public.worker_avatar_reviews a where a.id=p_photo_id for update;
  if v_review.approved and exists(select 1 from public.admin_decision_events e where e.id::text=p_reason
    and e.actor_id=p_reviewer and e.resource_id=p_photo_id and e.action='photo_approve') then
    return '{"published":true}'::jsonb;
  end if;
  if v_review.approved then raise exception 'worker_photo_unavailable' using errcode='42501'; end if;
  if not exists(select 1 from public.admin_photo_decision_drafts d where d.id::text=p_reason
    and d.photo_id=p_photo_id and d.actor_id=p_reviewer and d.created_at>clock_timestamp()-interval '1 day') then
    raise exception 'worker_photo_unavailable' using errcode='42501';
  end if;
  if v_review.publication_reviewer is distinct from p_reviewer and exists(
    select 1 from public.admin_photo_decision_drafts d where d.id::text=v_review.publication_reason
      and d.created_at>clock_timestamp()-interval '10 minutes') then
    raise exception 'worker_photo_publication_in_progress' using errcode='55000';
  end if;
  if v_review.publication_reviewer=p_reviewer and v_review.publication_reason is distinct from p_reason then
    update public.worker_avatar_reviews set publication_reviewer=null where id=p_photo_id;
  end if;
  return public.prepare_worker_photo_publication_core(p_reviewer,p_photo_id,p_reason);
end;
$$;

create function public.record_published_worker_photo_message()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_draft public.admin_photo_decision_drafts%rowtype;
begin
  select * into v_draft from public.admin_photo_decision_drafts d where d.id::text=new.publication_reason
    and d.photo_id=new.id and d.actor_id=new.reviewer for update;
  if not found then raise exception 'worker_photo_unavailable' using errcode='42501'; end if;
  insert into public.admin_decision_events(id,action,resource_id,recipient_id,actor_id,user_message,internal_reason,outcome)
  values(v_draft.id,'photo_approve',new.id,new.worker_id,v_draft.actor_id,v_draft.user_message,v_draft.internal_reason,'approved');
  delete from public.admin_photo_decision_drafts where photo_id=new.id;
  new.reason := v_draft.internal_reason;
  return new;
end;
$$;
create trigger worker_photo_authorized_message before update of approved on public.worker_avatar_reviews
  for each row when (new.private_source and new.approved is true and old.approved is distinct from true)
  execute function public.record_published_worker_photo_message();

-- Las observaciones existentes se mantienen íntegras y dejan de viajar en las lecturas del propietario.
revoke select on public.worker_profiles from public,anon,authenticated;
grant select (id,profession,description,experience_years,service_radius_km,verification_status,availability_status,created_at,updated_at,
  service_zone_id,pricing_mode,base_rate_bob,verification_submitted_at,verification_reviewed_at,verification_request_id)
  on public.worker_profiles to authenticated;
revoke select on public.identity_verification_events from public,anon,authenticated;

create or replace function public.professional_security_status()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('status',w.verification_status,'note',m.user_message,'reason_codes',coalesce(m.reason_codes,'{}'),
    'suspended',public.security_is_suspended(w.id),'draft_id',d.id,
    'location',(select jsonb_build_object('accuracy_m',g.accuracy_m,'received_at',g.received_at)
      from public.registration_locations g where g.submission_id=d.id order by g.id desc limit 1),
    'document_registered',d.document_fingerprint is not null,
    'face_recorded',exists(select 1 from public.identity_documents f where f.worker_id=w.id and f.kind='selfie' and f.storage_path=d.face_path),
    'face_notice_accepted',d.face_notice_at is not null,
    'face_exception',d.face_exception is not null,'location_exception',d.location_exception is not null,
    'assistance_requested',d.assistance_requested_at is not null,
    'phone_verified',public.security_phone_confirmed(w.id) is not null,
    'phone_required',(select require_confirmed_phone from public.security_settings where singleton))
  from public.worker_profiles w left join public.professional_submissions d on d.worker_id=w.id and d.submitted_at is null
  left join lateral (select e.user_message,e.reason_codes from public.admin_decision_events e
    where e.recipient_id=w.id and e.user_message is not null and (
      public.security_is_suspended(w.id) and e.action='account_suspend' and e.created_at>=(
        select s.started_at from public.account_suspensions s where s.user_id=w.id and s.lifted_at is null)
      or not public.security_is_suspended(w.id) and (
        (e.action='account_restore' and e.created_at>=coalesce(w.verification_reviewed_at,w.created_at))
        or (left(e.action,13)='professional_' and e.outcome=w.verification_status::text and (
          e.resource_id=w.verification_request_id or e.resource_id=d.id or
          e.action='professional_reopen' and e.created_at>=coalesce(w.verification_reviewed_at,w.created_at)))
        or (e.action='photo_replace' and w.verification_status='corrections' and exists(
          select 1 from public.professional_submissions s where s.id=w.verification_request_id and s.photo_review_id=e.resource_id))))
    order by e.created_at desc,e.id limit 1) m on true where w.id=auth.uid();
$$;

create or replace function public.my_pending_worker_photo()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('pending',a.resolved_at is null and a.private_source and exists(select 1 from storage.objects o
    where o.bucket_id='worker-photo-review' and o.name=a.storage_path),
    'correction',case when a.approved=false then m.user_message end,
    'message',m.user_message)
  from public.worker_avatar_reviews a
  left join lateral (select e.user_message from public.admin_decision_events e where e.recipient_id=a.worker_id
    and e.resource_id=a.id and e.action in ('photo_approve','photo_replace') order by e.created_at desc,e.id limit 1) m on true
  where a.worker_id=auth.uid() order by a.requested_at desc,a.id limit 1;
$$;

create function public.my_document_decision_messages()
returns table(document_id uuid,message text) language sql stable security definer set search_path='' as $$
  select distinct on (e.resource_id) e.resource_id,e.user_message from public.admin_decision_events e
  join public.worker_certificates c on c.id=e.resource_id and c.worker_id=e.recipient_id
  where e.recipient_id=auth.uid() and e.action in ('document_approve','document_corrections','document_reject')
  order by e.resource_id,e.created_at desc,e.id;
$$;

create function public.my_account_restriction_message()
returns text language sql stable security definer set search_path='' as $$
  select e.user_message from public.admin_decision_events e
  where e.recipient_id=auth.uid() and e.resource_id=auth.uid() and (
    e.action='account_suspend' and exists(select 1 from public.account_suspensions s where s.user_id=auth.uid()
      and s.lifted_at is null and (s.until_at is null or s.until_at>now()) and s.started_at<=e.created_at)
    or e.action='account_restore' and not public.security_is_suspended(auth.uid())
      and not exists(select 1 from public.account_suspensions s where s.user_id=auth.uid() and s.started_at>e.created_at))
  order by e.created_at desc,e.id limit 1;
$$;

create or replace function public.my_security_reports(p_target uuid,p_request uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc),'[]'::jsonb) from (
    select r.id,r.reason,r.status,r.created_at,m.user_message as message from public.security_reports r
    left join lateral (select e.user_message from public.admin_decision_events e where e.recipient_id=r.reporter_id
      and e.resource_id=r.id and left(e.action,7)='report_' and e.outcome=r.status order by e.created_at desc,e.id limit 1) m on true
    where r.reporter_id=auth.uid() and r.reported_id=p_target and r.request_id is not distinct from p_request
    order by r.created_at desc limit 20
  ) q;
$$;

create function public.admin_phase4_security_case(p_worker uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.admin_security_case(p_worker) || jsonb_build_object('suspension_id',(
    select s.id from public.account_suspensions s where s.user_id=p_worker and s.lifted_at is null and (s.until_at is null or s.until_at>now())));
$$;

create function public.admin_phase4_security_reports(p_status text,p_offset integer)
returns jsonb language sql stable security definer set search_path='' as $$
  with source as materialized (select public.admin_security_reports(p_status,p_offset) as data)
  select jsonb_set(data,'{reports}',coalesce((select jsonb_agg(report.item || jsonb_build_object(
      'revision',coalesce(extract(epoch from r.reviewed_at)::text,'initial'),'suspension_id',s.id) order by report.ordinality)
    from jsonb_array_elements(data->'reports') with ordinality as report(item,ordinality)
    join public.security_reports r on r.id=(report.item->>'id')::uuid
    left join public.account_suspensions s on s.user_id=r.reported_id and s.lifted_at is null and (s.until_at is null or s.until_at>now())), '[]'::jsonb))
  from source;
$$;

create function public.admin_decision_history(p_resource uuid)
returns table(id uuid,action text,actor_id uuid,actor_name text,created_at timestamptz,message text,internal_reason text,reason_codes text[],other_reason text,outcome text)
language plpgsql stable security definer set search_path='' as $$
begin
  perform public.require_admin();
  return query select e.id,e.action,e.actor_id,p.full_name,e.created_at,e.user_message,e.internal_reason,e.reason_codes,e.other_reason,e.outcome
    from public.admin_decision_events e left join public.profiles p on p.id=e.actor_id
    where e.resource_id=p_resource and e.actor_id<>coalesce(e.recipient_id,'00000000-0000-0000-0000-000000000000'::uuid)
      and e.recipient_id is distinct from auth.uid()
      and not exists(select 1 from public.security_reports r where r.id=e.resource_id and auth.uid() in (r.reporter_id,r.reported_id))
    order by e.created_at desc,e.id limit 30;
end;
$$;

revoke execute on function public.admin_professional_decision(uuid,uuid,text,text,jsonb),public.admin_reject_private_worker_photo(uuid,text),
  public.admin_review_worker_avatar(uuid,boolean,text,boolean),public.admin_review_document(uuid,boolean,text),
  public.admin_set_security_suspension(uuid,boolean,text,timestamptz),public.admin_resolve_security_alert(uuid,text),
  public.admin_review_security_report(uuid,text,text,text),public.admin_preserve_report_evidence(uuid,boolean,text),
  public.admin_reopen_sensitive_review(uuid,text),public.admin_validate_decision_message(text,text,text,text[],text),
  public.admin_apply_decision(uuid,text,uuid,text,text,text[],text,text,uuid,jsonb,timestamptz),
  public.prepare_worker_photo_publication(uuid,uuid,text),public.record_published_worker_photo_message(),
  public.my_document_decision_messages(),public.my_account_restriction_message(),public.admin_decision_history(uuid),public.admin_phase4_security_case(uuid),
  public.admin_phase4_security_reports(text,integer)
from public,anon,authenticated,service_role;
grant execute on function public.admin_apply_decision(uuid,text,uuid,text,text,text[],text,text,uuid,jsonb,timestamptz),
  public.my_document_decision_messages(),public.my_account_restriction_message(),public.admin_decision_history(uuid),public.admin_phase4_security_case(uuid),
  public.admin_phase4_security_reports(text,integer) to authenticated;
grant execute on function public.prepare_worker_photo_publication(uuid,uuid,text) to service_role;

commit;
