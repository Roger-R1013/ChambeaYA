begin;

-- La huella identifica el envío original aunque cambien las ofertas o el recorrido.
-- Una fila sin huella cierra un intento descartado e impide que llegue tarde.
create table public.service_request_attempts (
  id uuid primary key,
  client_id uuid not null references public.profiles(id) on delete cascade,
  payload_fingerprint bytea
);
create index service_request_attempts_client_idx on public.service_request_attempts (client_id);
alter table public.service_request_attempts enable row level security;
revoke all on public.service_request_attempts from public, anon, authenticated, service_role;

alter function public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric, double precision, double precision)
  rename to create_service_request_with_destination;
revoke execute on function public.create_service_request_with_destination(uuid, uuid, text, text, date, time, text, text, numeric, double precision, double precision)
  from public, anon, authenticated, service_role;

create function public.create_service_request(
  p_request_id uuid, p_worker_id uuid, p_category_id text, p_description text,
  p_requested_date date, p_requested_time time, p_address text, p_reference text, p_budget_bob numeric,
  p_destination_lat double precision, p_destination_lng double precision
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_client uuid := auth.uid();
  v_attempt public.service_request_attempts%rowtype;
  v_fingerprint bytea;
  v_created uuid;
begin
  if not exists (select 1 from public.profiles p where p.id = v_client and p.account_type = 'client') then
    raise exception 'client_only' using errcode = '42501';
  end if;
  if p_request_id is null or p_worker_id is null or p_worker_id = v_client then
    raise exception 'service_request_invalid_worker' using errcode = '22023';
  end if;

  -- Normaliza como la RPC que guarda los datos. La huella queda fuera de la API.
  v_fingerprint := sha256(convert_to(jsonb_build_array(
    p_worker_id, p_category_id, btrim(p_description, E' \r\n\t'), p_requested_date, p_requested_time::time(0),
    btrim(p_address, E' \r\n\t'), nullif(btrim(p_reference, E' \r\n\t'), ''),
    trim_scale(p_budget_bob), p_destination_lat, p_destination_lng
  )::text, 'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 323));
  select a.* into v_attempt from public.service_request_attempts a where a.id = p_request_id;
  if found then
    if v_attempt.client_id <> v_client then
      raise exception 'service_request_unavailable' using errcode = 'P0002';
    end if;
    if v_attempt.payload_fingerprint is null then
      raise exception 'service_request_attempt_closed' using errcode = 'P0001';
    end if;
    if v_attempt.payload_fingerprint <> v_fingerprint then
      raise exception 'service_request_attempt_changed' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.service_requests r where r.id = p_request_id
      and r.client_id = v_client and r.worker_id = p_worker_id) then
      raise exception 'service_request_attempt_closed' using errcode = 'P0001';
    end if;
    return p_request_id;
  end if;

  -- Las solicitudes anteriores se consultan por su UUID. No se inventa su huella.
  if exists (select 1 from public.service_requests r where r.id = p_request_id and r.client_id = v_client) then
    raise exception 'service_request_attempt_changed' using errcode = 'P0001';
  end if;
  insert into public.service_request_attempts (id, client_id, payload_fingerprint)
    values (p_request_id, v_client, v_fingerprint);
  v_created := public.create_service_request_with_destination(p_request_id, p_worker_id, p_category_id,
    p_description, p_requested_date, p_requested_time, p_address, p_reference, p_budget_bob,
    p_destination_lat, p_destination_lng);
  return v_created;
end;
$$;

-- Conserva la recuperación de una solicitud de la versión sin mapa. Esta firma
-- no puede registrar una solicitud nueva al carecer de un destino confirmado.
create or replace function public.create_service_request(
  p_request_id uuid, p_worker_id uuid, p_category_id text, p_description text,
  p_requested_date date, p_requested_time time, p_address text, p_reference text, p_budget_bob numeric
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_client uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles p where p.id = v_client and p.account_type = 'client') then
    raise exception 'client_only' using errcode = '42501';
  end if;
  if p_request_id is null or p_worker_id is null or p_worker_id = v_client then
    raise exception 'service_request_invalid_worker' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 323));
  if exists (select 1 from public.service_requests r where r.id = p_request_id
              and r.client_id = v_client and r.worker_id = p_worker_id) then
    return p_request_id;
  end if;
  raise exception 'service_request_destination_required' using errcode = '22023';
end;
$$;

create function public.discard_service_request_attempt(p_request_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare v_client uuid := auth.uid(); v_owner uuid;
begin
  if p_request_id is null or not exists (
    select 1 from public.profiles p where p.id = v_client and p.account_type = 'client'
  ) then
    raise exception 'client_only' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 323));
  select r.client_id into v_owner from public.service_requests r where r.id = p_request_id;
  if found then
    if v_owner <> v_client then raise exception 'service_request_unavailable' using errcode = 'P0002'; end if;
    return 'registered';
  end if;
  select a.client_id into v_owner from public.service_request_attempts a where a.id = p_request_id;
  if found then
    if v_owner <> v_client then raise exception 'service_request_unavailable' using errcode = 'P0002'; end if;
  else
    insert into public.service_request_attempts (id, client_id) values (p_request_id, v_client);
  end if;
  return 'closed';
end;
$$;

create function public.require_service_journey_arrival(p_request_id uuid, p_session_id uuid, p_now timestamptz)
returns void language plpgsql stable set search_path = ''
as $$
declare
  -- Los límites de llegada se administran aquí. El seguimiento general conserva los suyos.
  v_radius_m constant double precision := 100;
  v_accuracy_m constant double precision := 50;
  v_max_age constant interval := interval '45 seconds';
  v_destination public.service_request_addresses%rowtype;
  v_fix public.service_journey_fix%rowtype;
begin
  select a.* into v_destination from public.service_request_addresses a where a.request_id = p_request_id;
  if not found or v_destination.destination_lat is null or v_destination.destination_lng is null then
    raise exception 'journey_destination_required' using errcode = '22023';
  end if;
  if p_session_id is null or not exists (
    select 1 from public.service_journeys j where j.request_id = p_request_id
      and j.status = 'en_route' and j.lease_until > p_now and j.started_at is not null
  ) then
    raise exception 'journey_arrival_session_required' using errcode = 'P0001';
  end if;
  select f.* into v_fix from public.service_journey_fix f
    where f.request_id = p_request_id and f.session_id = p_session_id;
  if not found then raise exception 'journey_arrival_session_required' using errcode = 'P0001'; end if;
  if v_fix.captured_at is null or v_fix.received_at is null
    or v_fix.captured_at not between p_now - v_max_age and p_now
    or v_fix.received_at not between p_now - v_max_age and p_now then
    raise exception 'journey_arrival_fix_stale' using errcode = 'P0001';
  end if;
  if v_fix.lat is null or v_fix.lat not between -90 and 90
    or v_fix.lng is null or v_fix.lng not between -180 and 180
    or v_fix.accuracy is null or v_fix.accuracy not between 0 and v_accuracy_m then
    raise exception 'journey_arrival_low_accuracy' using errcode = '22023';
  end if;
  if public.haversine_km(v_fix.lat, v_fix.lng, v_destination.destination_lat, v_destination.destination_lng) * 1000 > v_radius_m then
    raise exception 'journey_arrival_outside_radius' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.finish_service_journey(p_request_id uuid, p_action text, p_session_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.service_requests%rowtype := public.lock_service_journey_request(p_request_id, true);
  v_journey public.service_journeys%rowtype;
  v_next public.service_journey_status;
  v_now timestamptz := clock_timestamp();
begin
  if p_action is null or p_action not in ('pause', 'arrive', 'cancel') then
    raise exception 'journey_unavailable' using errcode = '22023';
  end if;
  select j.* into v_journey from public.service_journeys j where j.request_id = p_request_id;
  if v_journey.status in ('arrived', 'cancelled') then raise exception 'journey_ended' using errcode = 'P0001'; end if;
  if p_action = 'arrive' then
    perform public.require_service_journey_arrival(v_request.id, p_session_id, v_now);
  else
    if p_session_id is not null and not exists (
      select 1 from public.service_journey_fix where request_id = p_request_id and session_id = p_session_id
    ) then raise exception 'journey_ended' using errcode = 'P0001'; end if;
    if p_action = 'pause' and v_journey.started_at is null then raise exception 'journey_unavailable' using errcode = 'P0001'; end if;
  end if;

  v_next := case p_action when 'arrive' then 'arrived' when 'cancel' then 'cancelled' else 'paused' end;
  insert into public.service_journeys (request_id, worker_id, status, ended_at, updated_at)
    values (p_request_id, v_request.worker_id, v_next, v_now, v_now)
    on conflict (request_id) do update set status = excluded.status, lease_until = null,
      ended_at = excluded.ended_at, updated_at = excluded.updated_at;
  delete from public.service_journey_fix where request_id = p_request_id;
  if p_action = 'arrive' then
    perform public.security_record('service_arrival_confirmed', v_request.id);
  end if;
end;
$$;

revoke execute on function public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric, double precision, double precision),
  public.discard_service_request_attempt(uuid), public.require_service_journey_arrival(uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric, double precision, double precision),
  public.discard_service_request_attempt(uuid) to authenticated;

commit;
