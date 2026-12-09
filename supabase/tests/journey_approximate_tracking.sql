-- Ejecutar en una base desechable con las migraciones aplicadas. Las coordenadas son datos de prueba.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.journey_actor(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'aal','aal1')::text,true);
  set local role authenticated;
end;
$$;

create function pg_temp.expect_journey_error(p_sql text,p_message text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Se esperaba %',p_message;
exception when others then
  if sqlerrm <> p_message then raise; end if;
end;
$$;

do $$
declare
  worker uuid := gen_random_uuid(); client uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  job uuid := gen_random_uuid(); offer uuid; initial_session uuid := gen_random_uuid(); resumed_session uuid := gen_random_uuid();
  destination_lat constant double precision := -17.76; destination_lng constant double precision := -63.234;
  far_lat constant double precision := -18; far_lng constant double precision := -63;
  initial_at timestamptz; snapshot jsonb;
begin
  insert into auth.users(id,aud,role,email,raw_user_meta_data,raw_app_meta_data)
  select a.id,'authenticated','authenticated',a.id||'@qa.invalid',jsonb_build_object(
    'first_name',a.label,'last_name','Prueba','phone','70000000','account_type',a.kind),'{}'
  from (values(worker,'Profesional','worker'),(client,'Cliente','client'),(outsider,'Externo','client')) a(id,label,kind);
  insert into storage.objects(bucket_id,name) values('avatars',worker||'/avatar.jpg');
  update public.profiles set avatar_url='https://qa.invalid/storage/v1/object/public/avatars/'||worker||'/avatar.jpg' where id=worker;
  update public.worker_profiles set profession='Plomería',description='Instalaciones realizadas durante la prueba local.',
    experience_years=5,pricing_mode='quote',verification_status='verified' where id=worker;
  insert into public.worker_categories(worker_id,category_id) values(worker,'plumbing');
  insert into public.worker_locations(worker_id,lat,lng,source) values(worker,-17.7833,-63.1821,'manual');
  update public.worker_profiles set service_zone_id='villa_primero_de_mayo',service_radius_km=10,
    availability_status='available' where id=worker;

  perform pg_temp.journey_actor(client);
  perform pg_temp.expect_journey_error(format('select public.check_service_request_coverage(%L,%L,%L)',worker,far_lat,far_lng),
    'service_request_outside_coverage');
  assert public.create_service_request(job,worker,'plumbing','Trabajo de prueba GPS',current_date+2,time '12:00',
    'Domicilio de prueba',null,80,destination_lat,destination_lng)=job;
  select current_offer_id into strict offer from public.service_requests where id=job;
  perform pg_temp.expect_journey_error(format('select public.start_service_journey(%L,%L,%L,%L,600,clock_timestamp())',
    job,initial_session,far_lat,far_lng),'journey_unavailable');

  perform pg_temp.journey_actor(worker);
  perform public.respond_service_request(job,1,'accept',offer,null,null);
  perform pg_temp.expect_journey_error(format('select public.start_service_journey(%L,%L,%L,%L,600,now()-interval ''1 minute'')',
    job,initial_session,far_lat,far_lng),'journey_initial_fix_unavailable');
  perform pg_temp.expect_journey_error(format('select public.start_service_journey(%L,%L,%L,%L,5001,clock_timestamp())',
    job,initial_session,far_lat,far_lng),'journey_initial_fix_unavailable');
  assert public.get_service_journey(job)->>'status'='waiting','Invalid first fix leaves no active session';
  initial_at := clock_timestamp()-interval '10 seconds';
  perform public.start_service_journey(job,initial_session,far_lat,far_lng,600,initial_at);
  perform public.start_service_journey(job,initial_session,far_lat,far_lng,600,initial_at);
  perform pg_temp.expect_journey_error(format('select public.start_service_journey(%L,%L,%L,%L,80,clock_timestamp())',
    job,resumed_session,far_lat,far_lng),'journey_session_active');
  perform pg_temp.expect_journey_error(format('select public.finish_service_journey(%L,''arrive'',%L)',job,initial_session),
    'journey_arrival_low_accuracy');

  perform pg_temp.journey_actor(outsider);
  assert public.get_service_journey(job) is null;
  assert not has_table_privilege('authenticated','public.service_journey_fix','SELECT');
  perform pg_temp.journey_actor(client);
  snapshot := public.get_service_journey(job);
  assert snapshot->>'status'='en_route' and (snapshot->'position'->>'lat')::float8=far_lat
    and (snapshot->'position'->>'accuracy')::float8=600,'Client sees the distant initial position';

  reset role;
  update public.service_journey_fix set received_at=clock_timestamp()-interval '8 seconds' where request_id=job;
  perform pg_temp.journey_actor(worker);
  assert public.publish_service_position(job,initial_session,far_lat+0.001,far_lng,20,clock_timestamp());
  perform pg_temp.expect_journey_error(format('select public.finish_service_journey(%L,''arrive'',%L)',job,initial_session),
    'journey_arrival_outside_radius');
  perform pg_temp.journey_actor(client);
  snapshot := public.get_service_journey(job);
  assert (snapshot->'position'->>'lat')::float8=far_lat+0.001 and (snapshot->'position'->>'accuracy')::float8=20;

  reset role;
  update public.service_journey_fix set captured_at=now()-interval '50 seconds',received_at=now()-interval '50 seconds' where request_id=job;
  update public.service_journeys set updated_at=now()-interval '50 seconds',last_fix_at=now()-interval '50 seconds',
    lease_until=now()+interval '15 seconds' where request_id=job;
  perform pg_temp.journey_actor(worker);
  perform public.heartbeat_service_journey(job,initial_session);
  perform pg_temp.expect_journey_error(format('select public.finish_service_journey(%L,''arrive'',%L)',job,initial_session),
    'journey_arrival_fix_stale');
  perform pg_temp.journey_actor(client);
  snapshot := public.get_service_journey(job);
  assert snapshot->>'status'='en_route' and snapshot->'position' <> 'null'::jsonb
    and (snapshot->>'last_fix_at')::timestamptz=now()-interval '50 seconds'
    and (snapshot->>'lease_until')::timestamptz > now()+interval '15 seconds','Heartbeat preserves last fix and renews authorization';

  reset role;
  update public.service_journeys set lease_until=now()-interval '1 second' where request_id=job;
  perform pg_temp.journey_actor(client);
  snapshot := public.get_service_journey(job);
  assert snapshot->>'status'='paused' and snapshot->'position'='null'::jsonb;
  perform pg_temp.journey_actor(worker);
  perform pg_temp.expect_journey_error(format('select public.publish_service_position(%L,%L,%L,%L,20,clock_timestamp())',
    job,initial_session,destination_lat,destination_lng),'journey_ended');
  perform public.start_service_journey(job,resumed_session,destination_lat,destination_lng,30,clock_timestamp());
  perform public.finish_service_journey(job,'arrive',resumed_session);
  perform pg_temp.journey_actor(client);
  snapshot := public.get_service_journey(job);
  assert snapshot->>'status'='arrived' and snapshot->'position'='null'::jsonb;
  reset role;
  assert not exists (select 1 from public.service_journey_fix where request_id=job);
end;
$$;

rollback;
