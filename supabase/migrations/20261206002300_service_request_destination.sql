begin;

-- Distingue el destino ofrecido en la solicitud de los puntos agregados por el flujo histórico.
alter table public.service_requests add column destination_confirmed_at timestamptz;

create function public.require_service_destination_coverage(
  p_worker_id uuid, p_lat double precision, p_lng double precision, p_require_available boolean
)
returns void language plpgsql stable set search_path = ''
as $$
declare v_radius smallint; v_distance double precision;
begin
  if p_lat is null or p_lng is null then
    raise exception 'service_request_destination_required' using errcode = '22023';
  end if;
  if p_lat not between -18.3 and -17.2 or p_lng not between -63.7 and -62.7 then
    raise exception 'journey_invalid_destination' using errcode = '22023';
  end if;

  -- Usa el mismo punto redondeado y desplazado del directorio. La comprobación no
  -- expone el punto de trabajo ni permite deducir uno más preciso que el público.
  select w.service_radius_km, round(public.haversine_km(p_lat, p_lng, pt.lat, pt.lng)::numeric, 1)
    into v_radius, v_distance
  from public.worker_profiles w
  join public.worker_locations l on l.worker_id = w.id
  cross join lateral public.public_worker_point(w.id, l.lat, l.lng) pt
  where w.id = p_worker_id and w.verification_status = 'verified'
    and (not p_require_available or w.availability_status = 'available')
    and public.worker_work_issue(w.id) is null;
  if not found or v_distance is null then
    raise exception 'service_request_worker_unavailable' using errcode = 'P0001';
  end if;
  if v_distance > v_radius + 0.5 then
    raise exception 'service_request_outside_coverage' using errcode = '22023';
  end if;
end;
$$;

create function public.check_service_request_coverage(p_worker_id uuid, p_lat double precision, p_lng double precision)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare v_client uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles p where p.id = v_client and p.account_type = 'client') then
    raise exception 'client_only' using errcode = '42501';
  end if;
  if public.security_is_suspended(v_client) or exists (
    select 1 from public.user_blocks b
    where (b.blocker = v_client and b.blocked = p_worker_id) or (b.blocker = p_worker_id and b.blocked = v_client)
  ) then
    raise exception 'interaction_restricted' using errcode = '42501';
  end if;
  perform public.require_service_destination_coverage(p_worker_id, p_lat, p_lng, true);
  return true;
end;
$$;

-- Reutiliza las validaciones de fecha, especialidad, presupuesto e idempotencia y
-- la creación de oferta de la RPC histórica, sin dejar una entrada pública que omita el punto.
alter function public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric)
  rename to create_service_request_base;
revoke execute on function public.create_service_request_base(uuid, uuid, text, text, date, time, text, text, numeric)
  from public, anon, authenticated, service_role;

create function public.create_service_request(
  p_request_id uuid, p_worker_id uuid, p_category_id text, p_description text,
  p_requested_date date, p_requested_time time, p_address text, p_reference text, p_budget_bob numeric,
  p_destination_lat double precision, p_destination_lng double precision
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_client uuid := auth.uid(); v_request uuid;
begin
  if not exists (select 1 from public.profiles p where p.id = v_client and p.account_type = 'client') then
    raise exception 'client_only' using errcode = '42501';
  end if;
  if p_request_id is null or p_worker_id is null or p_worker_id = v_client then
    raise exception 'service_request_invalid_worker' using errcode = '22023';
  end if;
  -- Serializa reintentos de un mismo envío antes de volver a validar disponibilidad.
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 323));
  if exists (select 1 from public.service_requests r where r.id = p_request_id
              and r.client_id = v_client and r.worker_id = p_worker_id) then
    return p_request_id;
  end if;

  -- El editor profesional toma un bloqueo exclusivo sobre esta misma fila.
  perform public.security_pair_lock(v_client, p_worker_id);
  perform 1 from public.worker_profiles w where w.id = p_worker_id for share;
  perform public.check_service_request_coverage(p_worker_id, p_destination_lat, p_destination_lng);
  v_request := public.create_service_request_base(p_request_id, p_worker_id, p_category_id, p_description,
    p_requested_date, p_requested_time, p_address, p_reference, p_budget_bob);
  update public.service_request_addresses
    set destination_lat = p_destination_lat, destination_lng = p_destination_lng
    where request_id = v_request and destination_lat is null and destination_lng is null;
  if not found then raise exception 'service_request_unavailable' using errcode = 'P0002'; end if;
  update public.service_requests set destination_confirmed_at = clock_timestamp() where id = v_request;
  return v_request;
end;
$$;

-- El contrato anterior todavía reconoce un envío ya registrado. Una solicitud
-- nueva requiere las coordenadas que confirma el formulario actualizado.
create function public.create_service_request(
  p_request_id uuid, p_worker_id uuid, p_category_id text, p_description text,
  p_requested_date date, p_requested_time time, p_address text, p_reference text, p_budget_bob numeric
)
returns uuid language sql security definer set search_path = ''
as $$
  select public.create_service_request(p_request_id, p_worker_id, p_category_id, p_description,
    p_requested_date, p_requested_time, p_address, p_reference, p_budget_bob, null, null);
$$;

create function public.security_accept_service_destination()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_lat double precision; v_lng double precision;
begin
  if new.status = 'accepted' and old.status in ('pending', 'negotiating')
     and old.destination_confirmed_at is not null then
    perform 1 from public.worker_profiles w where w.id = old.worker_id for share;
    select a.destination_lat, a.destination_lng into v_lat, v_lng
      from public.service_request_addresses a where a.request_id = old.id;
    -- Puede cerrar un acuerdo pendiente aunque esté ocupado. Se comprueba la
    -- cobertura actual solo antes de que el acuerdo se vuelva vinculante.
    perform public.require_service_destination_coverage(old.worker_id, v_lat, v_lng, false);
  end if;
  return new;
end;
$$;
-- Se ejecuta después de la comprobación de participantes y restricciones de 0019.
create trigger service_requests_verify_destination before update of status on public.service_requests
for each row execute function public.security_accept_service_destination();

create or replace function public.set_service_destination(p_request_id uuid, p_lat double precision, p_lng double precision, p_reference text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.service_requests%rowtype := public.lock_service_journey_request(p_request_id, false);
  v_reference text := nullif(btrim(p_reference, E' \t\r\n'), '');
begin
  if v_request.destination_confirmed_at is not null then
    raise exception 'journey_destination_agreed' using errcode = 'P0001';
  end if;
  if p_lat is null or p_lng is null or p_lat not between -18.3 and -17.2
     or p_lng not between -63.7 and -62.7 or char_length(v_reference) > 300 then
    raise exception 'journey_invalid_destination' using errcode = '22023';
  end if;
  if exists (select 1 from public.service_journeys where request_id = p_request_id and status <> 'waiting') then
    raise exception 'journey_destination_locked' using errcode = 'P0001';
  end if;
  update public.service_request_addresses set destination_lat = p_lat, destination_lng = p_lng,
    reference = v_reference where request_id = p_request_id;
  if not found then raise exception 'journey_unavailable' using errcode = 'P0002'; end if;
  insert into public.service_journeys (request_id, worker_id) values (p_request_id, v_request.worker_id)
    on conflict (request_id) do update set updated_at = clock_timestamp();
end;
$$;

create or replace function public.get_service_journey(p_request_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'worker_id', r.worker_id, 'worker_name', r.worker_name, 'category_name', r.category_name,
    'status', case when j.status = 'en_route' and j.lease_until <= statement_timestamp() then 'paused'::public.service_journey_status
                   else coalesce(j.status, 'waiting'::public.service_journey_status) end,
    'started_at', j.started_at, 'last_fix_at', j.last_fix_at, 'lease_until', j.lease_until,
    'server_time', statement_timestamp(), 'destination_confirmed_at', r.destination_confirmed_at,
    'destination', case when a.request_id is not null and (j.status is distinct from 'cancelled' or r.client_id = auth.uid())
      then jsonb_build_object('lat', a.destination_lat, 'lng', a.destination_lng, 'address', a.address, 'reference', a.reference) end,
    'position', case when j.status = 'en_route' and j.lease_until > statement_timestamp() and f.captured_at is not null
      then jsonb_build_object('lat', f.lat, 'lng', f.lng, 'accuracy', f.accuracy) end
  )
  from public.service_requests r
  left join public.service_request_addresses a on a.request_id = r.id
  left join public.service_journeys j on j.request_id = r.id
  left join public.service_journey_fix f on f.request_id = r.id
  where r.id = p_request_id and r.status = 'accepted' and auth.uid() in (r.client_id, r.worker_id);
$$;

revoke execute on function public.require_service_destination_coverage(uuid, double precision, double precision, boolean),
  public.security_accept_service_destination(), public.check_service_request_coverage(uuid, double precision, double precision),
  public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric),
  public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric, double precision, double precision)
  from public, anon, authenticated, service_role;
grant execute on function public.check_service_request_coverage(uuid, double precision, double precision),
  public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric),
  public.create_service_request(uuid, uuid, text, text, date, time, text, text, numeric, double precision, double precision)
  to authenticated;

commit;
