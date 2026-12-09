-- Ejecutar en una base desechable con todas las migraciones aplicadas.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
  worker uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  photo_path text := worker::text || '/avatar-' || gen_random_uuid()::text || '.webp';
  photo_id uuid;
  case_id uuid;
  dossier jsonb;
  denied_claims jsonb;
begin
  assert (select provolatile = 'v' from pg_proc where oid = 'public.admin_phase4_security_case(uuid)'::regprocedure),
    'PostgREST POST must run the audited RPC in a read-write transaction';
  assert not has_function_privilege('anon', 'public.admin_phase4_security_case(uuid)', 'EXECUTE');
  assert not has_table_privilege('authenticated', 'public.professional_submissions', 'SELECT');
  assert not has_table_privilege('authenticated', 'public.security_audit', 'INSERT');

  insert into auth.users(id,aud,role,email,raw_user_meta_data,raw_app_meta_data)
  values (worker,'authenticated','authenticated',worker || '@qa.invalid',
      '{"first_name":"Profesional","last_name":"Prueba","phone":"70000000","account_type":"worker"}','{}'),
    (reviewer,'authenticated','authenticated',reviewer || '@qa.invalid','{"first_name":"Administración","account_type":"client"}','{}');
  insert into public.administrators(user_id) values (reviewer);
  update public.worker_profiles set profession='Plomería',description='Instalación y reparación de tuberías de prueba.',
    experience_years=4,pricing_mode='quote' where id=worker;
  insert into public.worker_categories(worker_id,category_id) values (worker,'plumbing');
  insert into storage.objects(bucket_id,name) values ('worker-photo-review',photo_path),
    ('identity-documents',worker || '/front.jpg'), ('identity-documents',worker || '/back.jpg'), ('identity-documents',worker || '/face.jpg');

  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',worker,'aal','aal1')::text,true);
  photo_id := (public.stage_private_worker_photo(photo_path,true)->>'id')::uuid;
  perform public.save_professional_identity_number('12345678 LP');
  perform public.save_private_identity_attachment('id_front',worker || '/front.jpg');
  perform public.save_private_identity_attachment('id_back',worker || '/back.jpg');
  perform public.accept_professional_face_notice('2026-12-02-v1');
  perform public.save_private_identity_attachment('selfie',worker || '/face.jpg');
  perform public.capture_professional_location(-17.78,-63.18,10,clock_timestamp());
  assert public.submit_identity_verification() = 'pending';

  for denied_claims in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('sub',worker,'aal','aal2','amr','[{"method":"totp"}]'::jsonb),
    jsonb_build_object('sub',reviewer,'aal','aal1'),
    jsonb_build_object('sub',reviewer,'aal','aal2','amr','[{"method":"otp"}]'::jsonb)
  )) loop
    perform set_config('request.jwt.claims',denied_claims::text,true);
    begin
      perform public.admin_phase4_security_case(worker);
      raise exception 'Expected administrative TOTP requirement';
    exception when insufficient_privilege then
      if sqlerrm <> 'admin_aal2_required' then raise; end if;
    end;
  end loop;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',reviewer,'aal','aal2','amr','[{"method":"totp"}]'::jsonb)::text,true);
  assert public.admin_has_aal2();
  assert public.admin_security_queue(p_status=>'pending') @> jsonb_build_array(jsonb_build_object('worker_id',worker));
  dossier := public.admin_phase4_security_case(worker);
  case_id := (dossier->>'case_id')::uuid;
  assert case_id is not null and dossier->>'status' = 'pending';
  assert dossier->'suspension_id' = 'null'::jsonb and dossier->'photo' = 'null'::jsonb;
  assert dossier->'files' @> '["id_front","id_back","selfie"]'::jsonb;
  assert not (dossier ? 'document_fingerprint');
  assert (public.admin_pending_worker_avatar(worker)->>'id')::uuid = photo_id;
  assert public.admin_phase4_security_case(gen_random_uuid()) is null;
  reset role;

  assert (select count(*) = 1 from public.security_audit a
    where a.actor_id=reviewer and a.action='case_accessed' and a.resource_id=case_id),
    'Exactly one audit entry for the authorized dossier access';
end;
$$;

rollback;
