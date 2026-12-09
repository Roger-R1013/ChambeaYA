begin;

-- La incertidumbre de un punto de seguimiento no es un radio de cobertura
-- ni el límite de precisión para confirmar la llegada (migración 0024).
alter table public.service_journey_fix
  drop constraint service_journey_fix_accuracy_check,
  add constraint service_journey_fix_accuracy_check check (accuracy between 0 and 5000);

create or replace function public.publish_service_position(
  p_request_id uuid, p_session_id uuid, p_lat double precision, p_lng double precision,
  p_accuracy double precision, p_captured_at timestamptz
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_fix public.service_journey_fix%rowtype;
begin
  perform public.lock_service_journey_request(p_request_id, true);
  perform 1 from public.worker_profiles w where w.id = auth.uid() for update;
  v_now := clock_timestamp();
  if p_lat is null or p_lng is null or p_accuracy is null or p_captured_at is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 or p_accuracy not between 0 and 5000
     or p_captured_at not between v_now - interval '45 seconds' and v_now + interval '5 seconds' then
    return false;
  end if;
  select f.* into v_fix from public.service_journey_fix f join public.service_journeys j using (request_id)
   where f.request_id = p_request_id and f.session_id = p_session_id and j.status = 'en_route' and j.lease_until > v_now;
  if not found then raise exception 'journey_ended' using errcode = 'P0001'; end if;
  if p_captured_at <= v_fix.captured_at or v_fix.received_at > v_now - interval '6 seconds' then return false; end if;

  update public.service_journey_fix set lat = p_lat, lng = p_lng, accuracy = p_accuracy,
    captured_at = p_captured_at, received_at = v_now where request_id = p_request_id;
  update public.service_journeys set last_fix_at = least(v_now, p_captured_at), updated_at = v_now,
    lease_until = v_now + interval '65 seconds' where request_id = p_request_id;
  return true;
end;
$$;

-- El nuevo cliente abre la sesión y publica la primera lectura en la misma
-- transacción. El contrato anterior conserva sus permisos y compatibilidad.
create function public.start_service_journey(
  p_request_id uuid, p_session_id uuid, p_lat double precision, p_lng double precision,
  p_accuracy double precision, p_captured_at timestamptz
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.start_service_journey(p_request_id, p_session_id);
  if not public.publish_service_position(p_request_id, p_session_id, p_lat, p_lng, p_accuracy, p_captured_at)
    and not exists (
      select 1 from public.service_journey_fix f where f.request_id = p_request_id and f.session_id = p_session_id
        and f.captured_at >= p_captured_at
    ) then
    raise exception 'journey_initial_fix_unavailable' using errcode = '22023';
  end if;
end;
$$;

revoke execute on function public.start_service_journey(uuid, uuid, double precision, double precision, double precision, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.start_service_journey(uuid, uuid, double precision, double precision, double precision, timestamptz)
  to authenticated;

notify pgrst, 'reload schema';
commit;
