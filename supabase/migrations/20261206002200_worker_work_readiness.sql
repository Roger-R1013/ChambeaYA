begin;

-- Un único criterio para el estado laboral, el directorio y las nuevas solicitudes.
create function public.worker_work_issue(p_worker uuid)
returns text
language sql stable set search_path = ''
as $$
  select case
    when public.security_is_suspended(w.id) then 'restricted'
    when w.verification_status <> 'verified' then 'approval'
    when not public.security_professional_profile_complete(w.id) or not exists (
      select 1 from public.profiles p where p.id = w.id and p.avatar_url is not null
    ) then 'profile'
    when not exists (select 1 from public.worker_locations l where l.worker_id = w.id) then 'location'
    when w.service_radius_km not between 1 and 50 then 'coverage'
    else null
  end
  from public.worker_profiles w where w.id = p_worker;
$$;

create or replace function public.security_worker_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_issue text;
begin
  if ((new.availability_status <> 'offline' and new.availability_status is distinct from old.availability_status)
      or new.service_zone_id is distinct from old.service_zone_id
      or new.service_radius_km is distinct from old.service_radius_km)
    and (new.verification_status <> 'verified' or public.security_is_suspended(new.id)) then
    raise exception 'professional_approval_required' using errcode = '42501';
  end if;
  if new.availability_status = 'available' then
    if new.verification_status <> 'verified' or public.security_is_suspended(new.id) then
      raise exception 'professional_approval_required' using errcode = '42501';
    end if;
    v_issue := public.worker_work_issue(new.id);
    if v_issue in ('location', 'coverage') then
      raise exception 'worker_work_zone_required' using errcode = '22023';
    end if;
    if v_issue is not null or new.profession is null or new.description is null or new.experience_years is null
      or new.pricing_mode is null or (new.pricing_mode <> 'quote' and new.base_rate_bob is null) then
      raise exception 'professional_profile_incomplete' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger worker_profiles_security_gate
before update of availability_status, service_zone_id, service_radius_km on public.worker_profiles
for each row execute function public.security_worker_gate();

-- Conserva el contrato público y la aproximación de coordenadas usada por las RPC de búsqueda.
create or replace view public.worker_directory_profiles as
select w.id, p.first_name, nullif(left(btrim(p.last_name), 1), '') || '.' as last_initial,
       p.avatar_url, w.profession, w.description, w.experience_years, w.service_radius_km,
       case when w.availability_status <> 'offline' and public.worker_work_issue(w.id) is not null
            then 'offline'::public.availability_status else w.availability_status end as availability_status,
       true as is_verified, w.pricing_mode, w.base_rate_bob, z.name as zone_name
from public.worker_profiles w
join public.profiles p on p.id = w.id and p.account_type = 'worker'
left join public.service_zones z on z.id = w.service_zone_id and z.is_active
where w.verification_status = 'verified' and not public.security_is_suspended(w.id)
  and w.profession is not null and w.description is not null and w.experience_years is not null;

create function public.my_worker_work_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'availability', w.availability_status,
    'issue', public.worker_work_issue(w.id),
    'radiusKm', w.service_radius_km,
    'zoneId', w.service_zone_id,
    'location', case when l.worker_id is not null then jsonb_build_object(
      'point', jsonb_build_object('lat', l.lat, 'lng', l.lng),
      'source', l.source, 'updatedAt', l.updated_at) end
  )
  from public.worker_profiles w left join public.worker_locations l on l.worker_id = w.id
  where w.id = auth.uid();
$$;

create function public.set_worker_availability(p_availability public.availability_status)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_worker public.worker_profiles%rowtype;
begin
  select * into v_worker from public.worker_profiles w where w.id = auth.uid() for update;
  if not found or v_worker.verification_status <> 'verified' or public.security_is_suspended(v_worker.id) then
    raise exception 'professional_approval_required' using errcode = '42501';
  end if;
  if p_availability is null then raise exception 'invalid_availability' using errcode = '22023'; end if;
  update public.worker_profiles set availability_status = p_availability where id = v_worker.id;
  return public.my_worker_work_settings();
end;
$$;

create function public.save_worker_work_zone(p_lat numeric, p_lng numeric, p_source public.location_source,
  p_radius_km smallint, p_zone_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_worker public.worker_profiles%rowtype; v_availability public.availability_status;
begin
  select * into v_worker from public.worker_profiles w where w.id = auth.uid() for update;
  if not found or v_worker.verification_status <> 'verified' or public.security_is_suspended(v_worker.id) then
    raise exception 'professional_approval_required' using errcode = '42501';
  end if;
  if p_lat is null or p_lng is null or p_source is null
     or p_lat not between -18.30 and -17.20 or p_lng not between -63.70 and -62.70 then
    raise exception 'invalid_location' using errcode = '22023';
  end if;
  if p_radius_km is null or p_radius_km not between 1 and 50 then
    raise exception 'worker_work_zone_required' using errcode = '22023';
  end if;
  if p_zone_id is not null and not exists (select 1 from public.service_zones z where z.id = p_zone_id and z.is_active) then
    raise exception 'worker_work_zone_unknown' using errcode = '22023';
  end if;

  -- Configurar una ubicación por primera vez no reactiva una disponibilidad anterior inválida.
  v_availability := v_worker.availability_status;
  if v_availability = 'available' and public.worker_work_issue(v_worker.id) is not null then
    v_availability := 'offline';
  end if;
  insert into public.worker_locations(worker_id, lat, lng, source)
  values (v_worker.id, round(p_lat / 0.005) * 0.005, round(p_lng / 0.005) * 0.005, p_source)
  on conflict (worker_id) do update set lat = excluded.lat, lng = excluded.lng, source = excluded.source;
  update public.worker_profiles set service_radius_km = p_radius_km, service_zone_id = p_zone_id,
    availability_status = v_availability where id = v_worker.id;
  return public.my_worker_work_settings();
end;
$$;

create function public.clear_worker_work_zone()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_worker public.worker_profiles%rowtype;
begin
  select * into v_worker from public.worker_profiles w where w.id = auth.uid() for update;
  if not found then raise exception 'professional_approval_required' using errcode = '42501'; end if;
  -- El titular conserva la posibilidad de retirar su punto, también si se suspende la cuenta.
  if v_worker.availability_status = 'available' then
    update public.worker_profiles set availability_status = 'offline' where id = v_worker.id;
  end if;
  delete from public.worker_locations where worker_id = v_worker.id;
  return public.my_worker_work_settings();
end;
$$;

-- Las escrituras de ubicación pasan por las operaciones que bloquean primero el perfil.
revoke insert, update, delete on public.worker_locations from authenticated;
revoke insert (worker_id, lat, lng, source), update (worker_id, lat, lng, source)
  on public.worker_locations from authenticated;

-- Protege también las nuevas solicitudes hechas desde un detalle ya abierto.
-- Las transiciones de solicitudes y contrataciones existentes conservan sus disparadores.
create function public.security_new_request_work_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not exists (
    select 1 from public.worker_profiles w where w.id = new.worker_id and w.availability_status = 'available'
      and w.verification_status = 'verified' and public.worker_work_issue(w.id) is null
  ) then
    raise exception 'service_request_worker_unavailable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger service_requests_work_readiness_gate before insert on public.service_requests
for each row execute function public.security_new_request_work_gate();

revoke execute on function public.worker_work_issue(uuid), public.security_new_request_work_gate(),
  public.my_worker_work_settings(), public.set_worker_availability(public.availability_status),
  public.save_worker_work_zone(numeric,numeric,public.location_source,smallint,text), public.clear_worker_work_zone()
  from public, anon, authenticated, service_role;
grant execute on function public.my_worker_work_settings(), public.set_worker_availability(public.availability_status),
  public.save_worker_work_zone(numeric,numeric,public.location_source,smallint,text), public.clear_worker_work_zone() to authenticated;

commit;
