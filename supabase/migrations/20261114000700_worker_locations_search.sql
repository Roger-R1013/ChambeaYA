-- =============================================================================
-- ChambeaYA! - Migración 0007: ubicación de disponibilidad y búsqueda geográfica
--
-- ESTADO: BORRADOR - SIN APLICAR. Requiere 0001-0006. Migración aditiva y no destructiva.
--
-- Decisiones de diseño:
--   * Un disparador BEFORE ajusta cada punto a una cuadrícula de unos 550 m (0.005 grados)
--     antes de escribirlo en worker_locations. La tabla solo guarda el punto ajustado.
--   * Los resultados públicos devuelven la celda con un desplazamiento fijo por trabajador
--     (hasta 0.002 grados por eje) para reducir la superposición de marcadores. La distancia
--     se calcula desde ese punto público para impedir que un cambio de origen de búsqueda
--     permita triangular una ubicación más precisa.
--   * Solo se aceptan ubicaciones dentro del área metropolitana de Santa Cruz.
--   * RLS reserva el acceso a la tabla de ubicaciones al titular. Los clientes consultan mediante
--     dos funciones SECURITY DEFINER que devuelven un conjunto fijo de columnas públicas.
--   * La base de datos reserva la búsqueda a cuentas de cliente.
--   * El filtro inicial aplica un recuadro sobre un índice y luego calcula la distancia
--     de Haversine. Esto permite manejar el volumen previsto sin PostGIS (miles de
--     trabajadores en una ciudad). Una migración posterior a PostGIS solo cambiaría
--     las funciones de este archivo y conservaría la API del cliente.
--   * A diferencia del seguimiento en tiempo real (fase 6), se comparte un punto aproximado
--     cuando el trabajador lo decide y puede retirarlo en cualquier momento.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Ubicación de disponibilidad del trabajador (aproximada y gestionada por el titular)
-- ---------------------------------------------------------------------------
create type public.location_source as enum ('device', 'manual');

create table public.worker_locations (
  worker_id  uuid primary key default auth.uid() references public.worker_profiles (id) on delete cascade,
  lat        numeric(8, 5) not null,
  lng        numeric(8, 5) not null,
  source     public.location_source not null,
  updated_at timestamptz not null default now(),

  -- Área metropolitana de Santa Cruz de la Sierra (incluye Warnes, Cotoca, La Guardia y Urubo).
  constraint worker_locations_service_area check (lat between -18.30 and -17.20 and lng between -63.70 and -62.70)
);

comment on table public.worker_locations is 'Coarse (~550 m grid) location a worker chooses to share to appear in searches. Never exact. Owner-only.';

create index worker_locations_lat_lng_idx on public.worker_locations (lat, lng);

-- Ajusta a la cuadrícula en cada escritura. La tabla solo recibe el punto aproximado.
create or replace function public.coarsen_worker_location()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.lat := round(new.lat / 0.005) * 0.005;
  new.lng := round(new.lng / 0.005) * 0.005;
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.coarsen_worker_location() from public, anon, authenticated;

create trigger worker_locations_coarsen
  before insert or update on public.worker_locations
  for each row execute function public.coarsen_worker_location();

alter table public.worker_locations enable row level security;
revoke all on public.worker_locations from public, anon, authenticated;
grant select, delete on public.worker_locations to authenticated;
grant insert (worker_id, lat, lng, source) on public.worker_locations to authenticated;
-- worker_id se incluye únicamente para que funcionen los upsert de PostgREST. RLS (WITH CHECK
-- auth.uid() = worker_id) impide escribir filas de otro usuario.
grant update (worker_id, lat, lng, source) on public.worker_locations to authenticated;

create policy "worker_locations: owner can read"
  on public.worker_locations for select
  to authenticated
  using ((select auth.uid()) = worker_id);

create policy "worker_locations: owner can add"
  on public.worker_locations for insert
  to authenticated
  with check ((select auth.uid()) = worker_id);

create policy "worker_locations: owner can update"
  on public.worker_locations for update
  to authenticated
  using ((select auth.uid()) = worker_id)
  with check ((select auth.uid()) = worker_id);

create policy "worker_locations: owner can remove"
  on public.worker_locations for delete
  to authenticated
  using ((select auth.uid()) = worker_id);

-- ---------------------------------------------------------------------------
-- 2. Funciones auxiliares
-- ---------------------------------------------------------------------------
-- Normaliza Unicode, elimina los diacríticos y convierte a minúsculas.
create or replace function public.search_normalize(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(translate(
    normalize(coalesce(p_text, ''), NFC),
    U&'\00E1\00E0\00E4\00E2\00E9\00E8\00EB\00EA\00ED\00EC\00EF\00EE\00F3\00F2\00F6\00F4\00FA\00F9\00FC\00FB\00F1\00E7' ||
    U&'\00C1\00C0\00C4\00C2\00C9\00C8\00CB\00CA\00CD\00CC\00CF\00CE\00D3\00D2\00D6\00D4\00DA\00D9\00DC\00DB\00D1\00C7',
    'aaaaeeeeiiiioooouuuuncAAAAEEEEIIIIOOOOUUUUNC'
  ));
$$;

-- Punto público = celda de la cuadrícula + desplazamiento fijo por trabajador (máx. +/- 0.002 grados).
create or replace function public.public_worker_point(p_worker uuid, p_lat numeric, p_lng numeric, out lat double precision, out lng double precision)
language sql
immutable
set search_path = ''
as $$
  select round((p_lat::double precision + (get_byte(decode(md5(p_worker::text), 'hex'), 0) / 255.0 - 0.5) * 0.004)::numeric, 5)::double precision,
         round((p_lng::double precision + (get_byte(decode(md5(p_worker::text), 'hex'), 1) / 255.0 - 0.5) * 0.004)::numeric, 5)::double precision;
$$;

-- Distancia de círculo máximo en kilómetros.
create or replace function public.haversine_km(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql
immutable
strict
set search_path = ''
as $$
  select 2 * 6371 * asin(sqrt(least(1.0,
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

revoke execute on function public.public_worker_point(uuid, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.haversine_km(double precision, double precision, double precision, double precision) from public, anon, authenticated;
revoke execute on function public.search_normalize(text) from public, anon;
grant execute on function public.search_normalize(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. search_workers(): trabajadores disponibles cerca del cliente (solo para clientes)
--    Devuelve solo columnas públicas y reduce el apellido a su inicial.
-- ---------------------------------------------------------------------------
create or replace function public.search_workers(
  p_query       text default null,
  p_category_id text default null,
  p_lat         double precision default null,
  p_lng         double precision default null,
  p_radius_km   double precision default 15,
  p_limit       integer default 50,
  -- false = solo 'available'. true = incluye 'busy'. Se excluye siempre 'offline'.
  p_include_busy boolean default false
)
returns table (
  id                  uuid,
  first_name          text,
  last_initial        text,
  avatar_url          text,
  profession          text,
  experience_years    smallint,
  availability_status public.availability_status,
  is_verified         boolean,
  category_ids        text[],
  pricing_mode        public.pricing_mode,
  base_rate_bob       numeric,
  zone_name           text,
  approx_lat          double precision,
  approx_lng          double precision,
  distance_km         double precision
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_has_origin boolean := p_lat is not null and p_lng is not null;
  v_radius     double precision := least(greatest(coalesce(p_radius_km, 15), 1), 50);
  v_limit      integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_query      text := nullif(btrim(left(public.search_normalize(p_query), 60)), '');
  v_pattern    text;
  v_dlat       double precision;
  v_dlng       double precision;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.account_type = 'client') then
    raise exception 'client_only' using errcode = '42501';
  end if;
  if v_has_origin and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  if v_query is not null then
    -- Escapa los comodines de LIKE que escribe el usuario.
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
      select w.id,
             p.first_name,
             nullif(left(btrim(p.last_name), 1), '') || '.' as last_initial,
             p.avatar_url,
             w.profession,
             w.description,
             w.experience_years,
             w.availability_status,
             (w.verification_status = 'verified') as is_verified,
             cats.ids as category_ids,
             cats.search_text,
             w.pricing_mode,
             w.base_rate_bob,
             w.service_radius_km,
             z.name as zone_name,
             pt.lat as approx_lat,
             pt.lng as approx_lng,
             case when v_has_origin
                  then round(public.haversine_km(p_lat, p_lng, pt.lat, pt.lng)::numeric, 1)::double precision
             end as distance_km
        from public.worker_profiles w
        join public.profiles p on p.id = w.id and p.account_type = 'worker'
        join public.worker_locations l on l.worker_id = w.id
        left join public.service_zones z on z.id = w.service_zone_id and z.is_active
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
         and w.verification_status <> 'rejected'
         and w.profession is not null
         and w.description is not null
         and w.experience_years is not null
         and cats.ids is not null
         and (p_category_id is null or p_category_id = any (cats.ids))
         -- Aplica un recuadro que aprovecha el índice antes de calcular la distancia exacta.
         and (not v_has_origin
              or (l.lat between p_lat - v_dlat - 0.01 and p_lat + v_dlat + 0.01
                  and l.lng between p_lng - v_dlng - 0.01 and p_lng + v_dlng + 0.01))
    ) r
   where (v_pattern is null
          or public.search_normalize(r.profession) like v_pattern
          or public.search_normalize(r.description) like v_pattern
          or r.search_text like v_pattern)
     -- Dentro del radio de búsqueda del cliente y del radio de servicio del trabajador.
     and (not v_has_origin or (r.distance_km <= v_radius and r.distance_km <= r.service_radius_km + 0.5))
   order by case when v_has_origin then r.distance_km end asc nulls last,
            r.is_verified desc,
            r.first_name
   limit v_limit;
end;
$$;

revoke execute on function public.search_workers(text, text, double precision, double precision, double precision, integer, boolean) from public, anon;
grant execute on function public.search_workers(text, text, double precision, double precision, double precision, integer, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. get_public_worker(): perfil público de un trabajador
--    Los clientes pueden abrir perfiles completos y sin rechazo. Un trabajador solo
--    puede consultar su propio perfil público. El punto y la distancia se devuelven
--    únicamente si el trabajador está disponible y comparte su ubicación.
-- ---------------------------------------------------------------------------
create or replace function public.get_public_worker(
  p_worker_id uuid,
  p_lat       double precision default null,
  p_lng       double precision default null
)
returns table (
  id                  uuid,
  first_name          text,
  last_initial        text,
  avatar_url          text,
  profession          text,
  description         text,
  experience_years    smallint,
  service_radius_km   smallint,
  availability_status public.availability_status,
  is_verified         boolean,
  category_ids        text[],
  pricing_mode        public.pricing_mode,
  base_rate_bob       numeric,
  zone_name           text,
  approx_lat          double precision,
  approx_lng          double precision,
  distance_km         double precision
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if v_uid is distinct from p_worker_id
     and not exists (select 1 from public.profiles p where p.id = v_uid and p.account_type = 'client') then
    raise exception 'client_only' using errcode = '42501';
  end if;
  if p_lat is not null and p_lng is not null
     and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  return query
  select w.id,
         p.first_name,
         nullif(left(btrim(p.last_name), 1), '') || '.',
         p.avatar_url,
         w.profession,
         w.description,
         w.experience_years,
         w.service_radius_km,
         w.availability_status,
         (w.verification_status = 'verified'),
         coalesce((select array_agg(wc.category_id order by wc.category_id)
                     from public.worker_categories wc
                     join public.categories c on c.id = wc.category_id and c.is_active
                    where wc.worker_id = w.id), '{}'),
         w.pricing_mode,
         w.base_rate_bob,
         z.name,
         case when shown.visible then pt.lat end,
         case when shown.visible then pt.lng end,
         case when shown.visible and p_lat is not null and p_lng is not null
              then round(public.haversine_km(p_lat, p_lng, pt.lat, pt.lng)::numeric, 1)::double precision
         end
    from public.worker_profiles w
    join public.profiles p on p.id = w.id and p.account_type = 'worker'
    left join public.service_zones z on z.id = w.service_zone_id and z.is_active
    left join public.worker_locations l on l.worker_id = w.id
    left join lateral public.public_worker_point(w.id, l.lat, l.lng) pt on l.worker_id is not null
    cross join lateral (select (l.worker_id is not null and w.availability_status in ('available', 'busy')) as visible) shown
   where w.id = p_worker_id
     and w.verification_status <> 'rejected'
     and w.profession is not null
     and w.description is not null
     and w.experience_years is not null;
end;
$$;

revoke execute on function public.get_public_worker(uuid, double precision, double precision) from public, anon;
grant execute on function public.get_public_worker(uuid, double precision, double precision) to authenticated;

commit;

