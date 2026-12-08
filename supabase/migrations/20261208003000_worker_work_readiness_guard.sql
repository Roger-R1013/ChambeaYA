begin;

-- Los campos del perfil profesional se evalúan sobre la fila recibida, incluso desde un trigger BEFORE.
create function public.security_professional_profile_complete_for_row(p_worker public.worker_profiles)
returns boolean language sql stable set search_path = '' as $$
  select p_worker.profession is not null and p_worker.description is not null
    and p_worker.experience_years is not null and p_worker.pricing_mode is not null
    and (p_worker.pricing_mode = 'quote' or p_worker.base_rate_bob is not null)
    and exists (
      select 1 from public.profiles p where p.id = p_worker.id
        and nullif(btrim(p.last_name), '') is not null and p.phone is not null
        and (exists (
          select 1 from storage.objects o
          where o.bucket_id = 'avatars' and split_part(o.name, '/', 1) = p_worker.id::text
            and right(p.avatar_url, length('/storage/v1/object/public/avatars/' || o.name))
              = '/storage/v1/object/public/avatars/' || o.name
        ) or exists (
          select 1 from public.worker_avatar_reviews a join storage.objects o
            on o.bucket_id = 'worker-photo-review' and o.name = a.storage_path
          where a.worker_id = p_worker.id and a.private_source and a.affirmed_at is not null and a.resolved_at is null
        ))
    ) and exists (
      select 1 from public.worker_categories wc join public.categories c on c.id = wc.category_id and c.is_active
      where wc.worker_id = p_worker.id
    );
$$;

create or replace function public.security_professional_profile_complete(p_worker uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.worker_profiles w where w.id = p_worker
      and public.security_professional_profile_complete_for_row(w)
  );
$$;

create function public.worker_work_zone_is_valid(p_zone_id text)
returns boolean language sql stable set search_path = '' as $$
  select p_zone_id is null or exists (select 1 from public.service_zones z where z.id = p_zone_id and z.is_active);
$$;

-- Al desactivar una zona se pierde la disponibilidad efectiva y se conservan los datos de cobertura.
create function public.worker_work_issue_for_row(p_worker public.worker_profiles)
returns text language sql stable set search_path = '' as $$
  select case
    when public.security_is_suspended(p_worker.id) then 'restricted'
    when p_worker.verification_status <> 'verified' then 'approval'
    when not public.security_professional_profile_complete_for_row(p_worker) or not exists (
      select 1 from public.profiles p where p.id = p_worker.id and p.avatar_url is not null
    ) then 'profile'
    when not exists (select 1 from public.worker_locations l where l.worker_id = p_worker.id) then 'location'
    when p_worker.service_radius_km is null or p_worker.service_radius_km not between 1 and 50
      or not public.worker_work_zone_is_valid(p_worker.service_zone_id) then 'coverage'
    else null
  end;
$$;

create or replace function public.worker_work_issue(p_worker uuid)
returns text language sql stable set search_path = '' as $$
  select public.worker_work_issue_for_row(w) from public.worker_profiles w where w.id = p_worker;
$$;

create or replace function public.security_worker_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_zone_changed boolean := new.service_zone_id is distinct from old.service_zone_id;
  v_radius_changed boolean := new.service_radius_km is distinct from old.service_radius_km;
  v_issue text;
begin
  if (new.availability_status = 'available'
      or (new.availability_status <> 'offline' and new.availability_status is distinct from old.availability_status)
      or v_zone_changed or v_radius_changed)
    and (new.verification_status <> 'verified' or public.security_is_suspended(new.id)) then
    raise exception 'professional_approval_required' using errcode = '42501';
  end if;

  if (v_zone_changed or v_radius_changed) and not public.worker_work_zone_is_valid(new.service_zone_id) then
    raise exception 'worker_work_zone_unknown' using errcode = '22023';
  end if;

  -- La RPC guarda primero el punto. Una escritura directa solo puede ajustar una cobertura con ubicación.
  if (v_radius_changed or (v_zone_changed and new.service_zone_id is not null))
    and not exists (select 1 from public.worker_locations l where l.worker_id = new.id) then
    raise exception 'worker_work_zone_required' using errcode = '22023';
  end if;

  if new.availability_status = 'available' then
    v_issue := public.worker_work_issue_for_row(new);
    if v_issue in ('location', 'coverage') then
      raise exception 'worker_work_zone_required' using errcode = '22023';
    end if;
    if v_issue is not null then
      raise exception 'professional_profile_incomplete' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create or replace trigger worker_profiles_security_gate
before update of availability_status, service_zone_id, service_radius_km, profession, description,
  experience_years, pricing_mode, base_rate_bob on public.worker_profiles
for each row execute function public.security_worker_gate();

revoke execute on function public.security_professional_profile_complete_for_row(public.worker_profiles),
  public.worker_work_zone_is_valid(text), public.worker_work_issue_for_row(public.worker_profiles),
  public.worker_work_issue(uuid) from public, anon, authenticated, service_role;

commit;
