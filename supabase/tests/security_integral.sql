-- Ejecutar como propietario de una base PostgreSQL desechable después de aplicar 0021. Los datos son sintéticos y la transacción se revierte.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.assume(p_user uuid,p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'aal',p_aal)::text,true);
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
<<security_integral>>
declare
  worker uuid := gen_random_uuid(); other_worker uuid := gen_random_uuid(); client uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid(); admin uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid(); second_request uuid:=gen_random_uuid(); report_id uuid:=gen_random_uuid();
  request_offer uuid; submit_id uuid; other_submit uuid; fence uuid; flag uuid; code text; situation jsonb; proposal uuid;
  initial_photo uuid; certificate_id uuid := gen_random_uuid(); initial_path text; replacement_path text; old_avatar text;
  capture_time timestamptz := clock_timestamp(); photos text[] := array['front.jpg','back.jpg','face.jpg']; file text;
  checks jsonb := '{"photo":true,"photo_appropriate":true,"document":true,"face":true,"professional":true,"location":true}';
  path text := client::text||'/'||report_id::text||'/'||gen_random_uuid()::text||'.jpg';
begin
  insert into auth.users(id,aud,role,email,raw_user_meta_data,raw_app_meta_data)
  select a.id,'authenticated','authenticated',a.id||'@qa.invalid',jsonb_build_object('first_name',a.name,'last_name','Prueba',
    'phone','70000000','account_type',a.kind),'{}'::jsonb
  from (values(worker,'Profesional','worker'),(other_worker,'Otra','worker'),(client,'Cliente','client'),
    (outsider,'Externo','client'),(admin,'Administración','client')) a(id,name,kind);
  insert into public.administrators(user_id) values(admin);
  update public.worker_profiles set profession='Plomería',description='Instalación y reparación de tuberías de prueba.',
    experience_years=4,pricing_mode='quote' where id in(worker,other_worker);
  insert into public.worker_categories(worker_id,category_id) values(worker,'plumbing'),(other_worker,'plumbing');
  insert into storage.objects(bucket_id,name) values('avatars',other_worker::text||'/avatar.jpg'),('worker-certificates',worker::text||'/test.pdf');
  insert into public.worker_certificates(id,worker_id,title,storage_path) values(certificate_id,worker,'Certificado sintético',worker::text||'/test.pdf');
  update public.profiles set phone='70000000' where id in(worker,other_worker);
  update public.profiles set avatar_url='https://qa.invalid/storage/v1/object/public/avatars/'||id::text||'/avatar.jpg' where id=other_worker;
  initial_path := worker::text||'/avatar-'||gen_random_uuid()::text||'.webp';
  replacement_path := worker::text||'/avatar-'||gen_random_uuid()::text||'.webp';
  for file in select unnest(photos) loop
    insert into storage.objects(bucket_id,name) values('identity-documents',worker::text||'/'||file),('identity-documents',other_worker::text||'/'||file);
  end loop;

  perform pg_temp.assume(null);
  assert (select total=0 from public.browse_worker_directory(p_city_only=>true)), 'Unapproved hidden in city scope';
  assert (select category_counts='{}' and total=0 from public.browse_worker_directory(p_lat=>-17.78,p_lng=>-63.18)), 'Unapproved excluded from counts';
  assert not exists(select 1 from public.get_public_worker(worker)), 'Unapproved profile is private';
  perform pg_temp.expect('select * from public.registration_locations','42501');
  perform pg_temp.expect('select * from public.identity_documents','42501');
  assert not exists(select 1 from storage.objects where bucket_id in ('identity-documents','worker-certificates','worker-photo-review'));
  reset role;

  perform pg_temp.assume(admin);
  assert public.is_admin() and not public.admin_has_aal2(), 'Membership and AAL2 are separate';
  perform pg_temp.expect('select public.admin_security_overview()','42501');
  perform pg_temp.expect(format('select public.admin_security_case(%L)',worker),'42501');
  reset role;
  perform pg_temp.assume(admin,'aal2');
  assert public.admin_has_aal2(), 'AAL2 allows the assigned reviewer';
  fence := public.admin_save_security_geofence(null,'Área sintética','Prueba aislada de revisión geográfica',true,
    '{"type":"circle","lat":-17.78,"lng":-63.18,"radius_m":200}');
  assert jsonb_array_length(public.admin_security_geofence_history(fence))=1, 'Fence audit';
  perform public.admin_save_security_geofence(null,'Polígono sintético','Prueba aislada de límites de revisión',true,
    '{"type":"polygon","points":[[-63.181,-17.781],[-63.179,-17.781],[-63.179,-17.779],[-63.181,-17.779]]}');
  perform pg_temp.expect($q$select public.admin_save_security_geofence(null,'Cruce sintético','Prueba aislada de límites de revisión',true,
    '{"type":"polygon","points":[[-63.181,-17.781],[-63.179,-17.779],[-63.179,-17.781],[-63.181,-17.779]]}')$q$,'22023');
  reset role;

  perform pg_temp.assume(worker);
  assert not public.is_admin(), 'Worker does not have reviewers authority';
  perform pg_temp.expect('select * from public.security_settings','42501');
  perform pg_temp.expect(format('insert into storage.objects(bucket_id,name) values(''avatars'',%L)',initial_path),'42501');
  perform pg_temp.expect(format('update public.profiles set avatar_url=%L where id=%L','https://qa.invalid/storage/v1/object/public/avatars/'||initial_path,worker),'42501');
  insert into storage.objects(bucket_id,name) values('worker-photo-review',initial_path);
  perform pg_temp.expect(format('select public.stage_private_worker_photo(%L,false)',initial_path),'42501');
  initial_photo := (public.stage_private_worker_photo(initial_path,true)->>'id')::uuid;
  assert public.my_pending_worker_photo()->>'pending'='true';
  assert exists(select 1 from storage.objects where bucket_id='worker-photo-review' and name=initial_path);
  assert not exists(select 1 from storage.objects where bucket_id='identity-documents' and name like other_worker::text||'/%');
  assert exists(select 1 from storage.objects where bucket_id='identity-documents' and name like worker::text||'/%');
  assert exists(select 1 from storage.objects where bucket_id='worker-certificates' and name like worker::text||'/%');
  perform pg_temp.expect(format('select public.security_worker_photo_file(%L,%L)',admin,initial_photo),'42501');
  perform pg_temp.expect(format('update public.worker_profiles set verification_status=''verified'' where id=%L',worker),'42501');
  perform pg_temp.expect(format('update public.worker_profiles set availability_status=''available'' where id=%L',worker),'42501');
  perform pg_temp.expect(format('update public.worker_profiles set service_zone_id=''centro'' where id=%L',worker),'42501');
  perform pg_temp.expect(format('insert into public.worker_locations(worker_id,lat,lng,source) values(%L,-17.78,-63.18,''manual'')',worker),'42501');
  perform pg_temp.expect('select public.capture_professional_location(91,-63.18,12,now())','22023');
  perform pg_temp.expect('select public.capture_professional_location(-17.78,-63.18,12,now()-interval ''1 hour'')','22023');
  perform pg_temp.expect(format('select public.save_private_identity_attachment(''selfie'',%L)',worker||'/face.jpg'),'22023');
  perform pg_temp.expect(format('select public.save_private_identity_attachment(''id_front'',%L)',other_worker||'/front.jpg'),'22023');
  perform public.save_professional_identity_number('12345678 LP');
  perform public.save_private_identity_attachment('id_front',worker||'/front.jpg');
  perform public.save_private_identity_attachment('id_back',worker||'/back.jpg');
  perform public.accept_professional_face_notice('2026-12-02-v1');
  perform public.save_private_identity_attachment('selfie',worker||'/face.jpg');
  perform pg_temp.expect('select public.submit_identity_verification()','22023');
  perform public.capture_professional_location(-17.78,-63.18,900,capture_time);
  assert (public.professional_security_status()->'location'->>'accuracy_m')::integer=900, 'Reported accuracy available to owner';
  assert not (public.professional_security_status()->'location' ? 'lat'), 'Owner response omits stored exact coordinates';
  perform pg_temp.expect('select public.submit_identity_verification()','22023');
  perform public.capture_professional_location(-17.78,-63.18,10,capture_time+interval '1 second');
  perform public.capture_professional_location(-17.78,-63.18,10,capture_time+interval '1 second');
  assert public.submit_identity_verification()='pending' and public.submit_identity_verification()='pending', 'Submit is idempotent';
  perform pg_temp.expect('delete from public.registration_locations','42501');
  perform pg_temp.expect(format('update public.worker_profiles set profession=''Modificado'' where id=%L',worker),'42501');
  perform pg_temp.expect(format('delete from public.worker_categories where worker_id=%L',worker),'42501');
  reset role;
  select verification_request_id into submit_id from public.worker_profiles where id=worker;
  assert (select s.photo_review_id=initial_photo and s.photo_url is null from public.professional_submissions s where s.id=submit_id);
  assert (select avatar_url is null from public.profiles where id=worker);
  assert (select count(*)=2 from public.registration_locations where worker_id=worker), 'Original history and retry unchanged';
  assert (select count(*)=2 from public.security_alerts where worker_id=worker and kind='geofence' and details->>'check'='inside'), 'Both active fences match';
  assert (select count(*)=2 from public.security_alerts where worker_id=worker and kind='geofence' and details->>'check'='uncertain'), 'Accuracy creates uncertainty';

  perform pg_temp.assume(admin,'aal2');
  situation := public.admin_security_case(worker);
  assert situation->>'case_id'=submit_id::text and jsonb_array_length(situation->'locations')=2,'Admin record includes private location history';
  assert situation->>'document_last_four'='78LP', 'Protected number projection';
  assert not situation ? 'document_fingerprint', 'Fingerprint not delivered to UI';
  assert (public.admin_pending_worker_avatar(worker)->>'id')::uuid=initial_photo;
  perform pg_temp.expect(format('select public.prepare_worker_photo_publication(%L,%L,%L)',admin,initial_photo,'Prueba sintética'),'42501');
  perform public.admin_professional_decision(worker,submit_id,'start',null);
  perform pg_temp.expect(format('select public.admin_professional_decision(%L,%L,''approve'',''Revisión de prueba'',%L)',worker,submit_id,checks),'22023');
  for flag in select (item->>'id')::uuid from jsonb_array_elements(situation->'alerts') item loop
    perform public.admin_resolve_security_alert(flag,'Evidencia geográfica revisada en prueba local');
  end loop;
  perform pg_temp.expect(format('select public.admin_professional_decision(%L,%L,''approve'',''Foto pendiente'',%L)',worker,submit_id,checks),'22023');
  reset role;
  set local role service_role;
  assert (select count(*)=3 from unnest(array['id_front','id_back','selfie']::public.identity_document_kind[]) k
    cross join lateral public.security_review_file(admin,p_worker_id=>worker,p_request_id=>submit_id,p_kind=>k));
  assert not exists(select 1 from public.security_review_file(admin,p_worker_id=>other_worker,p_request_id=>submit_id,p_kind=>'id_front'));
  assert exists(select 1 from public.security_review_file(admin,p_document_id=>certificate_id) where bucket_id='worker-certificates');
  assert exists(select 1 from public.security_worker_photo_file(admin,initial_photo) where bucket_id='worker-photo-review' and object_name=initial_path);
  perform pg_temp.expect(format('select public.security_review_file(%L,p_document_id=>%L)',client,certificate_id),'42501');
  situation := public.prepare_worker_photo_publication(admin,initial_photo,'Rostro comprobado con datos de prueba');
  old_avatar := 'https://qa.invalid/storage/v1/object/public/avatars/'||(situation->>'destination');
  perform pg_temp.expect(format('select public.finish_worker_photo_publication(%L,%L,%L)',admin,initial_photo,old_avatar),'22023');
  insert into storage.objects(bucket_id,name) values('avatars',situation->>'destination');
  perform public.finish_worker_photo_publication(admin,initial_photo,old_avatar);
  assert public.prepare_worker_photo_publication(admin,initial_photo,'Reintento sintético') @> '{"published":true}';
  reset role;
  perform pg_temp.assume(admin,'aal2');
  perform pg_temp.expect(format('select public.admin_professional_decision(%L,%L,''approve'',''Falta comprobación'',%L)',worker,submit_id,checks-'photo_appropriate'),'22023');
  perform public.admin_professional_decision(worker,submit_id,'approve','Comprobaciones manuales realizadas en prueba',checks);
  reset role;

  perform pg_temp.assume(other_worker);
  assert not exists(select 1 from storage.objects where bucket_id='worker-photo-review' and name=initial_path);
  assert not exists(select 1 from storage.objects where bucket_id='worker-certificates' and name like worker::text||'/%');
  perform public.save_professional_identity_number('12345678-LP');
  perform public.save_private_identity_attachment('id_front',other_worker||'/front.jpg');
  perform public.save_private_identity_attachment('id_back',other_worker||'/back.jpg');
  perform public.accept_professional_face_notice('2026-12-02-v1');
  perform public.save_private_identity_attachment('selfie',other_worker||'/face.jpg');
  perform public.capture_professional_location(-17.79,-63.19,12,clock_timestamp());
  assert public.submit_identity_verification()='pending','Possible duplicate permits review';
  reset role;
  select verification_request_id into other_submit from public.worker_profiles where id=other_worker;
  select id into flag from public.security_alerts where worker_id=other_worker and kind='document_duplicate';
  assert flag is not null,'Possible duplicate generates a private alert';
  perform pg_temp.assume(admin,'aal2');
  perform public.admin_resolve_security_alert(flag,'Possible duplicate reviewed in test');
  perform pg_temp.expect(format('select public.admin_professional_decision(%L,%L,''approve'',''Revisión de prueba'',%L)',other_worker,other_submit,checks),'23505');
  perform public.admin_professional_decision(other_worker,other_submit,'replace_photo','Sustituir la foto por un retrato.',checks);
  assert public.admin_security_case(other_worker)->'photo'='null'::jsonb;
  reset role;

  perform pg_temp.assume(worker);
  update public.worker_profiles set availability_status='available',service_zone_id='centro' where id=worker;
  insert into public.worker_locations(worker_id,lat,lng,source) values(worker,-17.785,-63.18,'manual');
  assert (select total=1 from public.browse_worker_directory(p_city_only=>true)), 'Only approved worker in city';
  assert (select total=1 from public.browse_worker_directory(p_lat=>-17.78,p_lng=>-63.18)), 'Approved worker in local results';
  reset role;
  assert (select count(*)=2 and min(lat)=-17.78 and max(lat)=-17.78 from public.registration_locations where worker_id=worker),'Changing coverage preserves security coordinates';

  perform pg_temp.assume(worker);
  insert into storage.objects(bucket_id,name) values('worker-photo-review',replacement_path);
  proposal := (public.stage_private_worker_photo(replacement_path,true)->>'id')::uuid;
  assert (select avatar_url=old_avatar from public.get_public_worker(worker)), 'Current public photo remains while reviewing';
  reset role;
  perform pg_temp.assume(admin,'aal2');
  assert proposal=(public.admin_pending_worker_avatar(worker)->>'id')::uuid;
  perform public.admin_reject_private_worker_photo(proposal,'Usar otro retrato en la prueba');
  reset role;
  perform pg_temp.assume(worker);
  assert public.my_pending_worker_photo()->>'correction'='Usar otro retrato en la prueba';
  assert (select avatar_url=old_avatar from public.get_public_worker(worker)), 'Current public photo remains after replacement request';
  reset role;

  perform pg_temp.assume(client);
  assert public.create_service_request(request_id,worker,'plumbing','Trabajo de prueba local',current_date+2,time '12:00','Domicilio sintético',null,80)=request_id;
  select current_offer_id into request_offer from public.service_requests where id=request_id;
  reset role;
  perform pg_temp.assume(worker);
  perform public.respond_service_request(request_id,1,'accept',request_offer,null,null);
  code := public.service_presence_status(request_id)->>'code';
  assert code ~ '^[0-9]{6}$','Six-digit shared code';
  perform pg_temp.expect(format('select public.confirm_service_presence(%L,%L)',request_id,code),'42501');
  reset role;
  perform pg_temp.assume(outsider);
  assert public.service_presence_status(request_id) is null,'Outsider cannot see contract code';
  perform pg_temp.expect('select * from public.service_presence','42501');
  assert not exists(select 1 from storage.objects where bucket_id='identity-documents'),'Clients cannot read private captures';
  perform pg_temp.expect(format('select public.submit_security_report(%L,%L,%L,''fraud'',''Reporte sintético fuera del contrato'')',gen_random_uuid(),worker,request_id),'42501');
  reset role;

  insert into public.service_journeys(request_id,worker_id,status,started_at,ended_at) values(request_id,worker,'arrived',now(),now());
  insert into storage.objects(bucket_id,name) values('security-evidence',path);
  perform pg_temp.assume(client);
  assert public.service_presence_status(request_id)->>'code'=code,'Both participants see the same code';
  perform pg_temp.expect(format('select public.complete_service_request(%L)',request_id),'42501');
  for i in 1..4 loop assert public.confirm_service_presence(request_id,'xxxxxx')='incorrect'; end loop;
  assert public.confirm_service_presence(request_id,'xxxxxx')='locked' and public.confirm_service_presence(request_id,code)='locked','Server throttles attempts';
  assert public.submit_security_report(report_id,worker,request_id,'advance_payment','Solicitud sintética de pago por adelantado',path)=report_id;
  assert public.submit_security_report(report_id,worker,request_id,'advance_payment','Reintento sintético del mismo reporte')=report_id;
  assert jsonb_array_length(public.my_security_reports(worker,request_id))=1,'Reporter history available to writer';
  perform pg_temp.expect(format('select public.submit_security_report(%L,%L,%L,''advance_payment'',''Segundo reporte de prueba local'')',gen_random_uuid(),worker,request_id),'P0001');
  perform public.set_security_block(worker,true,request_id);
  assert public.has_security_block(worker);
  perform pg_temp.expect(format('select public.create_service_request(%L,%L,''plumbing'',''Trabajo bloqueado de prueba'',current_date+2,time ''12:00'',''Domicilio sintético'',null,80)',second_request,worker),'42501');
  assert public.get_service_request(request_id) is not null,'Block preserves existing contract access';
  perform public.set_security_block(worker,false,request_id);
  reset role;
  update public.service_presence set retry_after=now()-interval '1 second' where service_presence.request_id=security_integral.request_id;

  perform pg_temp.assume(client);
  assert public.confirm_service_presence(request_id,code)='started';
  assert public.confirm_service_presence(request_id,code)='started','Confirmation retries are idempotent';
  assert public.service_presence_status(request_id)->>'code' is null,'Code removed after use';
  perform public.complete_service_request(request_id);
  perform public.submit_worker_review(request_id,5,'Servicio de prueba completado');
  assert public.create_service_request(second_request,worker,'plumbing','Segundo trabajo de prueba local',current_date+2,time '12:00','Domicilio sintético',null,80)=second_request;
  select current_offer_id into request_offer from public.service_requests where id=second_request;
  reset role;
  perform pg_temp.assume(worker);
  perform public.respond_service_request(second_request,1,'accept',request_offer,null,null);
  reset role;
  update public.service_presence set expires_at=now()-interval '1 second' where service_presence.request_id=second_request;
  perform pg_temp.assume(client);
  assert public.service_presence_status(second_request)->>'code' is null and (public.service_presence_status(second_request)->>'renewable')::boolean,'Expired code is hidden';
  perform public.renew_service_presence(second_request);
  assert public.service_presence_status(second_request)->>'code' ~ '^[0-9]{6}$','Client can renew an expired code';
  reset role;
  perform pg_temp.assume(worker);
  perform public.finish_service_journey(second_request,'cancel');
  assert public.service_presence_status(second_request)->>'invalidated_at' is not null and public.service_presence_status(second_request)->>'code' is null,'Cancelling journey invalidates code';
  reset role;

  perform pg_temp.assume(admin,'aal2');
  assert jsonb_array_length(public.admin_security_reports()->'reports')=1,'Admin receives reports';
  perform public.admin_review_security_report(report_id,'received','resolved','Incidente sintético revisado');
  perform public.admin_preserve_report_evidence(report_id,true,'Retención de prueba justificada');
  perform public.admin_set_security_suspension(worker,true,'Suspensión administrativa de prueba');
  reset role;
  set local role service_role;
  assert exists(select 1 from public.security_report_file(admin,report_id) where bucket_id='security-evidence' and object_name=path);
  assert not exists(select 1 from public.security_report_file(admin,gen_random_uuid()));
  reset role;
  perform pg_temp.assume(client);
  assert not exists(select 1 from public.get_public_worker(worker)),'Suspended workers are private';
  assert not exists(select 1 from storage.objects where bucket_id in ('identity-documents','worker-certificates','worker-photo-review'));
  assert public.get_service_request(request_id) is not null,'Completed history remains available';
  perform pg_temp.expect('delete from public.security_audit','42501');
  reset role;
  assert (select count(*)=1 from public.security_audit a where a.resource_id=request_id and a.action='service_presence_confirmed'),'Single audited start';
  assert (select count(*)=1 from public.security_audit a where a.resource_id=report_id and a.action='report_received'),'Single audited report';
  assert (select count(*)=1 from public.security_audit a where a.resource_id=report_id and a.action='report_evidence_accessed');
  assert (select count(*)=3 from public.security_audit a where a.resource_id=submit_id and a.action='review_file_accessed');
  assert not exists(select 1 from public.security_evidence_due() where object_name=path),'New or held evidence excluded from purge';
  perform pg_temp.assume(admin,'aal2');
  perform public.admin_set_security_suspension(worker,false,'Fin de suspensión sintética');
  assert exists(select 1 from public.get_public_worker(worker));
  perform public.admin_professional_decision(worker,submit_id,'replace_photo','Solicitar un nuevo retrato de prueba',checks);
  assert not exists(select 1 from public.get_public_worker(worker));
  assert public.admin_security_case(worker)->'photo'='null'::jsonb;
  reset role;
end;
$$;

rollback;
