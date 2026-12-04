-- Ejecutar como propietario en una base local desechable después de aplicar la migración 0014.
-- La transacción crea datos de prueba sintéticos y revierte todos los cambios.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true);
  perform set_config('role', case when p_uid is null then 'anon' else 'authenticated' end, true);
end;
$$;

create function pg_temp.expect_state(p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Expected % for %', p_state, p_sql;
exception when others then
  if sqlstate <> p_state then raise; end if;
end;
$$;

do $$
declare
  c uuid := gen_random_uuid();
  other_client uuid := gen_random_uuid();
  w uuid := gen_random_uuid();
  newcomer uuid := gen_random_uuid();
  requests uuid[] := array(select gen_random_uuid() from generate_series(1, 7));
  offer_id uuid;
  review record;
  stats record;
  i integer;
begin
  insert into auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  select u.id, 'authenticated', 'authenticated', u.id || '@test.chambeaya.invalid',
         jsonb_build_object('first_name', u.name, 'last_name', 'Pruebas', 'account_type', u.kind),
         '{}'::jsonb, now(), now()
  from (values (c, 'María', 'client'), (other_client, 'Otro', 'client'),
               (w, 'Álex Local', 'worker'), (newcomer, 'Nuevo Local', 'worker')) u(id, name, kind);

  update public.worker_profiles set profession = 'Plomería', description = 'Instalación de tuberías y reparación de fugas de agua.',
    experience_years = 3, availability_status = 'available'
  where id in (w, newcomer);
  insert into public.worker_categories (worker_id, category_id) values (w, 'plumbing'), (newcomer, 'plumbing');
  insert into public.worker_locations (worker_id, lat, lng, source)
  values (w, -17.78331, -63.18211, 'manual'), (newcomer, -17.78332, -63.18212, 'manual');

  -- Cuatro llegadas, un recorrido cancelado, una solicitud pendiente y una rechazada.
  for i in 1..7 loop
    insert into public.service_requests (id, client_id, worker_id, category_id,
      client_name, worker_name, category_name, description, requested_date, requested_time)
    values (requests[i], c, w, 'plumbing', 'María P.', 'Álex Local P.', 'Plomería',
      'Instalación de prueba local', current_date + 1, time '12:00');
    if i <= 5 then
      insert into public.service_request_offers (request_id, offered_by, revision, amount_bob)
      values (requests[i], c, 1, 80) returning id into offer_id;
      update public.service_requests set status = 'accepted', current_offer_id = offer_id,
        agreed_amount_bob = 80, agreed_at = now() where id = requests[i];
      insert into public.service_journeys (request_id, worker_id, status, started_at, ended_at)
      values (requests[i], w, case when i = 5 then 'cancelled' else 'arrived' end::public.service_journey_status, now(), now());
    elsif i = 7 then
      update public.service_requests set status = 'rejected' where id = requests[i];
    end if;
  end loop;

  perform pg_temp.act_as(null);
  assert exists (select 1 from public.search_workers('alex local', 'plumbing', -17.7833, -63.1821)
                 where id = w and last_initial = 'P.' and approx_lat <> -17.78331), 'Anonymous search by public name';
  assert exists (select 1 from public.search_workers('tuberias') where id = newcomer), 'New workers are searchable';
  assert not exists (select 1 from public.search_workers('Pruebas') where id = w), 'No search by private surname';
  assert not exists (select 1 from public.search_workers('%') where id = w), 'Wildcards treated as text';
  assert not exists (select 1 from public.get_public_worker(c)), 'Client profiles are private';
  assert (select completed_services = 0 and rating_count = 0 and average_rating is null and positive_percent is null
          from public.get_worker_reputation(array[newcomer])), 'New worker metrics';
  assert (select completed_services = 0 from public.get_worker_reputation(array[w])), 'Arrival is not completion';
  perform pg_temp.expect_state('select phone from public.profiles', '42501');
  perform pg_temp.expect_state('select * from public.worker_directory_profiles', '42501');
  perform pg_temp.expect_state('select * from public.worker_reviews', '42501');
  perform pg_temp.expect_state('select * from public.worker_locations', '42501');
  perform pg_temp.expect_state('select * from public.service_requests', '42501');
  perform pg_temp.expect_state('select * from public.service_journey_fix', '42501');
  perform pg_temp.expect_state(format('select public.get_service_journey(%L)', requests[1]), '42501');
  perform pg_temp.expect_state(format('select public.complete_service_request(%L)', requests[1]), '42501');
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5)', requests[1]), '42501');
  reset role;

  perform pg_temp.act_as(w);
  perform pg_temp.expect_state(format('select public.complete_service_request(%L)', requests[1]), '42501');
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5)', requests[1]), '42501');
  perform pg_temp.expect_state(format('update public.service_requests set completed_at = now() where id = %L', requests[1]), '42501');
  reset role;

  perform pg_temp.act_as(other_client);
  assert public.get_service_request(requests[1]) is null, 'Unrelated client cannot read request details';
  assert public.get_service_journey(requests[1]) is null, 'Unrelated client cannot read tracking';
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5)', requests[1]), '42501');
  reset role;

  perform pg_temp.act_as(c);
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5)', requests[1]), '42501');
  perform pg_temp.expect_state(format('select public.complete_service_request(%L)', requests[5]), 'P0001');
  for i in 5..7 loop
    perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5)', requests[i]), '42501');
  end loop;
  for i in 1..4 loop
    perform public.complete_service_request(requests[i]);
  end loop;
  perform public.complete_service_request(requests[1]);
  assert (public.get_service_request(requests[1])->>'review_submitted')::boolean = false, 'Unreviewed after completion';
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 4.5)', requests[1]), '22023');
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 0)', requests[1]), '22023');
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 6)', requests[1]), '22023');
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5, repeat(''x'', 1001))', requests[1]), '22023');
  perform public.submit_worker_review(requests[1], 5, '  <strong>Trabajo bien hecho</strong>  ');
  perform public.submit_worker_review(requests[2], 4);
  perform public.submit_worker_review(requests[3], 2, '  ');
  perform pg_temp.expect_state(format('select public.submit_worker_review(%L, 5)', requests[1]), '23505');
  perform pg_temp.expect_state('update public.worker_reviews set rating = 5', '42501');
  assert (public.get_service_request(requests[1])->>'review_submitted')::boolean, 'Client sees own review state';
  reset role;

  perform pg_temp.act_as(w);
  assert (select count(*) = 0 from public.worker_reviews where request_id = requests[1]), 'Worker cannot link review to request';
  assert public.get_service_request(requests[1])->>'review_submitted' is null, 'Worker does not get client review state';
  reset role;

  perform pg_temp.act_as(null);
  select * into strict stats from public.get_worker_reputation(array[w]);
  assert stats.completed_services = 4 and stats.rating_count = 3 and stats.average_rating = 3.7
    and stats.positive_percent = 66.7, 'Reputation formulas and idempotent completion';
  assert exists (select 1 from public.get_public_worker_reviews(w)
                 where rating = 5 and author_initial = 'M' and comment = '<strong>Trabajo bien hecho</strong>'),
    'Public review shows limited identity and literal text';
  assert not exists (select 1 from public.get_public_worker_reviews(w) v
                     where to_jsonb(v) ?| array['client_id', 'request_id', 'email', 'phone']),
    'Public review excludes client and request identifiers';
  assert (select count(*) = 2 from public.get_public_worker_reviews(w) where comment is null), 'Optional blank comments';
  select * into strict review from public.get_public_worker_reviews(w) limit 1;
  assert (select count(*) = 2 from public.get_public_worker_reviews(w, review.created_at, review.id)), 'Stable review cursor';
  reset role;

  update public.worker_profiles set availability_status = 'offline' where id = w;
  perform pg_temp.act_as(null);
  assert not exists (select 1 from public.search_workers() where id = w), 'Offline worker has no marker';
  assert (select approx_lat is null and approx_lng is null from public.get_public_worker(w)), 'Offline profile hides point';
  reset role;
end;
$$;

rollback;
