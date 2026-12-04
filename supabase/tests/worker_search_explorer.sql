-- Ejecutar como propietario en una base local desechable después de aplicar 0015.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
  workers uuid[] := array(select gen_random_uuid() from generate_series(1, 38));
  client uuid := gen_random_uuid();
  request_id uuid;
  offer_id uuid;
  i integer;
  area record;
  second_page record;
  city record;
begin
  insert into auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data)
  select w.id, 'authenticated', 'authenticated', w.id || '@test.chambeaya.invalid',
    jsonb_build_object('first_name', 'Exploración ' || w.n, 'last_name', 'Privado', 'account_type', 'worker'), '{}'::jsonb
  from unnest(workers) with ordinality w(id, n)
  union all
  select client, 'authenticated', 'authenticated', client || '@test.chambeaya.invalid',
    '{"first_name":"Cliente","account_type":"client"}', '{}';

  update public.worker_profiles wp
  set profession = 'Instalador', description = 'Servicios de exploración local de prueba.', experience_years = 3,
      availability_status = (case w.n when 33 then 'busy' when 34 then 'offline' else 'available' end)::public.availability_status,
      service_zone_id = case w.n when 36 then 'warnes' when 38 then null else 'centro' end,
      service_radius_km = case w.n when 35 then 1 else 10 end
  from unnest(workers) with ordinality w(id, n) where wp.id = w.id;

  insert into public.worker_categories (worker_id, category_id)
  select unnest(workers), 'plumbing' union all select workers[1], 'cleaning';
  insert into public.worker_locations (worker_id, lat, lng, source)
  select w.id, case when w.n in (35, 36) then -17.71 else -17.7833 end, -63.1821, 'manual'
  from unnest(workers) with ordinality w(id, n) where w.n <= 36;

  -- Una sola calificación de 5 estrellas frente a un historial más largo con una de 3 estrellas.
  for i in 1..12 loop
    request_id := gen_random_uuid();
    insert into public.service_requests (id, client_id, worker_id, category_id, client_name,
      worker_name, category_name, description, requested_date, requested_time)
    values (request_id, client, workers[case when i = 1 then 1 else 2 end], 'plumbing',
      'Cliente', 'Profesional', 'Plomería', 'Servicio de prueba local', current_date, time '10:00');
    insert into public.service_request_offers (request_id, offered_by, revision, amount_bob)
    values (request_id, client, 1, 80) returning id into offer_id;
    update public.service_requests set status = 'accepted', current_offer_id = offer_id,
      agreed_amount_bob = 80, agreed_at = now(), completed_at = now() where id = request_id;
    if i <> 12 then
      insert into public.worker_reviews (request_id, client_id, worker_id, rating)
      values (request_id, client, workers[case when i = 1 then 1 else 2 end], case when i = 11 then 3 else 5 end);
    end if;
  end loop;

  set local role anon;
  select * into strict area from public.browse_worker_directory('exploracion', 'plumbing', -17.7833, -63.1821, 2);
  assert area.total = 33 and area.category_counts = '{"plumbing":33,"cleaning":1}'::jsonb, 'Exact counts across pages and categories';
  assert jsonb_array_length(area.workers) = 30 and area.workers->0->>'id' = workers[2]::text, 'Rank before paginating';
  assert (area.workers->0->>'completed_services')::int = 11 and (area.workers->0->>'rating_count')::int = 10
    and (area.workers->0->>'average_rating')::numeric = 4.8 and (area.workers->0->>'positive_percent')::numeric = 90,
    'Separate completions and ratings with public aggregates';
  assert not (area.workers->0 ?| array['lat','lng','phone','email','description','service_radius_km','last_name']), 'Public projection only';
  assert area.workers->0->>'approx_lat' = (select approx_lat::text from public.search_workers('exploracion', 'plumbing', -17.7833, -63.1821, 2) where id = workers[2]), 'Same approximate map point';

  select * into strict second_page from public.browse_worker_directory('exploracion', 'plumbing', -17.7833, -63.1821, 2, false, 30);
  assert jsonb_array_length(second_page.workers) = 3 and second_page.category_counts is null, 'Next page has the remaining local results';
  assert not exists (select 1 from jsonb_array_elements(area.workers) a join jsonb_array_elements(second_page.workers) b on a->>'id' = b->>'id'), 'Stable page boundaries';
  assert second_page.workers->2->>'id' = workers[33]::text, 'Busy people are still searchable';
  assert (select total = 1 and category_counts = area.category_counts
    from public.browse_worker_directory('exploracion', 'cleaning', -17.7833, -63.1821, 2)), 'Selecting a category preserves all counters';
  assert (select total = 0 and category_counts = '{}'::jsonb
    from public.browse_worker_directory('%', null, -17.7833, -63.1821, 2)), 'Literal search wildcards and empty counts';
  assert (select total = 34 from public.browse_worker_directory('exploracion', null, -17.7833, -63.1821, 15)), 'Radius changes results without overriding worker coverage';
  assert (select total = 2 from public.browse_worker_directory('exploracion', null, -17.71, -63.1821, 2)), 'Moved reference respects availability and coverage';

  select * into strict city from public.browse_worker_directory('exploracion', 'plumbing', p_city_only => true);
  assert city.total = 34 and city.category_counts is null and city.workers->0->>'id' = workers[2]::text, 'City ranking independent of the local radius';
  assert not exists (select 1 from jsonb_array_elements(city.workers) w where w->>'approx_lat' is not null or w->>'distance_km' is not null), 'City responses omit points and viewer distances';
  assert (select total = 1 from public.browse_worker_directory('exploracion 37', p_city_only => true)), 'City can show a declared service zone without a shared point';
  assert (select total = 0 from public.browse_worker_directory('exploracion 36', p_city_only => true)), 'Exclude municipalities outside Santa Cruz de la Sierra';
  assert (select total = 0 from public.browse_worker_directory('exploracion 38', p_city_only => true)), 'Require a recognized city zone';

  begin
    perform * from public.browse_worker_directory(p_lat => -99, p_lng => -63.1821);
    raise exception 'Invalid origin accepted';
  exception when invalid_parameter_value then null;
  end;
  assert not has_function_privilege('anon', 'public.match_worker_directory(text,text,double precision,double precision,double precision,boolean,boolean)', 'EXECUTE'), 'Matching helper stays private';
  assert not has_function_privilege('authenticated', 'public.worker_directory_reputation(uuid[])', 'EXECUTE'), 'Unbounded aggregation stays private';

  reset role;
  update public.worker_profiles set availability_status = 'offline' where id = workers[1];
  set local role authenticated;
  assert (select total = 32 and category_counts = '{"plumbing":32}'::jsonb
    from public.browse_worker_directory('exploracion', null, -17.7833, -63.1821, 2)), 'New requests reflect availability changes';
  reset role;
end;
$$;

rollback;
