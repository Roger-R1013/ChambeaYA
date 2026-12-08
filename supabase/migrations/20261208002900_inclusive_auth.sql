begin;

create table public.auth_channel_settings (
  singleton boolean primary key default true check (singleton),
  phone_enabled boolean not null default false,
  phone_recovery_enabled boolean not null default false check (not phone_recovery_enabled or phone_enabled),
  email_recovery_enabled boolean not null default false,
  email_change_enabled boolean not null default false,
  sms_code_length integer not null default 6 check (sms_code_length between 4 and 10),
  sms_resend_seconds integer not null default 60 check (sms_resend_seconds between 1 and 3600)
);
alter table public.auth_channel_settings enable row level security;
revoke all on public.auth_channel_settings from public,anon,authenticated,service_role;
insert into public.auth_channel_settings default values;

create function public.auth_channel_availability()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('phone',c.phone_enabled,'phone_recovery',c.phone_recovery_enabled,'email_recovery',c.email_recovery_enabled,
    'email_change',c.email_change_enabled,'otp_length',c.sms_code_length,'resend_seconds',c.sms_resend_seconds,
    'server_time',statement_timestamp())
  from public.auth_channel_settings c where c.singleton;
$$;

-- El plan boliviano admite ocho dígitos y las zonas móviles 5, 6 y 7.
alter table public.profiles drop constraint profiles_phone_format;
alter table public.profiles add constraint profiles_phone_format check (phone is null or phone ~ '^(\+?591)?[567][0-9]{7}$');

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_metadata jsonb := coalesce(new.raw_user_meta_data,'{}');
declare v_first text := left(btrim(coalesce(v_metadata->>'first_name','')),60);
declare v_last text := left(btrim(coalesce(v_metadata->>'last_name','')),60);
declare v_phone text := case when nullif(new.phone,'') is not null then '+'||ltrim(new.phone,'+')
  else regexp_replace(coalesce(v_metadata->>'phone',''),'[\s-]+','','g') end;
declare v_type public.account_type;
begin
  if v_first='' then v_first := left(split_part(coalesce(new.email,''),'@',1),60); end if;
  if v_first='' then v_first := 'Usuario'; end if;
  if v_phone !~ '^(\+?591)?[567][0-9]{7}$' then v_phone := null; end if;
  if v_metadata->>'account_type' in ('client','worker') then v_type := (v_metadata->>'account_type')::public.account_type; end if;
  insert into public.profiles(id,first_name,last_name,phone,account_type) values(new.id,v_first,v_last,v_phone,v_type);
  if v_type='worker' then insert into public.worker_profiles(id) values(new.id); end if;
  return new;
end;
$$;

create table public.auth_contact_change_intents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  channel text not null check (channel in ('email','phone')),
  identifier_hash bytea not null,
  request_until timestamptz not null,
  confirm_until timestamptz
);
alter table public.auth_contact_change_intents enable row level security;
revoke all on public.auth_contact_change_intents from public,anon,authenticated,service_role;

create function public.auth_contact_assurance(p_user uuid)
returns text language sql stable set search_path='' as $$
  select case when exists(select 1 from public.administrators a where a.user_id=p_user) then 'totp'
    when exists(select 1 from auth.mfa_factors f where f.user_id=p_user and f.status::text='verified') then 'mfa' else 'none' end;
$$;

create function public.my_auth_contact_assurance()
returns text language sql stable security definer set search_path='' as $$
  select public.auth_contact_assurance(auth.uid()) where auth.uid() is not null;
$$;

-- Auth actualiza phone_confirmed_at también al comprobar un OTP de un celular ya verificado.
-- El evento de la primera asociación distingue ese caso de una verificación inicial durante la recuperación.
create function public.my_auth_phone_established_before(p_requested_at timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
  select p_requested_at is not null and exists(select 1 from auth.users u join public.profiles p on p.id=u.id
    where u.id=auth.uid() and u.phone_confirmed_at is not null and nullif(u.phone,'') is not null)
    and not exists(select 1 from public.notifications n where n.recipient_id=auth.uid() and n.scope='personal'
      and n.kind='auth_phone_verified' and n.created_at>=p_requested_at);
$$;

create function public.auth_recent_amr(p_method text)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]')) a(value)
    where a.value->>'method'=p_method and case when jsonb_typeof(a.value->'timestamp')='number'
      then (a.value->>'timestamp')::numeric between extract(epoch from statement_timestamp())-300 and extract(epoch from statement_timestamp())+10
      else false end);
$$;

-- Una sesión AAL2 obtenida con otro factor no sustituye el TOTP del panel administrativo.
create or replace function public.admin_has_aal2()
returns boolean language sql stable security definer set search_path='' as $$
  select public.is_admin() and coalesce(auth.jwt()->>'aal','')='aal2'
    and coalesce(jsonb_path_exists(auth.jwt()->'amr','$[*] ? (@.method == "totp")'),false);
$$;

create or replace function public.require_admin()
returns uuid language plpgsql stable security definer set search_path='' as $$
begin
  if not public.admin_has_aal2() then raise exception 'admin_aal2_required' using errcode='42501'; end if;
  return auth.uid();
end;
$$;

create function public.authorize_auth_contact_change(p_channel text,p_identifier text)
returns void language plpgsql security definer set search_path='' as $$
declare v_actor uuid := auth.uid(); v_contact text; v_need text;
begin
  if v_actor is null or not public.auth_recent_amr('password') then raise exception 'auth_contact_reauthentication_required' using errcode='42501'; end if;
  perform 1 from auth.users u where u.id=v_actor for update;
  if not found then raise exception 'auth_contact_reauthentication_required' using errcode='42501'; end if;
  v_need := public.auth_contact_assurance(v_actor);
  if (v_need<>'none' and coalesce(auth.jwt()->>'aal','')<>'aal2') or (v_need='totp' and not public.auth_recent_amr('totp')) then
    raise exception 'auth_contact_mfa_required' using errcode='42501';
  end if;
  if p_channel='phone' and exists(select 1 from public.auth_channel_settings s where s.singleton and s.phone_enabled) then
    v_contact := ltrim(p_identifier,'+');
    if v_contact is null or v_contact !~ '^591[567][0-9]{7}$' then raise exception 'auth_contact_invalid' using errcode='22023'; end if;
  elsif p_channel='email' and exists(select 1 from public.auth_channel_settings s where s.singleton and s.email_change_enabled) then
    v_contact := lower(btrim(p_identifier));
    if v_contact is null or char_length(v_contact)>254 or v_contact !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
      raise exception 'auth_contact_invalid' using errcode='22023';
    end if;
  else raise exception 'auth_channel_unavailable' using errcode='42501'; end if;
  insert into public.auth_contact_change_intents(user_id,channel,identifier_hash,request_until,confirm_until)
  values(v_actor,p_channel,sha256(convert_to(v_contact,'UTF8')),clock_timestamp()+interval '5 minutes',null)
  on conflict(user_id) do update set channel=excluded.channel,identifier_hash=excluded.identifier_hash,
    request_until=excluded.request_until,
    confirm_until=case when auth_contact_change_intents.channel=excluded.channel
      and auth_contact_change_intents.identifier_hash=excluded.identifier_hash then auth_contact_change_intents.confirm_until end;
end;
$$;

create function public.enforce_auth_contact_intent(p_user uuid,p_channel text,p_identifier text,p_confirm boolean)
returns void language plpgsql set search_path='' as $$
declare v_hash bytea := sha256(convert_to(p_identifier,'UTF8'));
begin
  if p_confirm then
    delete from public.auth_contact_change_intents i where i.user_id=p_user and i.channel=p_channel
      and i.identifier_hash=v_hash and i.confirm_until>clock_timestamp();
  else
    -- El plazo del código o del enlace lo sigue imponiendo Auth. El permiso de inicio es de un solo uso.
    update public.auth_contact_change_intents i set request_until=clock_timestamp(),confirm_until=clock_timestamp()+interval '1 day'
    where i.user_id=p_user and i.channel=p_channel and i.identifier_hash=v_hash and i.request_until>clock_timestamp();
  end if;
  if not found then raise exception 'auth_contact_reauthentication_required' using errcode='42501'; end if;
end;
$$;

-- Se observa la transición nativa de Auth. La aplicación no escribe identificadores ni confirmaciones en auth.users.
create function public.guard_native_auth_contact_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_phone text := nullif(ltrim(new.phone,'+'),'');
begin
  if tg_op='INSERT' then
    if v_phone is not null and (new.phone_confirmed_at is not null or v_phone !~ '^591[567][0-9]{7}$'
      or not exists(select 1 from public.auth_channel_settings s where s.singleton and s.phone_enabled)) then
      raise exception 'auth_channel_unavailable' using errcode='42501';
    end if;
    return new;
  end if;
  if v_phone is distinct from nullif(ltrim(old.phone,'+'),'') then
    if v_phone is null or v_phone is distinct from nullif(ltrim(old.phone_change,'+'),'') or old.phone_change_sent_at is null
      or new.phone_confirmed_at is null or nullif(new.phone_change,'') is not null then
      raise exception 'auth_contact_reauthentication_required' using errcode='42501';
    end if;
    perform public.enforce_auth_contact_intent(new.id,'phone',v_phone,true);
  elsif v_phone is not null and old.phone_confirmed_at is null and new.phone_confirmed_at is not null
    and (old.confirmation_sent_at is null or nullif(old.confirmation_token,'') is null) then
    raise exception 'auth_phone_confirmation_required' using errcode='42501';
  elsif nullif(new.phone_change,'') is not null and (new.phone_change is distinct from old.phone_change
    or new.phone_change_token is distinct from old.phone_change_token or new.phone_change_sent_at is distinct from old.phone_change_sent_at) then
    perform public.enforce_auth_contact_intent(new.id,'phone',ltrim(new.phone_change,'+'),false);
  end if;
  if nullif(lower(new.email),'') is distinct from nullif(lower(old.email),'') then
    if nullif(new.email,'') is null or lower(new.email) is distinct from nullif(lower(old.email_change),'')
      or old.email_change_sent_at is null or nullif(new.email_change,'') is not null
      or (nullif(old.email,'') is not null and coalesce(old.email_change_confirm_status,0)<>1) then
      raise exception 'auth_contact_reauthentication_required' using errcode='42501';
    end if;
    perform public.enforce_auth_contact_intent(new.id,'email',lower(new.email),true);
  elsif nullif(new.email_change,'') is not null and (new.email_change is distinct from old.email_change
    or new.email_change_sent_at is distinct from old.email_change_sent_at) then
    perform public.enforce_auth_contact_intent(new.id,'email',lower(new.email_change),false);
  end if;
  return new;
end;
$$;
create trigger chambeaya_auth_contact_guard before insert or update of phone,phone_change,phone_change_token,phone_change_sent_at,
  phone_confirmed_at,email,email_change,email_change_sent_at on auth.users for each row execute function public.guard_native_auth_contact_change();

alter table public.notification_event_catalog drop constraint notification_event_catalog_target_check;
alter table public.notification_event_catalog add constraint notification_event_catalog_target_check check (target in
  ('profile','professional','verification','photo','documents','request','negotiation','journey','presence','rate','reviews','report',
    'admin_case','admin_documents','admin_publication','admin_reports','access_settings'));
insert into public.notification_event_catalog(kind,scope,category,target,title,message,preference) values
('auth_phone_verified','personal','security','access_settings','Verificaste un celular de acceso','Consulta tus métodos de acceso en Seguridad y acceso.','security_notices'),
('auth_email_verified','personal','security','access_settings','Verificaste un correo de acceso','Consulta tus métodos de acceso en Seguridad y acceso.','security_notices'),
('auth_password_changed','personal','security','access_settings','Se actualizó tu contraseña','Consulta la seguridad de tu cuenta si tienes dudas sobre el cambio.','security_notices');

create function public.notify_auth_security_change()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.phone_confirmed_at is not null and (old.phone_confirmed_at is null or new.phone is distinct from old.phone) then
    perform public.record_notification('auth_phone_verified',new.id,gen_random_uuid());
  end if;
  if new.email_confirmed_at is not null and (new.email is distinct from old.email or (old.email_confirmed_at is null
    and (old.confirmation_sent_at is not null or old.email_change_sent_at is not null))) then
    perform public.record_notification('auth_email_verified',new.id,gen_random_uuid());
  end if;
  return new;
end;
$$;
create trigger chambeaya_auth_security_notice after update of phone,phone_confirmed_at,email,email_confirmed_at
  on auth.users for each row execute function public.notify_auth_security_change();

create function public.notify_auth_password_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_actor text := new.payload->>'actor_id';
begin
  if v_actor ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then
    perform public.record_notification('auth_password_changed',v_actor::uuid,new.id);
  end if;
  return new;
end;
$$;
create trigger chambeaya_auth_password_notice after insert on auth.audit_log_entries for each row
  when (new.payload->>'action'='user_updated_password') execute function public.notify_auth_password_change();

revoke execute on function public.auth_channel_availability(),public.auth_contact_assurance(uuid),public.my_auth_contact_assurance(),public.my_auth_phone_established_before(timestamptz),
  public.auth_recent_amr(text),public.authorize_auth_contact_change(text,text),public.enforce_auth_contact_intent(uuid,text,text,boolean),
  public.guard_native_auth_contact_change(),public.notify_auth_security_change(),public.notify_auth_password_change() from public,anon,authenticated,service_role;
grant execute on function public.auth_channel_availability() to anon,authenticated;
grant execute on function public.my_auth_contact_assurance(),public.my_auth_phone_established_before(timestamptz),public.authorize_auth_contact_change(text,text) to authenticated;

commit;
