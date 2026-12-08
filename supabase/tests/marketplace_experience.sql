-- Ejecutar con psql en una base desechable después de aplicar 0033. Todos los datos se revierten.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.actor(p_user uuid,p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'aal',p_aal,
    'amr',case when p_aal='aal2' then '[{"method":"totp"}]'::jsonb else '[]'::jsonb end)::text,true);
  perform set_config('role',case when p_user is null then 'anon' else 'authenticated' end,true);
end;
$$;

create function pg_temp.expect(p_sql text,p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Expected SQL state %',p_state;
exception when others then
  if sqlstate<>p_state then raise; end if;
end;
$$;

do $$
declare
  worker uuid := gen_random_uuid(); other_worker uuid := gen_random_uuid(); client uuid := gen_random_uuid();
  admin uuid := gen_random_uuid(); certificate uuid; private_certificate uuid; publication uuid;
  cert_path text := worker::text||'/certificate-'||gen_random_uuid()::text||'.pdf';
  private_path text := worker::text||'/certificate-'||gen_random_uuid()::text||'.jpg';
  town record; local_results record; work uuid := gen_random_uuid(); photo uuid := gen_random_uuid();
  extra_photo uuid := gen_random_uuid(); first_revision uuid := gen_random_uuid(); next_revision uuid := gen_random_uuid();
  report uuid := gen_random_uuid(); event uuid := gen_random_uuid();
begin
  insert into auth.users(id,aud,role,email,raw_user_meta_data,raw_app_meta_data)
  select a.id,'authenticated','authenticated',a.id||'@qa.invalid',jsonb_build_object(
    'first_name',a.first_name,'last_name','Prueba','phone','70000000','account_type',a.kind),'{}'
  from (values(worker,'Busquedaprueba','worker'),(other_worker,'Segundo','worker'),(client,'Cliente','client'),
    (admin,'Administración','client')) a(id,first_name,kind);
  insert into public.administrators(user_id) values(admin);
  insert into storage.objects(bucket_id,name)
  select 'avatars',id||'/avatar.jpg' from unnest(array[worker,other_worker]) ids(id);
  update public.profiles set avatar_url='https://qa.invalid/storage/v1/object/public/avatars/'||id||'/avatar.jpg',phone='70000000'
    where id in (worker,other_worker);
  update public.worker_profiles set profession='Plomería',description='Instalaciones realizadas durante la prueba local.',
    experience_years=5,pricing_mode='quote',verification_status='verified' where id in (worker,other_worker);
  insert into public.worker_categories(worker_id,category_id) values(worker,'plumbing'),(other_worker,'plumbing');
  insert into public.worker_locations(worker_id,lat,lng,source)
    values(worker,-17.7833,-63.1821,'manual'),(other_worker,-17.7833,-63.1821,'manual');
  update public.worker_profiles set service_zone_id='villa_primero_de_mayo',service_radius_km=10,availability_status='available'
    where id in (worker,other_worker);

  perform pg_temp.actor(null);
  select * into strict town from public.browse_worker_directory('busquedaprueba','plumbing',p_city_only=>true);
  select * into strict local_results from public.browse_worker_directory('busquedaprueba','plumbing',-17.7833,-63.1821,2);
  assert town.total=1 and local_results.total=1 and town.workers->0->>'rating_count'='0';
  assert town.workers->0->>'approx_lat'=local_results.workers->0->>'approx_lat'
    and town.workers->0->>'approx_lng'=local_results.workers->0->>'approx_lng';
  assert town.workers->0->>'distance_km' is null;
  assert (select total=0 from public.browse_worker_directory('busquedaprueba','plumbing',-17.70,-63.1821,1));
  assert (select total=0 from public.browse_worker_directory('busquedaprueba','cleaning',p_city_only=>true));
  reset role;

  insert into storage.objects(bucket_id,name) values('worker-certificates',cert_path),('worker-certificates',private_path);
  perform pg_temp.actor(worker);
  insert into public.worker_certificates(worker_id,title,storage_path,consent_to_publication)
    values(worker,'Certificado autorizado',cert_path,true) returning id into certificate;
  insert into public.worker_certificates(worker_id,title,storage_path)
    values(worker,'Certificado privado',private_path) returning id into private_certificate;
  select id into strict publication from public.my_certificate_publications() where document_id=certificate;
  assert not exists(select 1 from public.my_certificate_publications() where document_id=private_certificate);
  reset role;

  perform pg_temp.actor(null);
  assert not exists(select 1 from public.public_professional_certificates(worker));
  assert not exists(select 1 from storage.objects where bucket_id='worker-certificates' and name=cert_path);
  perform pg_temp.expect(format('select public.resolve_certificate_copy(%L,%L,null,%L)',publication,worker,'public'),'42501');
  reset role;

  perform pg_temp.actor(admin);
  perform pg_temp.expect(format('select public.admin_document_publication(%L)',certificate),'42501');
  reset role;
  perform pg_temp.actor(admin,'aal2');
  assert public.admin_document_publication(certificate)=publication;
  perform pg_temp.expect(format('select public.admin_apply_decision(%L,%L,%L,%L,null,%L,null,%L)',
    event,'document_approve',certificate,'Documento aceptado','{}','pending'),'22023');
  reset role;
  set local role service_role;
  assert public.service_certificate_preview(publication,admin,true)=cert_path;
  reset role;
  perform pg_temp.actor(admin,'aal2');
  perform public.admin_apply_decision(event,'document_approve',certificate,'Documento aceptado',null,'{}',null,'pending',
    p_checks=>'{"publication_privacy":true,"document_kind":"technical_certificate"}');
  perform public.admin_apply_decision(event,'document_approve',certificate,'Documento aceptado',null,'{}',null,'pending');
  perform public.admin_apply_decision(gen_random_uuid(),'document_approve',private_certificate,'Documento aceptado',null,'{}',null,'pending');
  reset role;

  perform pg_temp.actor(null);
  assert (select id=publication from public.public_professional_certificates(worker));
  assert not exists(select 1 from storage.objects where bucket_id='worker-certificates' and name=cert_path);
  reset role;
  perform pg_temp.actor(worker);
  perform public.withdraw_certificate_copy(publication);
  perform public.request_original_certificate_publication(private_certificate);
  assert (select status='pending' and not visible from public.my_certificate_publications() where document_id=private_certificate);
  reset role;
  perform pg_temp.actor(null);
  assert not exists (select 1 from public.public_professional_certificates(worker));
  reset role;

  set local role service_role;
  assert not public.portfolio_reserve_photo(worker,work,photo);
  assert not public.portfolio_reserve_photo(worker,work,extra_photo);
  insert into storage.objects(bucket_id,name) values('worker-portfolio',worker||'/'||photo||'.jpg'),
    ('worker-portfolio',worker||'/'||extra_photo||'.jpg');
  assert public.portfolio_ready_photo(worker,work,photo);
  assert public.portfolio_ready_photo(worker,work,extra_photo);
  assert public.portfolio_public_asset(photo,null) is null;
  reset role;
  perform pg_temp.actor(worker);
  assert public.portfolio_can_publish();
  perform pg_temp.expect(format('select public.save_portfolio_post(%L,null,%L,%L,%L,%L::uuid[])',
    work,first_revision,'Trabajo válido','',array[photo,photo]),'22023');
  perform public.save_portfolio_post(work,null,first_revision,'Trabajo válido','Fotos de prueba',array[photo,extra_photo]);
  assert (select photos=array[photo,extra_photo] from public.worker_portfolio(worker));
  perform public.save_portfolio_post(work,first_revision,next_revision,'Título actualizado','',array[photo]);
  reset role;

  perform pg_temp.actor(other_worker);
  perform pg_temp.expect(format('select public.save_portfolio_post(%L,%L,%L,%L,%L,%L::uuid[])',
    work,next_revision,gen_random_uuid(),'Cambio ajeno','',array[photo]),'42501');
  reset role;
  perform pg_temp.actor(client);
  assert (select title='Título actualizado' and revision is null from public.worker_portfolio(worker));
  assert not exists(select 1 from storage.objects where bucket_id='worker-portfolio');
  perform public.report_portfolio_post(report,work,'Contenido inapropiado para la prueba.');
  reset role;

  insert into public.account_suspensions(user_id,reason) values(worker,'Suspensión sintética de prueba');
  perform pg_temp.actor(worker);
  assert not public.portfolio_can_publish();
  reset role;
  perform pg_temp.actor(null);
  assert not exists(select 1 from public.worker_portfolio(worker));
  assert (select total=0 from public.browse_worker_directory('busquedaprueba',p_city_only=>true));
  reset role;
  perform pg_temp.actor(admin,'aal2');
  assert (select id=work from public.admin_reported_portfolio(report));
  perform public.admin_remove_portfolio(report,next_revision,'Motivo de prueba para retirar la publicación.');
  assert not exists(select 1 from public.admin_reported_portfolio(report));
  reset role;
  set local role service_role;
  assert public.portfolio_public_asset(photo,null) is null;
  assert (select count(*)=2 from public.portfolio_cleanup_batch() c where c.id in (photo,extra_photo));
  reset role;
end;
$$;
rollback;
