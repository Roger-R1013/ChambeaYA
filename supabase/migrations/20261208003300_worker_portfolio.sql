begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('worker-portfolio','worker-portfolio',false,5242880,array['image/jpeg']);

create table public.worker_portfolio_posts (
  id uuid primary key,
  worker_id uuid not null references public.worker_profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  description text not null check (char_length(description)<=500),
  photos uuid[] not null,
  created_at timestamptz not null default clock_timestamp(),
  revision uuid not null,
  removed_at timestamptz,
  check ((removed_at is null and cardinality(photos) between 1 and 5)
    or (removed_at is not null and cardinality(photos)=0))
);
create index worker_portfolio_owner_idx on public.worker_portfolio_posts(worker_id,created_at desc) where removed_at is null;

-- Cada objeto se reserva antes de cargarlo. La fila permanece hasta que Storage confirma el borrado.
create table public.worker_portfolio_photos (
  id uuid primary key,
  worker_id uuid not null,
  post_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  ready boolean not null default false,
  linked boolean not null default false,
  retired_at timestamptz
);
create index worker_portfolio_photo_owner_idx on public.worker_portfolio_photos(worker_id);
alter table public.worker_portfolio_posts enable row level security;
alter table public.worker_portfolio_photos enable row level security;
revoke all on public.worker_portfolio_posts,public.worker_portfolio_photos from public,anon,authenticated,service_role;

create function public.portfolio_eligible(p_worker uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.worker_directory_profiles w where w.id=p_worker)
    and public.worker_work_issue(p_worker) is null;
$$;

create function public.portfolio_visible(p_worker uuid,p_viewer uuid)
returns boolean language sql stable set search_path='' as $$
  select public.portfolio_eligible(p_worker) and (p_viewer is null or (
    not public.security_is_suspended(p_viewer) and not exists(select 1 from public.user_blocks b where
      (b.blocker=p_worker and b.blocked=p_viewer) or (b.blocker=p_viewer and b.blocked=p_worker))));
$$;

create function public.worker_portfolio(p_worker uuid)
returns table(id uuid,title text,description text,photos uuid[],created_at timestamptz,revision uuid)
language sql stable security definer set search_path='' as $$
  select p.id,p.title,p.description,p.photos,p.created_at,case when auth.uid()=p_worker then p.revision end
  from public.worker_portfolio_posts p where p.worker_id=p_worker and p.removed_at is null
    and (auth.uid()=p_worker or public.portfolio_visible(p_worker,auth.uid()))
  order by p.created_at desc,p.id limit 10;
$$;

create function public.portfolio_can_publish()
returns boolean language sql stable security definer set search_path='' as $$
  select public.portfolio_eligible(auth.uid());
$$;

create function public.portfolio_reserve_photo(p_worker uuid,p_post uuid,p_photo uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_photo public.worker_portfolio_photos%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_worker::text,439));
  if not public.portfolio_eligible(p_worker) or exists(select 1 from public.worker_portfolio_posts p
      where p.id=p_post and (p.worker_id<>p_worker or p.removed_at is not null)) then
    raise exception 'portfolio_unavailable' using errcode='42501';
  end if;
  select * into v_photo from public.worker_portfolio_photos where id=p_photo;
  if found then
    if v_photo.worker_id<>p_worker or v_photo.post_id<>p_post or v_photo.retired_at is not null then
      raise exception 'portfolio_unavailable' using errcode='42501';
    end if;
    return v_photo.ready;
  end if;
  if (select count(*) from public.worker_portfolio_photos f where f.worker_id=p_worker and not f.linked and f.retired_at is null)>=10 then
    raise exception 'portfolio_upload_limit' using errcode='22023';
  end if;
  insert into public.worker_portfolio_photos(id,worker_id,post_id) values(p_photo,p_worker,p_post);
  return false;
end;
$$;

create function public.portfolio_ready_photo(p_worker uuid,p_post uuid,p_photo uuid)
returns boolean language sql security definer set search_path='' as $$
  with updated as (
    update public.worker_portfolio_photos f set ready=true
    where id=p_photo and worker_id=p_worker and post_id=p_post and retired_at is null
      and exists(select 1 from storage.objects o where o.bucket_id='worker-portfolio'
        and o.name=p_worker::text||'/'||p_photo::text||'.jpg')
    returning id
  ) select exists(select 1 from updated);
$$;

create function public.save_portfolio_post(p_post uuid,p_expected uuid,p_revision uuid,p_title text,p_description text,p_photos uuid[])
returns void language plpgsql security definer set search_path='' as $$
declare v_worker uuid := auth.uid(); v_post public.worker_portfolio_posts%rowtype;
begin
  if not public.portfolio_eligible(v_worker) then raise exception 'portfolio_unavailable' using errcode='42501'; end if;
  if p_post is null or p_revision is null or p_title is null or char_length(btrim(p_title)) not between 1 and 100
    or char_length(coalesce(p_description,''))>500 or coalesce(cardinality(p_photos),0) not between 1 and 5
    or (select count(distinct photo) from unnest(p_photos) photo)<>cardinality(p_photos) then
    raise exception 'portfolio_invalid' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_worker::text,439));
  select * into v_post from public.worker_portfolio_posts where id=p_post for update;
  if found and (v_post.worker_id<>v_worker or v_post.removed_at is not null) then
    raise exception 'portfolio_unavailable' using errcode='42501';
  end if;
  if v_post.revision=p_revision then return; end if;
  if v_post.revision is distinct from p_expected then raise exception 'portfolio_changed' using errcode='P0002'; end if;
  if v_post.id is null and (select count(*) from public.worker_portfolio_posts
      where worker_id=v_worker and removed_at is null)>=10 then
    raise exception 'portfolio_post_limit' using errcode='22023';
  end if;
  perform 1 from public.worker_portfolio_photos f where f.id=any(p_photos) order by f.id for update;
  if (select count(*) from public.worker_portfolio_photos f join storage.objects o
      on o.bucket_id='worker-portfolio' and o.name=f.worker_id::text||'/'||f.id::text||'.jpg'
    where f.id=any(p_photos) and f.post_id=p_post and f.worker_id=v_worker and f.ready and f.retired_at is null)
      <>cardinality(p_photos) then
    raise exception 'portfolio_photo_unavailable' using errcode='22023';
  end if;
  insert into public.worker_portfolio_posts(id,worker_id,title,description,photos,revision)
    values(p_post,v_worker,btrim(p_title),btrim(coalesce(p_description,'')),p_photos,p_revision)
  on conflict (id) do update set title=excluded.title,description=excluded.description,
    photos=excluded.photos,revision=excluded.revision where worker_portfolio_posts.worker_id=v_worker;
  if not found then raise exception 'portfolio_unavailable' using errcode='42501'; end if;
  update public.worker_portfolio_photos set linked=true where id=any(p_photos);
  update public.worker_portfolio_photos set retired_at=clock_timestamp()
    where worker_id=v_worker and post_id=p_post and linked and retired_at is null and not (id=any(p_photos));
end;
$$;

create function public.retire_portfolio_photos()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.worker_portfolio_photos set retired_at=clock_timestamp()
    where worker_id=old.worker_id and post_id=old.id and retired_at is null;
  return null;
end;
$$;
create trigger retire_removed_portfolio_photos after update on public.worker_portfolio_posts
  for each row when (old.removed_at is null and new.removed_at is not null) execute function public.retire_portfolio_photos();
create trigger retire_deleted_portfolio_photos after delete on public.worker_portfolio_posts
  for each row execute function public.retire_portfolio_photos();

create function public.delete_portfolio_post(p_post uuid,p_expected uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,439));
  update public.worker_portfolio_posts set removed_at=clock_timestamp(), photos='{}'
    where id=p_post and worker_id=auth.uid() and removed_at is null and revision=p_expected;
  if not found and not exists(select 1 from public.worker_portfolio_posts where
    id=p_post and worker_id=auth.uid() and removed_at is not null) then
    raise exception 'portfolio_changed' using errcode='P0002';
  end if;
end;
$$;

create function public.portfolio_public_asset(p_photo uuid,p_viewer uuid)
returns text language sql stable security definer set search_path='' as $$
  select f.worker_id::text||'/'||f.id::text||'.jpg'
  from public.worker_portfolio_photos f join public.worker_portfolio_posts p on p.id=f.post_id and p.worker_id=f.worker_id
  where f.id=p_photo and f.linked and f.retired_at is null and p.removed_at is null and f.id=any(p.photos)
    and (p.worker_id=p_viewer or public.portfolio_visible(p.worker_id,p_viewer));
$$;

create function public.portfolio_cleanup_batch()
returns table(id uuid,path text) language sql security definer set search_path='' as $$
  with expired as (
    select f.id from public.worker_portfolio_photos f
    where (f.retired_at is not null and f.ready) or (not f.linked and f.created_at<now()-interval '1 hour')
    order by f.created_at limit 25 for update skip locked
  )
  update public.worker_portfolio_photos f set retired_at=coalesce(f.retired_at,clock_timestamp())
  from expired where f.id=expired.id returning f.id,f.worker_id::text||'/'||f.id::text||'.jpg';
$$;

create function public.portfolio_finish_cleanup(p_ids uuid[])
returns void language sql security definer set search_path='' as $$
  delete from public.worker_portfolio_photos f where f.id=any(p_ids) and f.retired_at is not null
    and not exists(select 1 from storage.objects o where o.bucket_id='worker-portfolio'
      and o.name=f.worker_id::text||'/'||f.id::text||'.jpg');
$$;

-- El informe entra a la misma bandeja de seguridad y comparte su límite de frecuencia.
alter table public.security_reports add column portfolio_post_id uuid;
drop index public.security_reports_open_unique_idx;
create unique index security_reports_open_unique_idx on public.security_reports
  (reporter_id,reported_id,coalesce(request_id,'00000000-0000-0000-0000-000000000000'::uuid),reason)
  where portfolio_post_id is null and status in ('received','reviewing','needs_info');
create unique index portfolio_open_report_idx on public.security_reports(reporter_id,portfolio_post_id)
  where portfolio_post_id is not null and status in ('received','reviewing','needs_info');

create function public.report_portfolio_post(p_id uuid,p_post uuid,p_description text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid := auth.uid(); v_target uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text,302));
  if exists(select 1 from public.security_reports where id=p_id and reporter_id=v_actor and portfolio_post_id=p_post) then return; end if;
  select p.worker_id into v_target from public.worker_portfolio_posts p where p.id=p_post and p.removed_at is null;
  if v_actor is null or v_target is null or v_actor=v_target or not public.portfolio_visible(v_target,v_actor) then
    raise exception 'interaction_restricted' using errcode='42501';
  end if;
  if (select count(*) from public.security_reports where reporter_id=v_actor and created_at>now()-interval '24 hours')>=5 then
    raise exception 'report_rate_limit' using errcode='P0001';
  end if;
  if exists(select 1 from public.security_reports where reporter_id=v_actor and portfolio_post_id=p_post
    and status in ('received','reviewing','needs_info')) then raise exception 'report_duplicate' using errcode='P0001'; end if;
  insert into public.security_reports(id,reporter_id,reported_id,reason,description,portfolio_post_id)
    values(p_id,v_actor,v_target,'misconduct',btrim(p_description),p_post);
  perform public.security_record('report_received',p_id);
end;
$$;

create function public.admin_reported_portfolio(p_report uuid)
returns table(id uuid,title text,description text,photos uuid[],created_at timestamptz,revision uuid)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.require_admin();
begin
  return query select p.id,p.title,p.description,p.photos,p.created_at,p.revision
  from public.security_reports r join public.worker_portfolio_posts p on p.id=r.portfolio_post_id and p.worker_id=r.reported_id
  where r.id=p_report and v_actor not in (r.reporter_id,r.reported_id) and p.removed_at is null;
end;
$$;

create function public.admin_portfolio_asset(p_report uuid,p_photo uuid)
returns text language sql stable security definer set search_path='' as $$
  select f.worker_id::text||'/'||f.id::text||'.jpg'
    from public.admin_reported_portfolio(p_report) p join public.worker_portfolio_photos f
      on f.id=p_photo and f.post_id=p.id and f.id=any(p.photos)
  where f.linked and f.retired_at is null;
$$;

create function public.admin_remove_portfolio(p_report uuid,p_expected uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid := public.require_admin(); v_id uuid;
begin
  if char_length(coalesce(btrim(p_reason),'')) not between 10 and 500 then
    raise exception 'portfolio_invalid_reason' using errcode='22023';
  end if;
  update public.worker_portfolio_posts p set removed_at=clock_timestamp(),photos='{}'
  from public.security_reports r where r.id=p_report and p.id=r.portfolio_post_id and p.worker_id=r.reported_id
    and v_actor not in (r.reporter_id,r.reported_id) and p.removed_at is null and p.revision=p_expected
  returning p.id into v_id;
  if v_id is null then
    if exists(select 1 from public.security_reports r join public.worker_portfolio_posts p on p.id=r.portfolio_post_id
      where r.id=p_report and v_actor not in (r.reporter_id,r.reported_id)
        and p.removed_at is not null and p.revision=p_expected) then return; end if;
    raise exception 'portfolio_changed' using errcode='P0002';
  end if;
  perform public.security_record('portfolio_removed',v_id,btrim(p_reason),jsonb_build_object('report',p_report));
end;
$$;

revoke all on function public.portfolio_eligible(uuid),public.portfolio_visible(uuid,uuid),
  public.worker_portfolio(uuid),public.portfolio_can_publish(),public.portfolio_reserve_photo(uuid,uuid,uuid),
  public.portfolio_ready_photo(uuid,uuid,uuid),public.save_portfolio_post(uuid,uuid,uuid,text,text,uuid[]),
  public.retire_portfolio_photos(),public.delete_portfolio_post(uuid,uuid),public.portfolio_public_asset(uuid,uuid),
  public.portfolio_cleanup_batch(),public.portfolio_finish_cleanup(uuid[]),public.report_portfolio_post(uuid,uuid,text),
  public.admin_reported_portfolio(uuid),public.admin_portfolio_asset(uuid,uuid),public.admin_remove_portfolio(uuid,uuid,text)
from public,anon,authenticated,service_role;
grant execute on function public.worker_portfolio(uuid) to anon,authenticated;
grant execute on function public.portfolio_can_publish(),public.save_portfolio_post(uuid,uuid,uuid,text,text,uuid[]),
  public.delete_portfolio_post(uuid,uuid),public.report_portfolio_post(uuid,uuid,text),public.admin_reported_portfolio(uuid),
  public.admin_portfolio_asset(uuid,uuid),public.admin_remove_portfolio(uuid,uuid,text) to authenticated;
grant execute on function public.portfolio_reserve_photo(uuid,uuid,uuid),public.portfolio_ready_photo(uuid,uuid,uuid),
  public.portfolio_public_asset(uuid,uuid),public.portfolio_cleanup_batch(),public.portfolio_finish_cleanup(uuid[]) to service_role;
create or replace function public.admin_phase4_security_reports(p_status text,p_offset integer)
returns jsonb language sql stable security definer set search_path='' as $$
  with source as materialized (select public.admin_security_reports(p_status,p_offset) as data)
  select jsonb_set(data,'{reports}',coalesce((select jsonb_agg(report.item || jsonb_build_object(
      'revision',coalesce(extract(epoch from r.reviewed_at)::text,'initial'),'suspension_id',s.id,'portfolio_post_id',r.portfolio_post_id) order by report.ordinality)
    from jsonb_array_elements(data->'reports') with ordinality as report(item,ordinality)
    join public.security_reports r on r.id=(report.item->>'id')::uuid
    left join public.account_suspensions s on s.user_id=r.reported_id and s.lifted_at is null and (s.until_at is null or s.until_at>now())), '[]'::jsonb))
  from source;
$$;
create or replace function public.submit_security_report(p_id uuid,p_target uuid,p_request uuid,p_reason text,p_description text,p_evidence text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_id uuid;
begin
  if p_id is null or not coalesce(public.security_contact_scope(v_actor,p_target,p_request),false) then
    raise exception 'interaction_restricted' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor::text,302));
  select r.id into v_id from public.security_reports r where r.id=p_id and r.reporter_id=v_actor and r.reported_id=p_target
    and r.portfolio_post_id is null and r.request_id is not distinct from p_request;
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
    and r.portfolio_post_id is null and r.request_id is not distinct from p_request and r.reason=p_reason and r.status in ('received','reviewing','needs_info')) then
    raise exception 'report_duplicate' using errcode='P0001';
  end if;
  insert into public.security_reports(id,reporter_id,reported_id,request_id,reason,description,evidence_path)
    values(p_id,v_actor,p_target,p_request,p_reason,btrim(p_description),p_evidence);
  perform public.security_record('report_received',p_id);
  return p_id;
end;
$$;
commit;
