-- 0014: finalización confirmada por el cliente y una reseña por servicio completado.
begin;

alter table public.service_requests
  add column completed_at timestamptz,
  add constraint service_requests_completion_requires_agreement
    check (completed_at is null or status = 'accepted'),
  add constraint service_requests_review_participants_key unique (id, client_id, worker_id);

create index service_requests_completed_worker_idx on public.service_requests (worker_id)
  where completed_at is not null;

create table public.worker_reviews (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  client_id uuid not null,
  worker_id uuid not null,
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(comment) between 1 and 1000),
  author_initial text check (char_length(author_initial) = 1),
  created_at timestamptz not null default now(),
  check (client_id <> worker_id),
  foreign key (request_id, client_id, worker_id)
    references public.service_requests (id, client_id, worker_id) on delete cascade
);

create index worker_reviews_recent_idx on public.worker_reviews (worker_id, created_at desc, id desc);

alter table public.worker_reviews enable row level security;
revoke all on public.worker_reviews from public, anon, authenticated, service_role;
grant select (request_id) on public.worker_reviews to authenticated;
create policy "worker_reviews: clients can check their own review" on public.worker_reviews
  for select to authenticated using (client_id = (select auth.uid()));

create function public.complete_service_request(p_request_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  -- Usa el mismo bloqueo del registro principal que las operaciones de GPS existentes.
  v_request public.service_requests%rowtype := public.lock_service_journey_request(p_request_id, false);
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.account_type = 'client') then
    raise exception 'service_completion_denied' using errcode = '42501';
  end if;

  if v_request.completed_at is not null then return; end if;
  if not exists (select 1 from public.service_journeys j
                 where j.request_id = v_request.id and j.worker_id = v_request.worker_id and j.status = 'arrived') then
    raise exception 'service_completion_requires_arrival' using errcode = 'P0001';
  end if;

  update public.service_requests
  set completed_at = clock_timestamp(), updated_at = clock_timestamp(), revision = revision + 1
  where id = v_request.id;
end;
$$;

create function public.submit_worker_review(p_request_id uuid, p_rating numeric, p_comment text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_request public.service_requests%rowtype := public.lock_service_journey_request(p_request_id, false);
  v_comment text := nullif(btrim(p_comment, E' \t\r\n'), '');
  v_initial text;
begin
  select nullif(left(btrim(p.first_name), 1), '') into v_initial
  from public.profiles p where p.id = auth.uid() and p.account_type = 'client';
  if not found or v_request.completed_at is null then
    raise exception 'worker_review_ineligible' using errcode = '42501';
  end if;
  if p_rating is null or p_rating not between 1 and 5 or p_rating <> trunc(p_rating)
     or char_length(p_comment) > 1000 then
    raise exception 'worker_review_invalid' using errcode = '22023';
  end if;

  insert into public.worker_reviews (request_id, client_id, worker_id, rating, comment, author_initial)
  values (v_request.id, v_request.client_id, v_request.worker_id, p_rating::smallint, v_comment, v_initial)
  on conflict (request_id) do nothing;
  if not found then raise exception 'worker_review_exists' using errcode = '23505'; end if;
end;
$$;

-- El detalle de la solicitud mantiene SECURITY INVOKER. Las políticas RLS del participante
-- siguen vigentes en cada tabla privada. Solo el cliente contratante ve el estado de la reseña.
create or replace function public.get_service_request(p_request_id uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select to_jsonb(r) || jsonb_build_object(
    'offers', coalesce((select jsonb_agg(o order by o.revision desc)
                         from public.service_request_offers o where o.request_id = r.id), '[]'::jsonb),
    'location', (select jsonb_build_object('address', a.address, 'reference', a.reference)
                  from public.service_request_addresses a where a.request_id = r.id),
    'journey_status', j.status,
    'review_submitted', case when r.completed_at is not null and r.client_id = (select auth.uid())
      then exists (select 1 from public.worker_reviews v where v.request_id = r.id) end,
    'worker_avatar_url', case when r.completed_at is not null and r.client_id = (select auth.uid())
      then (select w.avatar_url from public.get_public_worker(r.worker_id) w) end
  )
  from public.service_requests r left join public.service_journeys j on j.request_id = r.id
  where r.id = p_request_id;
$$;

create function public.get_worker_reputation(p_worker_ids uuid[])
returns table (
  worker_id uuid, completed_services bigint, rating_count bigint, average_rating numeric, positive_percent numeric
)
language sql stable security definer
set search_path = ''
as $$
  with visible_workers as materialized (
    select w.id from public.worker_directory_profiles w
    where w.id = any (coalesce(p_worker_ids[1:100], '{}'::uuid[]))
  ), completions as (
    select r.worker_id, count(*) as total
    from public.service_requests r join visible_workers w on w.id = r.worker_id
    where r.completed_at is not null
    group by r.worker_id
  ), ratings as (
    select v.worker_id, count(*) as total, round(avg(v.rating), 1) as average,
           round(100.0 * count(*) filter (where v.rating >= 4) / count(*), 1) as positive
    from public.worker_reviews v join visible_workers w on w.id = v.worker_id
    group by v.worker_id
  )
  select w.id, coalesce(c.total, 0), coalesce(v.total, 0), v.average, v.positive
  from visible_workers w
  left join completions c on c.worker_id = w.id
  left join ratings v on v.worker_id = w.id;
$$;

create function public.get_public_worker_reviews(
  p_worker_id uuid, p_before_at timestamptz default null, p_before_id uuid default null
)
returns table (id uuid, rating smallint, comment text, author_initial text, created_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select v.id, v.rating, v.comment, v.author_initial, v.created_at
  from public.worker_reviews v join public.worker_directory_profiles w on w.id = v.worker_id
  where v.worker_id = p_worker_id
    and ((p_before_at is null and p_before_id is null) or (v.created_at, v.id) < (p_before_at, p_before_id))
  order by v.created_at desc, v.id desc
  limit 11;
$$;

revoke execute on function public.complete_service_request(uuid), public.submit_worker_review(uuid, numeric, text),
  public.get_worker_reputation(uuid[]), public.get_public_worker_reviews(uuid, timestamptz, uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.complete_service_request(uuid), public.submit_worker_review(uuid, numeric, text)
  to authenticated;
grant execute on function public.get_worker_reputation(uuid[]), public.get_public_worker_reviews(uuid, timestamptz, uuid)
  to anon, authenticated;

commit;
