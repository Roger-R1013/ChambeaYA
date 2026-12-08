begin;

insert into public.notification_event_catalog(kind,scope,category,target,title,message,preference) values
('professional_submitted','personal','account','verification','Tu solicitud fue recibida','Recibimos tu información profesional. Nuestro equipo revisará tu expediente.',null),
('professional_start','personal','account','verification','Tu cuenta está en revisión','Nuestro equipo comenzó a revisar tu información y documentación.','identity_reviews'),
('professional_approve','personal','account','professional','¡Tu cuenta fue aprobada!','Ya puedes configurar tu disponibilidad y zona de trabajo.',null),
('professional_corrections','personal','account','verification','Necesitamos que actualices tu información','Consulta las correcciones de tu expediente.','identity_reviews'),
('professional_reject','personal','account','verification','Tenemos una actualización sobre tu solicitud','Consulta el resultado de la revisión.','identity_reviews'),
('professional_assistance','personal','account','verification','Actualizamos tu expediente','Consulta el estado de tu verificación.','identity_reviews'),
('photo_approve','personal','documents','photo','Tu fotografía fue aprobada','Tu fotografía de perfil fue revisada correctamente.','document_reviews'),
('photo_replace','personal','documents','photo','Actualiza tu fotografía','Consulta cómo presentar una nueva fotografía.','document_reviews'),
('photo_replace_in_case','personal','documents','verification','Actualiza tu fotografía','Consulta las indicaciones de tu expediente.','document_reviews'),
('document_approve','personal','documents','documents','Tu documento profesional fue aprobado','Consulta el resultado en tus documentos profesionales.','document_reviews'),
('document_corrections','personal','documents','documents','Actualiza tu documento profesional','Consulta las indicaciones para presentar otra copia.','document_reviews'),
('document_reject','personal','documents','documents','Revisamos tu documento profesional','Consulta el resultado de la revisión.','document_reviews'),
('publication_approve','personal','documents','documents','Aprobamos tu copia para publicación','La copia aparecerá cuando tu perfil cumpla las condiciones de visibilidad.','document_reviews'),
('publication_reject','personal','documents','documents','Tu copia requiere cambios','Consulta las indicaciones para presentar otra versión.','document_reviews'),
('certificate_published','personal','documents','documents','Tu documento ya aparece en tu perfil','La copia autorizada está disponible en tu perfil público.','document_reviews'),
('account_suspend','personal','security','profile','Actualización del estado de tu cuenta','Consulta la restricción registrada para tu cuenta.','security_notices'),
('account_restore','personal','security','profile','Tu cuenta tiene una nueva actualización','Se retiró la suspensión registrada para tu cuenta.','security_notices'),
('report_received','personal','security','report','Recibimos tu reporte','Puedes consultar su estado desde la aplicación.',null),
('report_updated','personal','security','report','Tenemos una actualización sobre tu reporte','Consulta el estado y la respuesta autorizada.','security_notices'),
('request_sent','personal','requests','request','Solicitud enviada correctamente','El profesional podrá revisar tu solicitud y responderte.',null),
('request_received','personal','requests','request','¡Tienes una nueva solicitud!','Abre la solicitud para revisar el trabajo.','service_requests'),
('quote_received','personal','requests','negotiation','Recibiste una cotización','El profesional presentó una propuesta económica.','service_requests'),
('offer_received','personal','requests','negotiation','Recibiste una nueva propuesta','Consulta la propuesta económica en la solicitud.','service_requests'),
('request_accepted','personal','services','request','Tu solicitud fue aceptada','El acuerdo del servicio quedó confirmado.','job_updates'),
('contract_confirmed','personal','services','request','Servicio confirmado','El acuerdo del servicio quedó confirmado.','job_updates'),
('request_rejected','personal','requests','request','El profesional respondió tu solicitud','El profesional no aceptó la solicitud.','service_requests'),
('quote_rejected','personal','requests','negotiation','El cliente respondió tu propuesta','El cliente rechazó la propuesta y la solicitud se cerró.','service_requests'),
('request_cancelled','personal','requests','request','Una solicitud fue cancelada','El cliente canceló la solicitud.','service_requests'),
('journey_started','personal','services','journey','Tu trabajador está en camino','Puedes consultar el seguimiento del servicio.','job_updates'),
('journey_arrived','personal','services','journey','El trabajador llegó al lugar del servicio','La llegada quedó confirmada en el seguimiento.','job_updates'),
('journey_cancelled','personal','services','journey','Se canceló el recorrido','Consulta el estado del recorrido y la contratación.','job_updates'),
('presence_code_available','personal','security','presence','Tu código de seguridad está disponible','Consulta el código en el detalle del servicio. Compártelo únicamente en persona.',null),
('presence_ready','personal','services','presence','Ya puedes continuar con el servicio','La llegada está confirmada. Acuerda el inicio en persona con el cliente.',null),
('service_started','personal','services','request','El servicio ha comenzado','El cliente confirmó el inicio presencial.','job_updates'),
('service_completed','personal','services','request','Servicio completado','La finalización quedó confirmada en el historial.','job_updates'),
('review_invitation','personal','services','rate','¿Cómo fue tu experiencia?','Puedes valorar el trabajo realizado por el profesional.',null),
('review_received','personal','services','reviews','Recibiste una nueva valoración','Consulta las valoraciones de tu perfil.','job_updates'),
('admin_case_submitted','admin','cases','admin_case','Nuevo expediente profesional','Un trabajador presentó su expediente para revisión.',null),
('admin_case_resubmitted','admin','cases','admin_case','Expediente reenviado','Un trabajador volvió a presentar su expediente.',null),
('admin_photo_pending','admin','documents','admin_case','Fotografía pendiente de revisión','Hay una propuesta de fotografía de perfil para revisar.',null),
('admin_certificate_pending','admin','documents','admin_documents','Nuevo documento profesional','Un documento profesional está pendiente de revisión.',null),
('admin_publication_pending','admin','documents','admin_publication','Solicitud de publicación','Un titular autorizó una copia para revisión.',null),
('admin_geofence','admin','alerts','admin_case','Nueva alerta geográfica','Un expediente requiere revisión de ubicación.',null),
('admin_identity_match','admin','alerts','admin_case','Posible coincidencia documental','Revisa la coincidencia antes de tomar una decisión.',null),
('admin_alert','admin','alerts','admin_case','Nueva alerta de seguridad','Existe una señal que requiere revisión administrativa.',null),
('admin_report','admin','reports','admin_reports','Nuevo reporte','Se recibió un reporte que necesita evaluación.',null),
('admin_advance_payment','admin','reports','admin_reports','Reporte sobre un pago adelantado','Se recibió un reporte que requiere revisión del equipo.',null);

create function public.notify_visible_certificate_copies(p_worker uuid,p_version uuid default null)
returns void language sql set search_path='' as $$
  select public.record_notification('certificate_published',v.worker_id,v.id,v.document_id)
  from public.certificate_publication_versions v where v.worker_id=p_worker and (p_version is null or v.id=p_version)
    and public.certificate_copy_publicly_visible(v.id,null);
$$;

create function public.notify_admin_decision()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_kind text := new.action; v_resource uuid := new.resource_id; v_id uuid;
begin
  if new.recipient_id is null or new.user_message is null then return new; end if;
  case
    when new.action in ('professional_location_exception','professional_face_exception','professional_reopen') then v_kind := 'professional_assistance';
    when new.action='professional_replace_photo' then v_kind := 'photo_replace_in_case';
    when new.action='photo_replace' and exists(select 1 from public.worker_profiles w where w.id=new.recipient_id and w.verification_status='corrections') then
      v_kind := 'photo_replace_in_case';
    when left(new.action,7)='report_' then
      if not exists(select 1 from public.security_reports r where r.id=new.resource_id and r.reporter_id=new.recipient_id) then return new; end if;
      v_kind := 'report_updated';
    when new.action in ('publication_approve','publication_reject') then
      select v.document_id into v_resource from public.certificate_publication_versions v where v.id=new.resource_id and v.worker_id=new.recipient_id;
      if not found then return new; end if;
      if new.action='publication_approve' and public.certificate_copy_publicly_visible(new.resource_id,null) then
        perform public.record_notification('certificate_published',new.recipient_id,new.resource_id,v_resource,new.user_message);
        return new;
      end if;
    else null;
  end case;
  v_id := public.record_notification(v_kind,new.recipient_id,new.id,v_resource,new.user_message);
  if new.action='professional_approve' and v_id is not null then
    -- El disparador anterior ya registró la aprobación actual. Una aprobación previa impide una nueva bienvenida.
    if public.professional_notification_welcome_eligible(new.recipient_id) and (
      select count(*) from (select 1 from public.identity_verification_events e
        where e.worker_id=new.recipient_id and e.event='approved' limit 2) approvals)=1 then
      insert into public.professional_notification_welcomes(worker_id,notification_id) values(new.recipient_id,v_id) on conflict do nothing;
    end if;
    perform public.notify_visible_certificate_copies(new.recipient_id);
  elsif new.action='account_restore' then
    perform public.notify_visible_certificate_copies(new.recipient_id);
  end if;
  return new;
end;
$$;
create trigger notifications_admin_decision after insert on public.admin_decision_events
  for each row execute function public.notify_admin_decision();

create function public.notify_certificate_profile_visibility()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform public.notify_visible_certificate_copies(new.id);
  return new;
end;
$$;
create trigger notifications_certificate_profile_visibility after update of profession,description,experience_years on public.worker_profiles
  for each row when (new.verification_status='verified' and (old.profession is null or old.description is null or old.experience_years is null)
    and new.profession is not null and new.description is not null and new.experience_years is not null)
  execute function public.notify_certificate_profile_visibility();

create function public.notify_professional_submission()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_resubmitted boolean;
begin
  select exists(select 1 from public.professional_submissions s where s.worker_id=new.worker_id and s.id<>new.id
    and s.submitted_at is not null) into v_resubmitted;
  perform public.record_notification('professional_submitted',new.worker_id,new.id,new.id);
  perform public.notify_administrators(case when v_resubmitted then 'admin_case_resubmitted' else 'admin_case_submitted' end,
    new.id,new.worker_id,new.worker_id);
  if new.photo_review_id is not null and exists(select 1 from public.worker_avatar_reviews a where a.id=new.photo_review_id and a.resolved_at is null) then
    perform public.notify_administrators('admin_photo_pending',new.photo_review_id,new.worker_id,new.worker_id);
  end if;
  return new;
end;
$$;
create trigger notifications_professional_submission after update of submitted_at on public.professional_submissions
  for each row when (old.submitted_at is null and new.submitted_at is not null) execute function public.notify_professional_submission();

create function public.notify_admin_work_item()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_kind text;
begin
  case tg_table_name
    when 'worker_avatar_reviews' then
      if exists(select 1 from public.worker_profiles w where w.id=new.worker_id and w.verification_status='verified') then
        perform public.notify_administrators('admin_photo_pending',new.id,new.worker_id,new.worker_id);
      end if;
    when 'worker_certificates' then
      if new.review_status in ('unverified','pending') then
        perform public.notify_administrators('admin_certificate_pending',new.id,new.id,new.worker_id);
      end if;
    when 'certificate_publication_versions' then
      perform public.notify_administrators('admin_publication_pending',new.id,new.id,new.worker_id);
    when 'security_reports' then
      perform public.record_notification('report_received',new.reporter_id,new.id,new.id);
      perform public.notify_administrators(case when new.reason='advance_payment' then 'admin_advance_payment' else 'admin_report' end,
        new.id,new.id,new.reporter_id,new.reported_id);
    when 'security_alerts' then
      if new.level='informative' or new.rule='public_photo_review' then return new; end if;
      v_kind := case when new.kind in ('geofence','location_accuracy','outside_service_area') then 'admin_geofence'
        when new.kind='document_duplicate' then 'admin_identity_match' else 'admin_alert' end;
      -- Agrupa las señales de ubicación del mismo expediente. Los detalles permanecen en seguridad.
      perform public.notify_administrators(v_kind,case when v_kind='admin_geofence' then coalesce(new.submission_id,new.id) else new.id end,
        new.worker_id,new.worker_id);
  end case;
  return new;
end;
$$;
create trigger notifications_photo_queue after insert on public.worker_avatar_reviews for each row execute function public.notify_admin_work_item();
create trigger notifications_document_queue after insert on public.worker_certificates for each row execute function public.notify_admin_work_item();
create trigger notifications_publication_queue after update of status on public.certificate_publication_versions
  for each row when (old.status='draft' and new.status='pending' and new.consented_at is not null) execute function public.notify_admin_work_item();
create trigger notifications_report_queue after insert on public.security_reports for each row execute function public.notify_admin_work_item();
create trigger notifications_alert_queue after insert on public.security_alerts for each row execute function public.notify_admin_work_item();

create function public.notify_service_request()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_schedule text;
begin
  if tg_op='INSERT' then
    perform public.record_notification('request_sent',new.client_id,new.id,new.id);
    perform public.record_notification('request_received',new.worker_id,new.id,new.id,'Servicio solicitado: '||new.category_name||'. Abre la solicitud para revisar el horario.');
    return new;
  end if;
  if old.status is distinct from new.status then
    case new.status
      when 'accepted' then
        v_schedule := 'Fecha y hora acordadas en Bolivia: '||to_char(new.requested_date,'DD/MM/YYYY')||' a las '||to_char(new.requested_time,'FMHH12:MI AM')||'.';
        perform public.record_notification(case when auth.uid()=new.worker_id then 'request_accepted' else 'contract_confirmed' end,
          new.client_id,new.id,new.id,v_schedule);
        perform public.record_notification('contract_confirmed',new.worker_id,new.id,new.id,v_schedule);
      when 'rejected' then
        if auth.uid()=new.client_id then perform public.record_notification('quote_rejected',new.worker_id,new.id,new.id);
        elsif auth.uid()=new.worker_id then perform public.record_notification('request_rejected',new.client_id,new.id,new.id); end if;
      when 'cancelled' then perform public.record_notification('request_cancelled',new.worker_id,new.id,new.id);
      else null;
    end case;
  end if;
  if old.completed_at is null and new.completed_at is not null then
    perform public.record_notification('service_completed',new.client_id,new.id,new.id);
    perform public.record_notification('service_completed',new.worker_id,new.id,new.id);
    perform public.record_notification('review_invitation',new.client_id,new.id,new.id);
  end if;
  return new;
end;
$$;
create trigger notifications_service_request after insert or update of status,completed_at on public.service_requests
  for each row execute function public.notify_service_request();

create function public.notify_service_offer()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_request public.service_requests%rowtype; v_kind text;
begin
  select * into v_request from public.service_requests r where r.id=new.request_id;
  if not found then return new; end if;
  if new.offered_by=v_request.worker_id then
    v_kind := case when v_request.current_offer_id is null then 'quote_received' else 'offer_received' end;
    perform public.record_notification(v_kind,v_request.client_id,new.id,new.request_id);
  elsif new.offered_by=v_request.client_id then
    perform public.record_notification('offer_received',v_request.worker_id,new.id,new.request_id);
  end if;
  return new;
end;
$$;
create trigger notifications_service_offer after insert on public.service_request_offers
  for each row when (new.revision>1) execute function public.notify_service_offer();

create function public.notify_service_journey()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_request public.service_requests%rowtype;
begin
  if tg_op='UPDATE' and old.status=new.status then return new; end if;
  select * into v_request from public.service_requests r where r.id=new.request_id and r.status='accepted' and r.completed_at is null;
  if not found then return new; end if;
  if new.status='en_route' and new.started_at is not null and (tg_op='INSERT' or old.started_at is null) then
    perform public.record_notification('journey_started',v_request.client_id,new.request_id,new.request_id);
  elsif new.status='arrived' then
    perform public.record_notification('journey_arrived',v_request.client_id,new.request_id,new.request_id);
    if exists(select 1 from public.service_presence s where s.request_id=new.request_id and s.started_at is null
      and s.invalidated_at is null and s.code is not null and s.expires_at>clock_timestamp()) then
      perform public.record_notification('presence_ready',v_request.worker_id,new.request_id,new.request_id);
    end if;
  elsif new.status='cancelled' then
    perform public.record_notification('journey_cancelled',v_request.client_id,new.request_id,new.request_id);
  end if;
  return new;
end;
$$;
create trigger notifications_service_journey after insert or update of status on public.service_journeys
  for each row execute function public.notify_service_journey();

create function public.notify_service_presence()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_request public.service_requests%rowtype;
begin
  select * into v_request from public.service_requests r where r.id=new.request_id and r.status='accepted' and r.completed_at is null;
  if not found then return new; end if;
  if tg_op='UPDATE' and old.started_at is null and new.started_at is not null then
    perform public.record_notification('service_started',v_request.client_id,new.request_id,new.request_id);
    perform public.record_notification('service_started',v_request.worker_id,new.request_id,new.request_id);
  elsif new.code is not null and new.invalidated_at is null and new.expires_at>clock_timestamp() then
    perform public.record_notification('presence_code_available',v_request.client_id,new.request_id,new.request_id);
    if exists(select 1 from public.service_journeys j where j.request_id=new.request_id and j.status='arrived') then
      perform public.record_notification('presence_ready',v_request.worker_id,new.request_id,new.request_id);
    end if;
  end if;
  return new;
end;
$$;
create trigger notifications_service_presence after insert or update of started_at,renewals on public.service_presence
  for each row execute function public.notify_service_presence();

create function public.notify_worker_review()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform public.record_notification('review_received',new.worker_id,new.id,new.worker_id);
  return new;
end;
$$;
create trigger notifications_worker_review after insert on public.worker_reviews for each row execute function public.notify_worker_review();

create function public.my_notification_report_target(p_report uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('request_id',r.request_id,'reported_id',r.reported_id)
  from public.security_reports r where r.id=p_report and r.reporter_id=auth.uid();
$$;

revoke execute on function public.notify_visible_certificate_copies(uuid,uuid),public.notify_admin_decision(),public.notify_certificate_profile_visibility(),public.notify_professional_submission(),
  public.notify_admin_work_item(),public.notify_service_request(),public.notify_service_offer(),public.notify_service_journey(),
  public.notify_service_presence(),public.notify_worker_review(),public.my_notification_report_target(uuid)
from public,anon,authenticated,service_role;
grant execute on function public.my_notification_report_target(uuid) to authenticated;

commit;
