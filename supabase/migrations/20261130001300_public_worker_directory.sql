-- 0013: acceso anónimo a los contratos existentes del directorio profesional.
begin;

create view public.worker_directory_profiles as
select w.id, p.first_name, nullif(left(btrim(p.last_name), 1), '') || '.' as last_initial,
       p.avatar_url, w.profession, w.description, w.experience_years, w.service_radius_km,
       w.availability_status, (w.verification_status = 'verified') as is_verified,
       w.pricing_mode, w.base_rate_bob, z.name as zone_name
from public.worker_profiles w
join public.profiles p on p.id = w.id and p.account_type = 'worker'
left join public.service_zones z on z.id = w.service_zone_id and z.is_active
where w.verification_status <> 'rejected'
  and w.profession is not null and w.description is not null and w.experience_years is not null;

-- Proyección interna utilizada únicamente por las siguientes RPC y las de reputación.
revoke all on public.worker_directory_profiles from public, anon, authenticated, service_role;

create or replace function public.search_workers(
  p_query text default null,
  p_category_id text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km double precision default 15,
  p_limit integer default 50,
  p_include_busy boolean default false
)
returns table (
  id uuid, first_name text, last_initial text, avatar_url text, profession text,
  experience_years smallint, availability_status public.availability_status, is_verified boolean,
  category_ids text[], pricing_mode public.pricing_mode, base_rate_bob numeric, zone_name text,
  approx_lat double precision, approx_lng double precision, distance_km double precision
)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_has_origin boolean := p_lat is not null and p_lng is not null;
  v_radius double precision := least(greatest(coalesce(p_radius_km, 15), 1), 50);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_query text := nullif(btrim(left(public.search_normalize(p_query), 60)), '');
  v_pattern text;
  v_dlat double precision;
  v_dlng double precision;
begin
  if v_has_origin and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  if v_query is not null then
    v_pattern := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  if v_has_origin then
    v_dlat := v_radius / 111.0;
    v_dlng := v_radius / (111.0 * greatest(cos(radians(p_lat)), 0.01));
  end if;

  return query
  select r.id, r.first_name, r.last_initial, r.avatar_url, r.profession, r.experience_years,
         r.availability_status, r.is_verified, r.category_ids, r.pricing_mode, r.base_rate_bob,
         r.zone_name, r.approx_lat, r.approx_lng, r.distance_km
  from (
    select w.*, cats.ids as category_ids, cats.search_text, pt.lat as approx_lat, pt.lng as approx_lng,
           case when v_has_origin
                then round(public.haversine_km(p_lat, p_lng, pt.lat, pt.lng)::numeric, 1)::double precision
           end as distance_km
    from public.worker_directory_profiles w
    join public.worker_locations l on l.worker_id = w.id
    cross join lateral public.public_worker_point(w.id, l.lat, l.lng) pt
    cross join lateral (
      select array_agg(wc.category_id order by wc.category_id) as ids,
             string_agg(public.search_normalize(c.name), ' ') as search_text
      from public.worker_categories wc
      join public.categories c on c.id = wc.category_id and c.is_active
      where wc.worker_id = w.id
    ) cats
    where (w.availability_status = 'available'
           or (coalesce(p_include_busy, false) and w.availability_status = 'busy'))
      and cats.ids is not null
      and (p_category_id is null or p_category_id = any (cats.ids))
      and (not v_has_origin
           or (l.lat between p_lat - v_dlat - 0.01 and p_lat + v_dlat + 0.01
               and l.lng between p_lng - v_dlng - 0.01 and p_lng + v_dlng + 0.01))
  ) r
  where (v_pattern is null
         or public.search_normalize(concat_ws(' ', r.first_name, r.last_initial)) like v_pattern
         or public.search_normalize(r.profession) like v_pattern
         or public.search_normalize(r.description) like v_pattern
         or r.search_text like v_pattern)
    and (not v_has_origin or (r.distance_km <= v_radius and r.distance_km <= r.service_radius_km + 0.5))
  order by r.distance_km asc nulls last, r.is_verified desc, r.first_name, r.id
  limit v_limit;
end;
$$;

create or replace function public.get_public_worker(
  p_worker_id uuid,
  p_lat double precision default null,
  p_lng double precision default null
)
returns table (
  id uuid, first_name text, last_initial text, avatar_url text, profession text, description text,
  experience_years smallint, service_radius_km smallint, availability_status public.availability_status,
  is_verified boolean, category_ids text[], pricing_mode public.pricing_mode, base_rate_bob numeric,
  zone_name text, approx_lat double precision, approx_lng double precision, distance_km double precision
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_lat is not null and p_lng is not null
     and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  return query
  select w.id, w.first_name, w.last_initial, w.avatar_url, w.profession, w.description,
         w.experience_years, w.service_radius_km, w.availability_status, w.is_verified,
         coalesce((select array_agg(wc.category_id order by wc.category_id)
                   from public.worker_categories wc
                   join public.categories c on c.id = wc.category_id and c.is_active
                   where wc.worker_id = w.id), '{}'),
         w.pricing_mode, w.base_rate_bob, w.zone_name, pt.lat, pt.lng,
         case when pt.lat is not null and p_lat is not null and p_lng is not null
              then round(public.haversine_km(p_lat, p_lng, pt.lat, pt.lng)::numeric, 1)::double precision
         end
  from public.worker_directory_profiles w
  left join public.worker_locations l on l.worker_id = w.id and w.availability_status in ('available', 'busy')
  left join lateral public.public_worker_point(w.id, l.lat, l.lng) pt on l.worker_id is not null
  where w.id = p_worker_id;
end;
$$;

revoke execute on function public.search_workers(text, text, double precision, double precision, double precision, integer, boolean),
  public.get_public_worker(uuid, double precision, double precision) from public;
grant execute on function public.search_workers(text, text, double precision, double precision, double precision, integer, boolean),
  public.get_public_worker(uuid, double precision, double precision) to anon, authenticated;

commit;
