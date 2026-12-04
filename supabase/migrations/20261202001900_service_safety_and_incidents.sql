begin;

create table public.service_presence (
  request_id uuid primary key references public.service_requests(id) on delete cascade,
  code text check(code ~ '^[0-9]{6}$'),
  issued_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  renewals integer not null default 0 check(renewals between 0 and 3),
  failed_attempts integer not null default 0 check(failed_attempts between 0 and 5),
  retry_after timestamptz,
  started_at timestamptz,
  invalidated_at timestamptz
);

create table public.user_blocks (
  blocker uuid not null references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key(blocker,blocked), check(blocker<>blocked)
);

create table public.security_reports (
  id uuid primary key,
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid references public.service_requests(id) on delete set null,
  reason text not null check(reason in ('fraud','impersonation','advance_payment','false_information','harassment','threats','misconduct','nonperformance','safety','other')),
  description text not null check(char_length(btrim(description)) between 10 and 1500),
  evidence_path text unique,
  status text not null default 'received' check(status in ('received','reviewing','needs_info','resolved','dismissed')),
  note text,
  created_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  preserve_evidence boolean not null default false,
  check(reporter_id<>reported_id)
);
create index security_reports_reporter_time_idx on public.security_reports(reporter_id,created_at desc);
create index security_reports_inbox_idx on public.security_reports(status,created_at desc);
create unique index security_reports_open_unique_idx on public.security_reports(reporter_id,reported_id,coalesce(request_id,'00000000-0000-0000-0000-000000000000'::uuid),reason)
where status in ('received','reviewing','needs_info');

alter table public.service_presence enable row level security;
alter table public.user_blocks enable row level security;
alter table public.security_reports enable row level security;
revoke all on public.service_presence,public.user_blocks,public.security_reports from public,anon,authenticated,service_role;

create function public.security_pair_lock(p_a uuid,p_b uuid)
returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(least(p_a,p_b)::text||':'||greatest(p_a,p_b)::text,301));
$$;

create function public.security_contact_scope(p_actor uuid,p_target uuid,p_request uuid)
returns boolean language sql stable set search_path = '' as $$
  select p_actor is not null and p_target is not null and p_actor<>p_target and
    (exists(select 1 from public.service_requests r where (p_request is null or r.id=p_request)
      and ((r.client_id=p_actor and r.worker_id=p_target) or (r.worker_id=p_actor and r.client_id=p_target)))
      or (p_request is null and exists(select 1 from public.worker_directory_profiles w where w.id=p_target)));
$$;

create function public.set_security_block(p_target uuid,p_block boolean,p_request uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or p_target is null or p_block is null or p_target=v_actor then raise exception 'interaction_restricted' using errcode='42501'; end if;
  perform public.security_pair_lock(v_actor,p_target);
  if p_block then
    if not public.security_contact_scope(v_actor,p_target,p_request) then raise exception 'interaction_restricted' using errcode='42501'; end if;
    insert into public.user_blocks(blocker,blocked) values(v_actor,p_target) on conflict do nothing;
  else
    delete from public.user_blocks where blocker=v_actor and blocked=p_target;
  end if;
  if found then perform public.security_record(case when p_block then 'user_blocked' else 'user_unblocked' end,p_target); end if;
end;
$$;

create function public.has_security_block(p_target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.user_blocks b where b.blocker=auth.uid() and b.blocked=p_target);
$$;

create function public.security_service_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status public.verification_status;
begin
  if tg_op='UPDATE' then
    if old.status not in ('pending','negotiating') or new.status in ('cancelled','rejected') then return new; end if;
  end if;
  -- Los puntos de entrada de producción ya exigen la cuenta de Auth correspondiente y que pertenezca a un participante.
  if auth.uid() is null then return new; end if;
  perform public.security_pair_lock(new.client_id,new.worker_id);
  select w.verification_status into v_status from public.worker_profiles w where w.id=new.worker_id for share;
  perform 1 from public.profiles p where p.id=new.client_id for share;
  if v_status is distinct from 'verified' or public.security_is_suspended(new.worker_id) then
    raise exception 'professional_approval_required' using errcode='42501';
  end if;
  if public.security_is_suspended(new.client_id) or exists(select 1 from public.user_blocks b
    where (b.blocker=new.client_id and b.blocked=new.worker_id) or (b.blocker=new.worker_id and b.blocked=new.client_id)) then
    raise exception 'interaction_restricted' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger service_requests_security_gate before insert or update of status on public.service_requests
for each row execute function public.security_service_gate();

create function public.security_generate_service_code()
returns text language plpgsql volatile set search_path = '' as $$
declare v_bytes bytea; v_number integer;
begin
  loop
    v_bytes := extensions.gen_random_bytes(3);
    v_number := get_byte(v_bytes,0)*65536+get_byte(v_bytes,1)*256+get_byte(v_bytes,2);
    if v_number<16000000 then return lpad((v_number%1000000)::text,6,'0'); end if;
  end loop;
end;
$$;

create function public.security_service_presence_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='accepted' and old.status is distinct from 'accepted' then
    insert into public.service_presence(request_id,code,expires_at)
    values(new.id,public.security_generate_service_code(),clock_timestamp()+interval '24 hours') on conflict do nothing;
  elsif new.status='cancelled' and old.status is distinct from 'cancelled' then
    update public.service_presence set code=null,invalidated_at=clock_timestamp() where request_id=new.id and invalidated_at is null;
  end if;
  return new;
end;
$$;
create trigger service_requests_presence_transition after update of status on public.service_requests
for each row execute function public.security_service_presence_transition();

create function public.security_presence_cancel_journey()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status='cancelled' then
    update public.service_presence set code=null,invalidated_at=clock_timestamp() where request_id=new.request_id and invalidated_at is null;
  end if;
  return new;
end;
$$;
create trigger service_journeys_cancel_presence after insert or update of status on public.service_journeys
for each row execute function public.security_presence_cancel_journey();

create function public.service_presence_status(p_request_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('code',case when r.status='accepted' and s.expires_at>now() and s.invalidated_at is null then s.code end,
    'expires_at',s.expires_at,'started_at',s.started_at,'invalidated_at',s.invalidated_at,'retry_after',s.retry_after,
    'renewable',r.status='accepted' and r.client_id=auth.uid() and s.expires_at<=now() and s.renewals<3
      and s.started_at is null and s.invalidated_at is null,
    'worker_photo',(select p.avatar_url from public.profiles p where p.id=r.worker_id))
  from public.service_presence s join public.service_requests r on r.id=s.request_id
  where r.id=p_request_id and auth.uid() in (r.client_id,r.worker_id);
$$;

create function public.renew_service_presence(p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_request public.service_requests%rowtype := public.lock_service_journey_request(p_request_id,false);
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_type='client') then
    raise exception 'service_start_unavailable' using errcode='42501';
  end if;
  update public.service_presence set code=public.security_generate_service_code(),issued_at=clock_timestamp(),
    expires_at=clock_timestamp()+interval '24 hours',renewals=renewals+1,failed_attempts=0,retry_after=null
  where request_id=v_request.id and expires_at<=now() and renewals<3 and started_at is null and invalidated_at is null;
  if not found then raise exception 'service_start_unavailable' using errcode='22023'; end if;
  perform public.security_record('service_code_renewed',v_request.id);
end;
$$;

create function public.confirm_service_presence(p_request_id uuid,p_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_request public.service_requests%rowtype := public.lock_service_journey_request(p_request_id,false);
declare v_row public.service_presence%rowtype; v_attempts integer;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.account_type='client') or
    not exists(select 1 from public.service_journeys j where j.request_id=v_request.id and j.status='arrived') then
    raise exception 'service_start_unavailable' using errcode='42501';
  end if;
  select * into v_row from public.service_presence s where s.request_id=v_request.id for update;
  if not found or v_row.invalidated_at is not null then return 'unavailable'; end if;
  if v_row.started_at is not null then return 'started'; end if;
  if v_row.expires_at<=now() then return 'expired'; end if;
  if v_row.retry_after>now() then return 'locked'; end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or p_code is distinct from v_row.code then
    v_attempts := case when v_row.retry_after is null then v_row.failed_attempts+1 else 1 end;
    update public.service_presence set failed_attempts=v_attempts,
      retry_after=case when v_attempts>=5 then clock_timestamp()+interval '15 minutes' end where request_id=v_request.id;
    if v_attempts>=5 then
      insert into public.security_alerts(worker_id,kind,rule,level,details)
      values(v_request.worker_id,'service_code_attempts','five_failed_codes','check',jsonb_build_object('request',v_request.id));
      perform public.security_record('service_code_temporarily_locked',v_request.id);
      return 'locked';
    end if;
    return 'incorrect';
  end if;
  update public.service_presence set started_at=clock_timestamp(),code=null,retry_after=null where request_id=v_request.id;
  perform public.security_record('service_presence_confirmed',v_request.id);
  return 'started';
end;
$$;

create function public.security_completion_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.completed_at is not null and old.completed_at is null and exists(select 1 from public.service_presence s
    where s.request_id=new.id and (s.started_at is null or s.invalidated_at is not null)) then
    raise exception 'service_start_required' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger service_requests_completion_gate before update of completed_at on public.service_requests
for each row execute function public.security_completion_gate();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('security-evidence','security-evidence',false,5242880,array['image/jpeg','image/png','image/webp']);

create function public.security_evidence_can_write(p_path text,p_deleting boolean)
returns boolean language sql volatile security definer set search_path = '' as $$
  select auth.uid() is not null and p_path ~ ('^'||auth.uid()::text||'/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp)$')
    and not exists(select 1 from public.security_reports r where r.evidence_path=p_path)
    and (p_deleting or not public.security_is_suspended(auth.uid()));
$$;
create policy "security evidence owner can upload drafts" on storage.objects for insert to authenticated
  with check(bucket_id='security-evidence' and public.security_evidence_can_write(name,false));
create policy "security evidence owner can read" on storage.objects for select to authenticated
  using(bucket_id='security-evidence' and split_part(name,'/',1)=auth.uid()::text);
create policy "security evidence owner can remove drafts" on storage.objects for delete to authenticated
  using(bucket_id='security-evidence' and public.security_evidence_can_write(name,true));

create function public.submit_security_report(p_id uuid,p_target uuid,p_request uuid,p_reason text,p_description text,p_evidence text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_id uuid;
begin
  if p_id is null or not coalesce(public.security_contact_scope(v_actor,p_target,p_request),false) then
    raise exception 'interaction_restricted' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text,302));
  select r.id into v_id from public.security_reports r where r.id=p_id and r.reporter_id=v_actor and r.reported_id=p_target
    and r.request_id is not distinct from p_request;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.security_reports r where r.reporter_id=v_actor and r.created_at>now()-interval '24 hours')>=5 then
    raise exception 'report_rate_limit' using errcode='P0001';
  end if;
  if p_evidence is not null and (not public.security_evidence_can_write(p_evidence,true) or split_part(p_evidence,'/',2)<>p_id::text
    or not exists(select 1 from storage.objects o where o.bucket_id='security-evidence' and o.name=p_evidence
      and o.created_at>now()-interval '1 hour')) then
    raise exception 'security_file_unavailable' using errcode='22023';
  end if;
  if exists(select 1 from public.security_reports r where r.reporter_id=v_actor and r.reported_id=p_target
    and r.request_id is not distinct from p_request and r.reason=p_reason and r.status in ('received','reviewing','needs_info')) then
    raise exception 'report_duplicate' using errcode='P0001';
  end if;
  insert into public.security_reports(id,reporter_id,reported_id,request_id,reason,description,evidence_path)
    values(p_id,v_actor,p_target,p_request,p_reason,btrim(p_description),p_evidence);
  perform public.security_record('report_received',p_id);
  return p_id;
end;
$$;

create function public.admin_security_reports(p_status text default null,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return jsonb_build_object('reports',coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id) from (
      select r.id,r.reported_id,r.request_id,r.reason,r.description,r.status,r.note,r.created_at,r.evidence_path is not null as has_evidence,r.preserve_evidence,
        reporter.full_name as reporter,reported.full_name as reported,public.security_is_suspended(r.reported_id) as suspended
      from public.security_reports r join public.profiles reporter on reporter.id=r.reporter_id
      join public.profiles reported on reported.id=r.reported_id
      where (p_status is null or r.status=p_status) and auth.uid() not in (r.reporter_id,r.reported_id)
      order by r.created_at desc,r.id limit 26 offset greatest(coalesce(p_offset,0),0)
    ) q),'[]'::jsonb), 'totals',(select jsonb_build_object('reports',count(*),'advance_payments',count(*) filter(where reason='advance_payment'),
      'contracts',count(distinct request_id),'pending',count(*) filter(where status in ('received','reviewing','needs_info'))) from public.security_reports));
end;
$$;

create function public.admin_review_security_report(p_report uuid,p_expected text,p_status text,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_admin(); v_note text := btrim(p_note);
begin
  if p_status is null or p_status not in ('reviewing','needs_info','resolved','dismissed') or v_note is null or char_length(v_note) not between 5 and 500 then
    raise exception 'invalid_review_note' using errcode='22023';
  end if;
  update public.security_reports set status=p_status,note=v_note,reviewed_at=clock_timestamp()
  where id=p_report and status=p_expected and status not in ('resolved','dismissed') and v_admin not in (reporter_id,reported_id);
  if not found then raise exception 'review_not_pending' using errcode='P0002'; end if;
  perform public.security_record('report_'||p_status,p_report,v_note);
end;
$$;

create function public.security_report_file(p_reviewer uuid,p_report_id uuid)
returns table(bucket_id text,object_name text)
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then raise exception 'admin_required' using errcode='42501'; end if;
  return query select o.bucket_id,o.name from public.security_reports r join storage.objects o
    on o.bucket_id='security-evidence' and o.name=r.evidence_path
    where r.id=p_report_id and p_reviewer not in (r.reporter_id,r.reported_id);
  get diagnostics v_count=row_count;
  if v_count>0 then insert into public.security_audit(actor_id,action,resource_id) values(p_reviewer,'report_evidence_accessed',p_report_id); end if;
end;
$$;

revoke execute on function public.security_pair_lock(uuid,uuid),public.security_contact_scope(uuid,uuid,uuid),public.security_service_gate(),
  public.security_generate_service_code(),public.security_service_presence_transition(),public.security_presence_cancel_journey(),public.security_completion_gate(),
  public.security_evidence_can_write(text,boolean),public.set_security_block(uuid,boolean,uuid),public.has_security_block(uuid),
  public.service_presence_status(uuid),public.renew_service_presence(uuid),public.confirm_service_presence(uuid,text),
  public.submit_security_report(uuid,uuid,uuid,text,text,text),public.admin_security_reports(text,integer),
  public.admin_review_security_report(uuid,text,text,text),public.security_report_file(uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.security_evidence_can_write(text,boolean),public.set_security_block(uuid,boolean,uuid),public.has_security_block(uuid),
  public.service_presence_status(uuid),public.renew_service_presence(uuid),public.confirm_service_presence(uuid,text),
  public.submit_security_report(uuid,uuid,uuid,text,text,text),public.admin_security_reports(text,integer),
  public.admin_review_security_report(uuid,text,text,text) to authenticated;
grant execute on function public.security_report_file(uuid,uuid) to service_role;

commit;
