begin;

alter table public.security_settings add column phone_otp_enabled boolean not null default false;

-- Un factor telefónico confirmado debe pertenecer a esta cuenta de Auth y coincidir con el número actual del perfil.
create or replace function public.security_phone_confirmed(p_worker uuid)
returns timestamptz language sql stable set search_path = '' as $$
  select max(source.confirmed_at) from public.profiles p
  cross join lateral (
    select u.phone_confirmed_at as confirmed_at from auth.users u where u.id=p.id and ltrim(u.phone,'+')='591'||right(p.phone,8)
    union all
    select f.updated_at from auth.mfa_factors f where f.user_id=p.id and f.factor_type::text='phone'
      and f.status::text='verified' and ltrim(f.phone,'+')='591'||right(p.phone,8)
  ) source where p.id=p_worker and p.phone is not null;
$$;

create function public.phone_verification_enabled()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.phone_otp_enabled from public.security_settings s where s.singleton),false)
    and exists(select 1 from public.worker_profiles w where w.id=auth.uid());
$$;

create function public.admin_security_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return jsonb_build_object('pending',(select count(*) from public.worker_profiles w where w.verification_status='pending'),
    'in_review',(select count(*) from public.worker_profiles w where w.verification_status='in_review'),
    'corrections',(select count(*) from public.worker_profiles w where w.verification_status='corrections'),
    'approved',(select count(*) from public.worker_profiles w where w.verification_status='verified'),
    'rejected',(select count(*) from public.worker_profiles w where w.verification_status='rejected'),
    'suspended',(select count(*) from public.account_suspensions s where s.lifted_at is null and (s.until_at is null or s.until_at>now())),
    'geographic_alerts',(select count(*) from public.security_alerts a where a.resolved_at is null and a.kind in ('geofence','location_accuracy','outside_service_area')),
    'identity_alerts',(select count(*) from public.security_alerts a where a.resolved_at is null and a.kind in ('document_duplicate','assistance','sensitive_review','sensitive_change')));
end;
$$;

create function public.admin_security_queue(p_query text default '',p_status text default null,
  p_since timestamptz default null,p_alerts_only boolean default false,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.submitted_at desc nulls last,q.worker_id) from (
    select w.id as worker_id,p.full_name as name,w.verification_status as status,
      coalesce(d.id,w.verification_request_id) as case_id,coalesce(d.created_at,w.verification_submitted_at) as submitted_at,
      public.security_is_suspended(w.id) as suspended,
      (select count(*) from public.security_alerts a where a.worker_id=w.id and a.resolved_at is null) as alerts
    from public.worker_profiles w join public.profiles p on p.id=w.id
    left join public.professional_submissions d on d.worker_id=w.id and d.submitted_at is null
    where (p_status is null or w.verification_status::text=p_status or p_status='suspended' and public.security_is_suspended(w.id))
      and (nullif(btrim(p_query),'') is null or strpos(lower(p.full_name),lower(left(btrim(p_query),100)))>0)
      and (p_since is null or coalesce(d.created_at,w.verification_submitted_at)>=p_since)
      and (not coalesce(p_alerts_only,false) or exists(select 1 from public.security_alerts a where a.worker_id=w.id and a.resolved_at is null))
    order by submitted_at desc nulls last,w.id limit 26 offset greatest(coalesce(p_offset,0),0)
  ) q),'[]'::jsonb);
end;
$$;

create function public.admin_security_case(p_worker uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_admin(); v_result jsonb; v_id uuid;
begin
  if v_admin=p_worker then raise exception 'review_self_forbidden' using errcode='42501'; end if;
  select coalesce(d.id,w.verification_request_id) into v_id from public.worker_profiles w
  left join public.professional_submissions d on d.worker_id=w.id and d.submitted_at is null where w.id=p_worker;
  select jsonb_build_object(
    'worker_id',w.id,'case_id',v_id,'status',w.verification_status,'note',w.verification_note,
    'name',p.full_name,'email',u.email,'phone',p.phone,'phone_verified',public.security_phone_confirmed(w.id) is not null,
    'created_at',p.created_at,'photo',coalesce(s.photo_url,p.avatar_url),'profession',w.profession,'description',w.description,
    'experience_years',w.experience_years,'price',w.base_rate_bob,'pricing_mode',w.pricing_mode,
    'zone',z.name,'radius',w.service_radius_km,'availability',w.availability_status,'professional_location',
      (select jsonb_build_object('lat',l.lat,'lng',l.lng) from public.worker_locations l where l.worker_id=w.id),
    'document_last_four',s.document_last_four,'face_received',s.face_path is not null,'face_notice_at',s.face_notice_at,
    'face_captured_at',s.face_captured_at,'face_exception',s.face_exception,'location_exception',s.location_exception,
    'biometric',(select jsonb_build_object('provider',b.provider,'status',b.status,'liveness',b.liveness_result,'face',b.face_result)
      from public.professional_biometric_checks b where b.submission_id=v_id),
    'assistance_reason',s.assistance_reason,'submitted_at',s.submitted_at,'suspended',public.security_is_suspended(w.id),
    'categories',array(select c.name from public.worker_categories wc join public.categories c on c.id=wc.category_id where wc.worker_id=w.id),
    'certificates',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'status',c.review_status))
      from public.worker_certificates c where c.worker_id=w.id),'[]'::jsonb),
    'files',array(select d.kind::text from public.identity_documents d join storage.objects o
      on o.bucket_id='identity-documents' and o.name=d.storage_path where d.worker_id=w.id and
      ((w.verification_request_id=v_id and w.verification_status in ('pending','in_review','verified','rejected'))
        or (s.submitted_at is null and s.assistance_requested_at is not null))),
    'locations',coalesce((select jsonb_agg(to_jsonb(g)-'worker_id'-'submission_id' order by g.id desc) from (
      select l.* from public.registration_locations l where l.worker_id=w.id order by l.id desc limit 50) g),'[]'::jsonb),
    'alerts',coalesce((select jsonb_agg(to_jsonb(a)-'worker_id' order by a.created_at desc) from (
      select al.* from public.security_alerts al where al.worker_id=w.id order by al.resolved_at nulls first,al.created_at desc limit 100) a),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc) from (
      select a.action,a.reason,a.created_at from public.security_audit a where a.resource_id=w.id
        or a.resource_id in (select c.id from public.professional_submissions c where c.worker_id=w.id)
      order by a.created_at desc limit 50) h),'[]'::jsonb)
  ) into v_result
  from public.worker_profiles w join public.profiles p on p.id=w.id join auth.users u on u.id=w.id
  left join public.service_zones z on z.id=w.service_zone_id
  left join public.professional_submissions s on s.id=v_id where w.id=p_worker;
  if v_result is not null then perform public.security_record('case_accessed',coalesce(v_id,p_worker)); end if;
  return v_result;
end;
$$;

create function public.admin_professional_decision(p_worker uuid,p_case uuid,p_action text,p_note text,p_checks jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := public.require_admin(); v_worker public.worker_profiles%rowtype;
declare v_case public.professional_submissions%rowtype; v_note text := nullif(btrim(p_note),'');
begin
  if v_actor=p_worker then raise exception 'review_self_forbidden' using errcode='42501'; end if;
  if char_length(v_note)>500 or (p_action<>'start' and v_note is null) then
    raise exception 'invalid_review_note' using errcode='22023';
  end if;
  select w.* into v_worker from public.worker_profiles w where w.id=p_worker for update;
  if not found then raise exception 'review_not_pending' using errcode='P0002'; end if;
  select c.* into v_case from public.professional_submissions c where c.worker_id=p_worker and c.id=p_case;
  if p_action in ('location_exception','face_exception') then
    if v_case.id is null or v_case.submitted_at is not null or v_case.assistance_requested_at is null then
      raise exception 'review_not_pending' using errcode='P0002';
    end if;
    update public.professional_submissions set location_exception=case when p_action='location_exception' then v_note else location_exception end,
      face_exception=case when p_action='face_exception' then v_note else face_exception end where id=p_case;
  else
    if v_worker.verification_status not in ('pending','in_review') or v_worker.verification_request_id is distinct from p_case then
      raise exception 'review_not_pending' using errcode='P0002';
    end if;
    case p_action
      when 'start' then
        if v_worker.verification_status<>'pending' then return; end if;
        update public.worker_profiles set verification_status='in_review' where id=p_worker;
      when 'corrections' then
        update public.worker_profiles set verification_status='corrections',verification_note=v_note where id=p_worker;
        update public.professional_submissions set reviewed_at=clock_timestamp() where id=p_case;
        if v_case.id is not null then
          insert into public.professional_submissions(worker_id,document_fingerprint,document_last_four,face_path,face_notice_version,face_notice_at,face_captured_at)
          values(p_worker,v_case.document_fingerprint,v_case.document_last_four,v_case.face_path,v_case.face_notice_version,v_case.face_notice_at,v_case.face_captured_at);
        end if;
      when 'reject' then
        update public.worker_profiles set verification_status='rejected',verification_note=v_note where id=p_worker;
        update public.professional_submissions set reviewed_at=clock_timestamp() where id=p_case;
      when 'approve' then
        if v_case.id is null or v_case.submitted_at is null or v_case.document_fingerprint is null
          or not public.security_identity_complete(v_case) or not public.security_professional_profile_complete(p_worker) or public.security_is_suspended(p_worker)
          or not exists(select 1 from public.profiles p where p.id=p_worker and p.avatar_url is not null and p.avatar_url=v_case.photo_url)
          or (v_case.location_exception is null and not exists(select 1 from public.registration_locations g where g.submission_id=p_case and g.accuracy_m<=250))
          or ((select require_confirmed_phone from public.security_settings where singleton) and public.security_phone_confirmed(p_worker) is null)
          or not coalesce(p_checks @> '{"photo":true,"document":true,"face":true,"professional":true,"location":true}',false) then
          raise exception 'professional_case_incomplete' using errcode='22023';
        end if;
        if exists(select 1 from public.security_alerts a where a.worker_id=p_worker and a.resolved_at is null) then
          raise exception 'security_alerts_unresolved' using errcode='22023';
        end if;
        perform pg_advisory_xact_lock(hashtextextended(encode(v_case.document_fingerprint,'hex'),301));
        if exists(select 1 from public.professional_submissions c where c.document_fingerprint=v_case.document_fingerprint
          and c.worker_id<>p_worker and c.approved_at is not null) then
          raise exception 'duplicate_approved_document' using errcode='23505';
        end if;
        update public.professional_submissions set approved_at=null where worker_id=p_worker and approved_at is not null and id<>p_case;
        update public.professional_submissions set reviewed_at=clock_timestamp(),approved_at=clock_timestamp() where id=p_case;
        update public.worker_profiles set verification_status='verified',verification_note=v_note where id=p_worker;
      else raise exception 'invalid_security_action' using errcode='22023';
    end case;
  end if;
  perform public.security_record('professional_'||p_action,p_case,v_note,
    case when p_action='approve' then '{"manual_review":true}'::jsonb else '{}'::jsonb end);
end;
$$;

-- Elimina la vía de aprobación alternativa. La aprobación del expediente integral requiere la lista de comprobaciones completa.
revoke execute on function public.admin_review_identity(uuid,uuid,boolean,text) from authenticated;

create function public.admin_resolve_security_alert(p_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := public.require_admin(); v_reason text := btrim(p_reason); v_worker uuid;
begin
  if v_reason is null or char_length(v_reason) not between 5 and 500 then raise exception 'invalid_reason' using errcode='22023'; end if;
  select a.worker_id into v_worker from public.security_alerts a where a.id=p_id;
  if not found or v_worker=v_actor then raise exception 'alert_unavailable' using errcode='42501'; end if;
  perform 1 from public.worker_profiles w where w.id=v_worker for update;
  update public.security_alerts set resolved_at=clock_timestamp(),resolved_by=v_actor,resolution=v_reason
  where id=p_id and resolved_at is null;
  if found then perform public.security_record('alert_resolved',v_worker,v_reason,jsonb_build_object('alert_id',p_id)); end if;
end;
$$;

create function public.admin_security_geofences()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(f) || jsonb_build_object('pending_alerts',
      (select count(*) from public.security_alerts a where a.resolved_at is null and a.details->>'fence_id'=f.id::text))
    order by f.name,f.id) from public.security_geofences f),'[]'::jsonb);
end;
$$;

create function public.admin_save_security_geofence(p_id uuid,p_name text,p_purpose text,p_active boolean,p_geometry jsonb,p_version integer default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_points point[]; v_vertex jsonb; v_lon double precision; v_lat double precision;
declare i integer; j integer; n integer; v_area double precision := 0; v_next jsonb; v_current jsonb;
begin
  perform public.require_admin();
  if p_geometry->>'type'='circle' then
    if jsonb_typeof(p_geometry->'lat') is distinct from 'number' or jsonb_typeof(p_geometry->'lng') is distinct from 'number'
       or jsonb_typeof(p_geometry->'radius_m') is distinct from 'number'
       or (p_geometry->>'lat')::numeric not between -18.30 and -17.20 or (p_geometry->>'lng')::numeric not between -63.70 and -62.70
       or (p_geometry->>'radius_m')::numeric not between 10 and 10000 then raise exception 'invalid_geofence' using errcode='22023'; end if;
    p_geometry := jsonb_build_object('type','circle','lat',p_geometry->'lat','lng',p_geometry->'lng','radius_m',p_geometry->'radius_m');
  elsif p_geometry->>'type'='polygon' and jsonb_typeof(p_geometry->'points')='array' then
    n := jsonb_array_length(p_geometry->'points');
    if n not between 3 and 100 then raise exception 'invalid_geofence' using errcode='22023'; end if;
    for v_vertex in select value from jsonb_array_elements(p_geometry->'points') loop
      if jsonb_typeof(v_vertex)<>'array' then raise exception 'invalid_geofence' using errcode='22023'; end if;
      if jsonb_array_length(v_vertex)<>2 or jsonb_typeof(v_vertex->0)<>'number' or jsonb_typeof(v_vertex->1)<>'number' then
        raise exception 'invalid_geofence' using errcode='22023';
      end if;
      v_lon := (v_vertex->>0)::double precision; v_lat := (v_vertex->>1)::double precision;
      if v_lat not between -18.30 and -17.20 or v_lon not between -63.70 and -62.70 then raise exception 'invalid_geofence' using errcode='22023'; end if;
      if exists(select 1 from unnest(v_points) v where v ~= point(v_lon,v_lat)) then raise exception 'invalid_geofence' using errcode='22023'; end if;
      v_points := array_append(v_points,point(v_lon,v_lat));
    end loop;
    for i in 1..n loop
      v_current := p_geometry->'points'->(i-1);
      v_next := p_geometry->'points'->(i%n);
      v_area := v_area + (v_current->>0)::double precision*(v_next->>1)::double precision
        - (v_current->>1)::double precision*(v_next->>0)::double precision;
      for j in i+2..n loop
        if i=1 and j=n then continue; end if;
        if lseg(v_points[i],v_points[1+i%n]) ?# lseg(v_points[j],v_points[1+j%n]) then
          raise exception 'invalid_geofence' using errcode='22023';
        end if;
      end loop;
    end loop;
    if abs(v_area)<0.0000000001 then raise exception 'invalid_geofence' using errcode='22023'; end if;
    p_geometry := jsonb_build_object('type','polygon','points',p_geometry->'points');
  else raise exception 'invalid_geofence' using errcode='22023'; end if;
  if p_id is null then
    insert into public.security_geofences(name,purpose,active,geometry) values(btrim(p_name),btrim(p_purpose),p_active,p_geometry) returning id into v_id;
  else
    update public.security_geofences set name=btrim(p_name),purpose=btrim(p_purpose),active=p_active,geometry=p_geometry,
      version=version+1,updated_at=clock_timestamp() where id=p_id and version=p_version returning id into v_id;
    if v_id is null then raise exception 'geofence_changed' using errcode='P0001'; end if;
  end if;
  perform public.security_record(case when p_id is null then 'geofence_created' else 'geofence_updated' end,v_id,p_purpose,
    jsonb_build_object('geometry',p_geometry,'active',p_active,'name',p_name));
  return v_id;
end;
$$;

create function public.admin_set_security_suspension(p_user uuid,p_suspended boolean,p_reason text,p_until timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_admin uuid := public.require_admin(); v_reason text := btrim(p_reason);
begin
  if v_admin=p_user or p_suspended is null then raise exception 'suspension_unavailable' using errcode='42501'; end if;
  if v_reason is null or char_length(v_reason) not between 5 and 500 or
    (p_until is not null and (not isfinite(p_until) or p_until<=now())) then raise exception 'invalid_reason' using errcode='22023'; end if;
  perform 1 from public.worker_profiles w where w.id=p_user for update;
  perform 1 from public.profiles p where p.id=p_user for update;
  if not found then raise exception 'suspension_unavailable' using errcode='P0002'; end if;
  update public.account_suspensions set lifted_at=clock_timestamp(),lifted_by=v_admin where user_id=p_user and lifted_at is null;
  if p_suspended then
    insert into public.account_suspensions(user_id,reason,until_at,actor_id) values(p_user,v_reason,p_until,v_admin);
    update public.worker_profiles set availability_status='offline' where id=p_user;
  end if;
  perform public.security_record(case when p_suspended then 'account_suspended' else 'suspension_lifted' end,p_user,v_reason,jsonb_build_object('until',p_until));
end;
$$;

-- Las rutas de los archivos de revisión permanecen dentro de la Edge Function. Desplegar el nuevo componente de firma junto a esta migración.
revoke execute on function public.admin_review_file(uuid,uuid,uuid,uuid,public.identity_document_kind) from service_role;
create function public.security_review_file(p_reviewer uuid,p_document_id uuid default null,p_worker_id uuid default null,
  p_request_id uuid default null,p_kind public.identity_document_kind default null)
returns table(bucket_id text,object_name text)
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if not exists(select 1 from public.administrators a where a.user_id=p_reviewer) then raise exception 'admin_required' using errcode='42501'; end if;
  if p_document_id is not null and p_worker_id is null and p_request_id is null and p_kind is null then
    return query select o.bucket_id,o.name from public.worker_certificates c join storage.objects o
      on o.bucket_id='worker-certificates' and o.name=c.storage_path where c.id=p_document_id and c.worker_id<>p_reviewer;
  elsif p_document_id is null and p_worker_id<>p_reviewer and p_request_id is not null and p_kind is not null then
    return query select o.bucket_id,o.name from public.worker_profiles w join public.identity_documents d on d.worker_id=w.id
      join storage.objects o on o.bucket_id='identity-documents' and o.name=d.storage_path
      where w.id=p_worker_id and d.kind=p_kind and (
        (w.verification_request_id=p_request_id and w.verification_status in ('pending','in_review','verified','rejected'))
        or exists(select 1 from public.professional_submissions s where s.id=p_request_id and s.worker_id=w.id
          and s.submitted_at is null and s.assistance_requested_at is not null));
  end if;
  get diagnostics v_count=row_count;
  if v_count>0 then insert into public.security_audit(actor_id,action,resource_id,details)
    values(p_reviewer,'review_file_accessed',coalesce(p_request_id,p_document_id),jsonb_build_object('kind',p_kind)); end if;
end;
$$;

revoke execute on function public.phone_verification_enabled(),public.admin_security_overview(),
  public.admin_security_queue(text,text,timestamptz,boolean,integer),public.admin_security_case(uuid),
  public.admin_professional_decision(uuid,uuid,text,text,jsonb),public.admin_resolve_security_alert(uuid,text),
  public.admin_security_geofences(),public.admin_save_security_geofence(uuid,text,text,boolean,jsonb,integer),
  public.admin_set_security_suspension(uuid,boolean,text,timestamptz),
  public.security_review_file(uuid,uuid,uuid,uuid,public.identity_document_kind) from public,anon,authenticated,service_role;
grant execute on function public.phone_verification_enabled(),public.admin_security_overview(),
  public.admin_security_queue(text,text,timestamptz,boolean,integer),public.admin_security_case(uuid),
  public.admin_professional_decision(uuid,uuid,text,text,jsonb),public.admin_resolve_security_alert(uuid,text),
  public.admin_security_geofences(),public.admin_save_security_geofence(uuid,text,text,boolean,jsonb,integer),
  public.admin_set_security_suspension(uuid,boolean,text,timestamptz) to authenticated;
grant execute on function public.security_review_file(uuid,uuid,uuid,uuid,public.identity_document_kind) to service_role;

commit;
