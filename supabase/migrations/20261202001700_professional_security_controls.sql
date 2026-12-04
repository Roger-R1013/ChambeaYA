begin;

create function public.security_record(p_action text, p_resource uuid, p_reason text default null, p_details jsonb default '{}')
returns void language sql set search_path = '' as $$
  insert into public.security_audit (actor_id, action, resource_id, reason, details)
  values (auth.uid(), p_action, p_resource, p_reason, p_details);
$$;

create or replace function public.require_admin()
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() or coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise exception 'admin_aal2_required' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

create function public.admin_has_aal2()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() and coalesce(auth.jwt()->>'aal', '') = 'aal2';
$$;

create function public.security_is_suspended(p_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.account_suspensions s where s.user_id = p_id and s.lifted_at is null
    and (s.until_at is null or s.until_at > now()));
$$;

create or replace view public.worker_directory_profiles as
select w.id, p.first_name, nullif(left(btrim(p.last_name), 1), '') || '.' as last_initial,
       p.avatar_url, w.profession, w.description, w.experience_years, w.service_radius_km,
       w.availability_status, true as is_verified, w.pricing_mode, w.base_rate_bob, z.name as zone_name
from public.worker_profiles w
join public.profiles p on p.id = w.id and p.account_type = 'worker'
left join public.service_zones z on z.id = w.service_zone_id and z.is_active
where w.verification_status = 'verified' and not public.security_is_suspended(w.id)
  and w.profession is not null and w.description is not null and w.experience_years is not null;

-- Las integraciones aún usan este contrato histórico. Se limita a la proyección aprobada y a la inicial pública del apellido.
create or replace function public.get_public_workers(p_category_id text default null)
returns table (id uuid, first_name text, last_name text, avatar_url text, profession text, description text,
  experience_years smallint, service_radius_km smallint, verification_status public.verification_status,
  availability_status public.availability_status, category_ids text[])
language sql stable security definer set search_path = '' as $$
  select w.id, w.first_name, w.last_initial, w.avatar_url, w.profession, w.description, w.experience_years,
    w.service_radius_km, 'verified'::public.verification_status, w.availability_status,
    array_agg(c.id order by c.id)
  from public.worker_directory_profiles w join public.worker_categories wc on wc.worker_id=w.id
  join public.categories c on c.id=wc.category_id and c.is_active
  group by w.id, w.first_name, w.last_initial, w.avatar_url, w.profession, w.description,
    w.experience_years, w.service_radius_km, w.availability_status
  having p_category_id is null or bool_or(c.id=p_category_id)
  order by case w.availability_status when 'available' then 0 when 'busy' then 1 else 2 end, w.first_name, w.id;
$$;

create function public.security_worker_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if ((new.availability_status <> 'offline' and new.availability_status is distinct from old.availability_status)
      or new.service_zone_id is distinct from old.service_zone_id)
    and (new.verification_status <> 'verified' or public.security_is_suspended(new.id)) then
    raise exception 'professional_approval_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
update public.worker_profiles set availability_status='offline'
where verification_status <> 'verified' and availability_status <> 'offline';
create trigger worker_profiles_security_gate before update of availability_status,service_zone_id
on public.worker_profiles for each row execute function public.security_worker_gate();

create function public.security_shared_location_gate()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status public.verification_status;
begin
  select w.verification_status into v_status from public.worker_profiles w where w.id = new.worker_id for share;
  if v_status is distinct from 'verified' or public.security_is_suspended(new.worker_id) then
    raise exception 'professional_approval_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger worker_locations_security_gate before insert or update on public.worker_locations
for each row execute function public.security_shared_location_gate();

create or replace function public.identity_documents_editable()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.worker_profiles w where w.id=auth.uid()
    and w.verification_status in ('unverified','rejected','corrections'));
$$;

create or replace function public.lock_editable_identity_document()
returns trigger language plpgsql set search_path = '' as $$
declare v_owner uuid := case when tg_op='DELETE' then old.worker_id else new.worker_id end;
declare v_status public.verification_status;
begin
  if current_user = 'authenticated' and v_owner = auth.uid() then
    select w.verification_status into v_status from public.worker_profiles w where w.id=v_owner for update;
    if v_status is null or v_status not in ('unverified','rejected','corrections') then
      raise exception 'verification_not_editable' using errcode='42501';
    end if;
    if tg_op='INSERT' and split_part(new.storage_path,'/',1) <> v_owner::text then
      raise exception 'invalid_document_owner' using errcode='42501';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.track_verification_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_event public.identity_verification_event;
begin
  if new.verification_status is not distinct from old.verification_status then return new; end if;
  case new.verification_status
    when 'pending' then
      v_event := 'submitted';
      if new.verification_request_id is null or new.verification_request_id is not distinct from old.verification_request_id then
        new.verification_request_id := gen_random_uuid();
      end if;
      new.verification_submitted_at := now(); new.verification_reviewed_at := null; new.verification_note := null;
    when 'verified' then v_event := 'approved'; new.verification_reviewed_at := now();
    when 'rejected' then v_event := 'rejected'; new.verification_reviewed_at := now();
    when 'in_review' then return new;
    when 'corrections' then return new;
    else v_event := 'reset'; new.verification_submitted_at := null; new.verification_reviewed_at := null;
  end case;
  insert into public.identity_verification_events(worker_id,event,note,reviewer_id)
  values(new.id,v_event,case when v_event in ('approved','rejected') then new.verification_note end,
    case when v_event in ('approved','rejected') and public.is_admin() then auth.uid() end);
  return new;
end;
$$;

create function public.security_professional_draft()
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid; v_worker uuid := auth.uid(); v_status public.verification_status;
begin
  select w.verification_status into v_status from public.worker_profiles w where w.id=v_worker for update;
  if not found or v_status not in ('unverified','rejected','corrections') or public.security_is_suspended(v_worker) then
    raise exception 'verification_not_editable' using errcode='42501';
  end if;
  select s.id into v_id from public.professional_submissions s where s.worker_id=v_worker and s.submitted_at is null;
  if v_id is null then
    insert into public.professional_submissions(worker_id) values(v_worker) returning id into v_id;
  end if;
  return v_id;
end;
$$;

create function public.security_phone_confirmed(p_worker uuid)
returns timestamptz language sql stable set search_path = '' as $$
  select u.phone_confirmed_at from auth.users u join public.profiles p on p.id=u.id
  where u.id=p_worker and u.phone_confirmed_at is not null and p.phone is not null
    and ltrim(u.phone,'+') = '591' || right(p.phone,8);
$$;

create function public.professional_security_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status',w.verification_status,'note',w.verification_note,
    'suspended',public.security_is_suspended(w.id),'draft_id',d.id,
    'location', (select jsonb_build_object('accuracy_m',g.accuracy_m,'received_at',g.received_at)
      from public.registration_locations g where g.submission_id = d.id order by g.id desc limit 1),
    'document_registered',d.document_fingerprint is not null,
    'face_recorded',exists(select 1 from public.identity_documents f where f.worker_id=w.id and f.kind='selfie' and f.storage_path=d.face_path),
    'face_notice_accepted',d.face_notice_at is not null,
    'face_exception',d.face_exception is not null,'location_exception',d.location_exception is not null,
    'assistance_requested', d.assistance_requested_at is not null,
    'phone_verified',public.security_phone_confirmed(w.id) is not null,
    'phone_required',(select require_confirmed_phone from public.security_settings where singleton))
  from public.worker_profiles w left join public.professional_submissions d
    on d.worker_id=w.id and d.submitted_at is null where w.id=auth.uid();
$$;

create function public.save_professional_identity_number(p_number text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_normalized text := upper(regexp_replace(btrim(coalesce(p_number,'')), '[ .-]+', '', 'g'));
declare v_id uuid := public.security_professional_draft(); v_key bytea;
begin
  if char_length(p_number)>40 or v_normalized !~ '^[0-9]{4,14}[A-Z0-9]{0,4}$' then
    raise exception 'identity_number_invalid' using errcode='22023';
  end if;
  select document_key into strict v_key from public.security_settings where singleton;
  update public.professional_submissions set document_fingerprint=extensions.hmac(convert_to('BO:CI:'||v_normalized,'UTF8'),v_key,'sha256'),
    document_last_four=right(v_normalized,4) where id=v_id;
end;
$$;

create function public.accept_professional_face_notice(p_version text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public.security_professional_draft();
begin
  if p_version is distinct from '2026-12-02-v1' then raise exception 'privacy_notice_invalid' using errcode='22023'; end if;
  update public.professional_submissions set face_notice_version=p_version,face_notice_at=clock_timestamp()
  where id=v_id and face_notice_at is null;
  if found then perform public.security_record('face_notice_accepted',v_id,null,jsonb_build_object('version',p_version)); end if;
end;
$$;

create function public.register_professional_face(p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public.security_professional_draft();
begin
  if not exists (select 1 from public.identity_documents d join storage.objects o
    on o.bucket_id='identity-documents' and o.name=d.storage_path where d.worker_id=auth.uid() and d.kind='selfie'
    and d.storage_path=p_path and split_part(d.storage_path,'/',1)=auth.uid()::text) then
    raise exception 'face_capture_missing' using errcode='22023';
  end if;
  update public.professional_submissions s set face_path=p_path,face_captured_at=clock_timestamp()
  where s.id=v_id and s.face_notice_at is not null;
  if not found then raise exception 'privacy_notice_required' using errcode='22023'; end if;
  perform public.security_record('face_capture_received',v_id);
end;
$$;

create function public.request_professional_assistance(p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public.security_professional_draft(); v_reason text := btrim(p_reason);
begin
  if v_reason is null or char_length(v_reason) not between 10 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  update public.professional_submissions set assistance_requested_at=clock_timestamp(),assistance_reason=v_reason
  where id=v_id and assistance_requested_at is null;
  if found then
    insert into public.security_alerts(worker_id,submission_id,kind,rule,level)
    values(auth.uid(),v_id,'assistance','assistance_request','check');
    perform public.security_record('assistance_requested',v_id);
  end if;
end;
$$;

-- La geometría del polígono usa pares longitud/latitud y una aproximación local de la distancia en límites inciertos.
create function public.security_geofence_match(p_geometry jsonb,p_lat double precision,p_lng double precision,p_accuracy double precision)
returns text language plpgsql immutable set search_path = '' as $$
declare v_number double precision; v_point point := point(p_lng*cos(radians(p_lat)),p_lat);
declare v_points point[]; v_polygon polygon; v_index integer; v_inside boolean;
begin
  if p_geometry->>'type'='circle' then
    v_number := public.haversine_km(p_lat,p_lng,(p_geometry->>'lat')::double precision,(p_geometry->>'lng')::double precision)*1000
      -(p_geometry->>'radius_m')::double precision;
    if abs(v_number)<=p_accuracy then return 'uncertain'; end if;
    if v_number<0 then return 'inside'; end if;
  else
    select array_agg(point((x.val->>0)::double precision*cos(radians(p_lat)),(x.val->>1)::double precision) order by x.n)
    into v_points from jsonb_array_elements(p_geometry->'points') with ordinality x(val,n);
    v_polygon := ('(' || array_to_string(v_points,',') || ')')::polygon;
    v_inside := v_point <@ v_polygon;
    for v_index in 1..cardinality(v_points) loop
      v_number := (v_point <-> lseg(v_points[v_index],v_points[1+v_index%cardinality(v_points)]))*111000;
      if v_number <= p_accuracy then return 'uncertain'; end if;
    end loop;
    if v_inside then return 'inside'; end if;
  end if;
  return null;
end;
$$;

create function public.capture_professional_location(p_lat double precision,p_lng double precision,p_accuracy double precision,p_captured_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public.security_professional_draft(); v_record public.registration_locations%rowtype;
begin
  if p_lat is null or p_lng is null or p_accuracy is null or p_captured_at is null
    or p_lat not between -90 and 90 or p_lng not between -180 and 180 or p_accuracy not between 0 and 50000
    or p_captured_at < clock_timestamp()-interval '5 minutes' or p_captured_at > clock_timestamp()+interval '1 minute' then
    raise exception 'registration_location_invalid' using errcode='22023';
  end if;
  select g.* into v_record from public.registration_locations g where g.submission_id=v_id order by g.id desc limit 1;
  if v_record.id is not null and v_record.captured_at=p_captured_at and v_record.lat=p_lat and v_record.lng=p_lng and v_record.accuracy_m=p_accuracy then
    return jsonb_build_object('accuracy_m',v_record.accuracy_m,'received_at',v_record.received_at);
  end if;
  if (select count(*) from public.registration_locations g where g.worker_id=auth.uid() and g.received_at>clock_timestamp()-interval '1 hour')>=12 then
    raise exception 'registration_location_rate_limit' using errcode='P0001';
  end if;
  insert into public.registration_locations(submission_id,worker_id,lat,lng,accuracy_m,captured_at,rules_evaluated)
    values(v_id,auth.uid(),p_lat,p_lng,p_accuracy,p_captured_at,(select count(*) from public.security_geofences f where f.active)) returning * into v_record;
  if p_accuracy>250 then
    insert into public.security_alerts(worker_id,submission_id,kind,rule,level,details)
    values(auth.uid(),v_id,'location_accuracy','accuracy_over_250m','check',jsonb_build_object('capture',v_record.id));
  end if;
  if p_lat not between -18.30 and -17.20 or p_lng not between -63.70 and -62.70 then
    insert into public.security_alerts(worker_id,submission_id,kind,rule,level,details)
    values(auth.uid(),v_id,'outside_service_area','outside_metropolitan_bounds','check',jsonb_build_object('capture',v_record.id));
  end if;
  insert into public.security_alerts(worker_id,submission_id,kind,rule,level,details)
    select auth.uid(),v_id,'geofence','geofence_v1',case when m.match='inside' then 'priority' else 'check' end,
      jsonb_build_object('fence_id',f.id,'version',f.version,'check',m.match,'capture',v_record.id)
    from public.security_geofences f cross join lateral (
      select public.security_geofence_match(f.geometry,p_lat,p_lng,p_accuracy) as match
    ) m where f.active and m.match is not null;
  perform public.security_record('location_received',v_id,null,jsonb_build_object('capture',v_record.id));
  return jsonb_build_object('accuracy_m',v_record.accuracy_m,'received_at',v_record.received_at);
end;
$$;

create function public.security_identity_complete(p_case public.professional_submissions)
returns boolean language sql stable set search_path = '' as $$
  select (select count(*) from public.identity_documents d join storage.objects o
    on o.bucket_id='identity-documents' and o.name=d.storage_path where d.worker_id=p_case.worker_id
    and split_part(d.storage_path,'/',1)=p_case.worker_id::text and d.kind in ('id_front','id_back'))=2
    and (p_case.face_exception is not null or (p_case.face_notice_at is not null and exists (
      select 1 from public.identity_documents d join storage.objects o on o.bucket_id='identity-documents' and o.name=d.storage_path
      where d.worker_id=p_case.worker_id and d.kind='selfie' and d.storage_path=p_case.face_path
    )));
$$;

create function public.security_professional_profile_complete(p_worker uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.worker_profiles w join public.profiles p on p.id=w.id where w.id=p_worker
    and nullif(btrim(p.last_name),'') is not null and p.phone is not null and p.avatar_url is not null
    and exists(select 1 from storage.objects o where o.bucket_id='avatars' and split_part(o.name,'/',1)=p_worker::text
      and right(p.avatar_url,length('/storage/v1/object/public/avatars/'||o.name))='/storage/v1/object/public/avatars/'||o.name)
    and w.profession is not null and w.description is not null and w.experience_years is not null and w.pricing_mode is not null
    and (w.pricing_mode='quote' or w.base_rate_bob is not null)
    and exists(select 1 from public.worker_categories wc join public.categories c on c.id=wc.category_id and c.is_active where wc.worker_id=w.id));
$$;

create or replace function public.submit_identity_verification()
returns public.verification_status language plpgsql security definer set search_path = '' as $$
declare v_worker uuid := auth.uid(); v_status public.verification_status; v_case public.professional_submissions%rowtype;
declare v_avatar text; v_phone timestamptz; v_accuracy double precision; v_case_id uuid;
begin
  select w.verification_status into v_status from public.worker_profiles w where w.id=v_worker for update;
  if v_status in ('pending','in_review') then return v_status; end if;
  v_case_id := public.security_professional_draft();
  select * into strict v_case from public.professional_submissions s where s.id=v_case_id;
  select p.avatar_url into v_avatar from public.profiles p where p.id=v_worker for share;
  if not public.security_professional_profile_complete(v_worker) then
    raise exception 'professional_profile_incomplete' using errcode='22023';
  end if;
  if v_case.document_fingerprint is null or not public.security_identity_complete(v_case) then
    raise exception 'identity_documents_incomplete' using errcode='22023';
  end if;
  if v_case.location_exception is null then
    select g.accuracy_m into v_accuracy from public.registration_locations g where g.submission_id=v_case.id
      and g.received_at >= now()-interval '24 hours' order by g.id desc limit 1;
    if not found then raise exception 'registration_location_required' using errcode='22023'; end if;
    if v_accuracy>250 then raise exception 'registration_location_imprecise' using errcode='22023'; end if;
  end if;
  v_phone := public.security_phone_confirmed(v_worker);
  if v_phone is null and (select require_confirmed_phone from public.security_settings where singleton) then
    raise exception 'professional_phone_required' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(encode(v_case.document_fingerprint,'hex'),301));
  if exists(select 1 from public.professional_submissions s where s.worker_id<>v_worker and s.submitted_at is not null
    and s.document_fingerprint=v_case.document_fingerprint) then
    insert into public.security_alerts(worker_id,submission_id,kind,rule,level)
    values(v_worker,v_case.id,'document_duplicate','same_identity_document','priority');
  end if;
  update public.professional_submissions set submitted_at=clock_timestamp(),photo_url=v_avatar,phone_confirmed_at=v_phone where id=v_case.id;
  update public.worker_profiles set verification_status='pending',verification_request_id=v_case.id where id=v_worker;
  perform public.security_record('professional_submitted',v_case.id);
  return 'pending';
end;
$$;

create function public.purge_professional_locations()
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_count bigint;
begin
  delete from public.registration_locations g where g.received_at < now()-make_interval(days =>
    (select location_retention_days from public.security_settings where singleton));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.security_record(text,uuid,text,jsonb),public.security_is_suspended(uuid),public.security_worker_gate(),
  public.security_shared_location_gate(),public.security_professional_draft(),public.security_phone_confirmed(uuid),
  public.security_geofence_match(jsonb,double precision,double precision,double precision),public.security_identity_complete(public.professional_submissions),
  public.security_professional_profile_complete(uuid)
from public,anon,authenticated,service_role;
revoke execute on function public.admin_has_aal2(),public.professional_security_status(),public.save_professional_identity_number(text),
  public.accept_professional_face_notice(text),public.register_professional_face(text),public.request_professional_assistance(text),
  public.capture_professional_location(double precision,double precision,double precision,timestamptz),public.purge_professional_locations()
from public,anon,authenticated,service_role;
grant execute on function public.admin_has_aal2(),public.professional_security_status(),public.save_professional_identity_number(text),
  public.accept_professional_face_notice(text),public.register_professional_face(text),public.request_professional_assistance(text),
  public.capture_professional_location(double precision,double precision,double precision,timestamptz) to authenticated;
grant execute on function public.purge_professional_locations() to service_role;

commit;
