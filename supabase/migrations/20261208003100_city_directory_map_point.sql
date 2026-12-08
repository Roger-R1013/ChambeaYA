-- El directorio de ciudad devuelve el mismo punto laboral aproximado que la búsqueda local.
begin;
create or replace function public.match_worker_directory(
  p_query text, p_category_id text, p_lat double precision, p_lng double precision,
  p_radius_km double precision, p_include_busy boolean, p_city_only boolean
)
returns table (
  id uuid, first_name text, last_initial text, avatar_url text, profession text,
  experience_years smallint, availability_status public.availability_status, is_verified boolean,
  category_ids text[], pricing_mode public.pricing_mode, base_rate_bob numeric, zone_name text,
  approx_lat double precision, approx_lng double precision, distance_km double precision
)
language plpgsql stable
set search_path = ''
as $$
declare
  v_has_origin boolean := not p_city_only and p_lat is not null and p_lng is not null;
  v_radius double precision := least(greatest(coalesce(p_radius_km, 15), 1), 50);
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
    left join public.worker_locations l on l.worker_id = w.id
      and (not v_has_origin
           or (l.lat between p_lat - v_dlat - 0.01 and p_lat + v_dlat + 0.01
               and l.lng between p_lng - v_dlng - 0.01 and p_lng + v_dlng + 0.01))
    left join lateral public.public_worker_point(w.id, l.lat, l.lng) pt on l.worker_id is not null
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
      and ((not p_city_only and l.worker_id is not null)
           or (p_city_only and exists (
             -- El catálogo original de zonas también contiene municipios vecinos.
             select 1 from public.worker_profiles wp
             join public.service_zones z on z.id = wp.service_zone_id and z.is_active
             where wp.id = w.id and z.id in (
               'centro', 'equipetrol', 'norte', 'noreste', 'noroeste', 'este', 'sureste',
               'sur', 'suroeste', 'oeste', 'plan_tres_mil', 'villa_primero_de_mayo', 'pampa_de_la_isla'
             )
           )))
  ) r
  where (v_pattern is null
         or public.search_normalize(concat_ws(' ', r.first_name, r.last_initial)) like v_pattern
         or public.search_normalize(r.profession) like v_pattern
         or public.search_normalize(r.description) like v_pattern
         or r.search_text like v_pattern)
    and (not v_has_origin or (r.distance_km <= v_radius and r.distance_km <= r.service_radius_km + 0.5));
end;
$$;
commit;
