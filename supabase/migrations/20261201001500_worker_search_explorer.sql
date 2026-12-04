-- 0015: criterios de búsqueda compartidos en el directorio, conteos exactos por área y páginas ordenadas.
begin;

create function public.match_worker_directory(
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
    left join public.worker_locations l on l.worker_id = w.id and not p_city_only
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

-- Mantiene el contrato existente, incluido el orden, los límites y los permisos.
create or replace function public.search_workers(
  p_query text default null, p_category_id text default null,
  p_lat double precision default null, p_lng double precision default null,
  p_radius_km double precision default 15, p_limit integer default 50, p_include_busy boolean default false
)
returns table (
  id uuid, first_name text, last_initial text, avatar_url text, profession text,
  experience_years smallint, availability_status public.availability_status, is_verified boolean,
  category_ids text[], pricing_mode public.pricing_mode, base_rate_bob numeric, zone_name text,
  approx_lat double precision, approx_lng double precision, distance_km double precision
)
language sql stable security definer
set search_path = ''
as $$
  select m.*
  from public.match_worker_directory(p_query, p_category_id, p_lat, p_lng, p_radius_km, p_include_busy, false) m
  order by m.distance_km asc nulls last, m.is_verified desc, m.first_name, m.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;

-- Reutiliza el mismo cálculo agregado para la reputación pública y la clasificación del directorio.
create function public.worker_directory_reputation(p_worker_ids uuid[])
returns table (
  worker_id uuid, completed_services bigint, rating_count bigint, average_rating numeric, positive_percent numeric
)
language sql stable
set search_path = ''
as $$
  with visible_workers as materialized (
    select w.id from public.worker_directory_profiles w
    where w.id = any (p_worker_ids)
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

create or replace function public.get_worker_reputation(p_worker_ids uuid[])
returns table (
  worker_id uuid, completed_services bigint, rating_count bigint, average_rating numeric, positive_percent numeric
)
language sql stable security definer
set search_path = ''
as $$
  select * from public.worker_directory_reputation(p_worker_ids[1:100]);
$$;

create function public.browse_worker_directory(
  p_query text default null, p_category_id text default null,
  p_lat double precision default null, p_lng double precision default null,
  p_radius_km double precision default 15, p_city_only boolean default false,
  p_offset integer default 0
)
returns table (workers jsonb, category_counts jsonb, total bigint)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_city boolean := coalesce(p_city_only, false);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if not v_city and (p_lat is null or p_lng is null) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  return query
  with eligible as materialized (
    select * from public.match_worker_directory(
      p_query, case when v_city or v_offset > 0 then p_category_id end,
      p_lat, p_lng, p_radius_km, not v_city, v_city
    )
  ), matching as materialized (
    select e.* from eligible e where p_category_id is null or p_category_id = any (e.category_ids)
  ), ranked as (
    select m.*, rep.completed_services, rep.rating_count, rep.average_rating, rep.positive_percent,
           row_number() over (order by
             (m.availability_status = 'available') desc, (rep.rating_count > 0) desc,
             -- Límite inferior de Wilson (95 %) para la proporción observada de calificaciones positivas.
             (share.p + 1.96 ^ 2 / (2 * n.ratings)
               - 1.96 * sqrt((share.p * (1 - share.p) + 1.96 ^ 2 / (4 * n.ratings)) / n.ratings))
               / (1 + 1.96 ^ 2 / n.ratings) desc nulls last,
             rep.average_rating desc nulls last, rep.completed_services desc, rep.rating_count desc,
             m.distance_km asc nulls last, m.id asc
           ) as position
    from matching m
    join public.worker_directory_reputation(array(select candidate.id from matching candidate)) rep on rep.worker_id = m.id
    cross join lateral (select nullif(rep.rating_count::numeric, 0) as ratings) n
    cross join lateral (select rep.positive_percent / 100 as p) share
  ), page as (
    select * from ranked order by position offset v_offset limit 30
  )
  select coalesce((select jsonb_agg(to_jsonb(p) - 'position' order by p.position) from page p), '[]'::jsonb),
         case when not v_city and v_offset = 0 then coalesce((
           select jsonb_object_agg(t.category_id, t.total)
           from (select category.id as category_id, count(*) as total
                 from eligible e cross join lateral unnest(e.category_ids) category(id)
                 group by category.id) t
         ), '{}'::jsonb) end,
         (select count(*) from matching);
end;
$$;

revoke execute on function public.match_worker_directory(text, text, double precision, double precision, double precision, boolean, boolean),
  public.worker_directory_reputation(uuid[]) from public, anon, authenticated, service_role;
revoke execute on function public.browse_worker_directory(text, text, double precision, double precision, double precision, boolean, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.browse_worker_directory(text, text, double precision, double precision, double precision, boolean, integer)
  to anon, authenticated;

commit;
