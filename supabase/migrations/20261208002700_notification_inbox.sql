begin;

create table public.notification_event_catalog (
  kind text primary key,
  scope text not null check (scope in ('personal','admin')),
  category text not null check (category in ('account','documents','requests','services','security','cases','reports','alerts')),
  target text not null check (target in ('profile','professional','verification','photo','documents','request','negotiation','journey',
    'presence','rate','reviews','report','admin_case','admin_documents','admin_publication','admin_reports')),
  title text not null,
  message text not null,
  preference text check (preference in ('service_requests','job_updates','identity_reviews','document_reviews','security_notices'))
);
alter table public.notification_event_catalog enable row level security;
revoke all on public.notification_event_catalog from public,anon,authenticated,service_role;

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null references public.notification_event_catalog(kind),
  scope text not null check (scope in ('personal','admin')),
  category text not null,
  target text not null,
  resource_id uuid,
  source_id uuid not null,
  title text not null check (char_length(title) between 1 and 160),
  message text not null check (char_length(message) between 1 and 1500),
  preference text,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  unique(recipient_id,kind,source_id)
);
create index notifications_recipient_order_idx on public.notifications(recipient_id,scope,created_at desc,id desc);
create index notifications_recipient_unread_idx on public.notifications(recipient_id,scope,created_at desc,id desc) where read_at is null;
create index notifications_recipient_category_idx on public.notifications(recipient_id,scope,category,created_at desc,id desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from public,anon,authenticated,service_role;
grant select on public.notifications to authenticated;
create policy "Consultar únicamente las notificaciones autorizadas" on public.notifications for select to authenticated
  using (recipient_id=(select auth.uid()) and (scope='personal' or (scope='admin' and (select public.admin_has_aal2()))));

create table public.professional_notification_welcomes (
  worker_id uuid primary key references public.worker_profiles(id) on delete cascade,
  notification_id uuid not null references public.notifications(id) on delete cascade,
  claimed_by uuid,
  claim_until timestamptz,
  acknowledged_at timestamptz,
  check ((claimed_by is null)=(claim_until is null))
);
alter table public.professional_notification_welcomes enable row level security;
revoke all on public.professional_notification_welcomes from public,anon,authenticated,service_role;

-- Los emisores internos solo pueden proyectar tipos y rutas del catálogo.
create function public.record_notification(p_kind text,p_recipient uuid,p_source uuid,p_resource uuid default null,p_message text default null)
returns uuid language sql set search_path='' as $$
  insert into public.notifications(recipient_id,kind,scope,category,target,resource_id,source_id,title,message,preference)
  select p.id,c.kind,c.scope,c.category,c.target,p_resource,p_source,c.title,coalesce(p_message,c.message),c.preference
  from public.notification_event_catalog c join public.profiles p on p.id=p_recipient
  where c.kind=p_kind and (c.scope='personal' or exists(select 1 from public.administrators a where a.user_id=p.id))
  on conflict (recipient_id,kind,source_id) do nothing returning id;
$$;

create function public.notify_administrators(p_kind text,p_source uuid,p_resource uuid,p_exclude uuid,p_exclude_other uuid default null)
returns void language sql set search_path='' as $$
  insert into public.notifications(recipient_id,kind,scope,category,target,resource_id,source_id,title,message,preference)
  select a.user_id,c.kind,c.scope,c.category,c.target,p_resource,p_source,c.title,c.message,c.preference
  from public.administrators a join public.profiles p on p.id=a.user_id cross join public.notification_event_catalog c
  where c.kind=p_kind and c.scope='admin' and a.user_id is distinct from p_exclude and a.user_id is distinct from p_exclude_other
  on conflict (recipient_id,kind,source_id) do nothing;
$$;

create function public.notification_inbox_actor(p_scope text)
returns uuid language plpgsql stable set search_path='' as $$
begin
  if p_scope='admin' then return public.require_admin(); end if;
  if p_scope is distinct from 'personal' or auth.uid() is null then raise exception 'notification_access_denied' using errcode='42501'; end if;
  return auth.uid();
end;
$$;

create function public.my_notifications(p_scope text,p_unread boolean default false,p_category text default null,
  p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 21)
returns setof public.notifications language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.notification_inbox_actor(p_scope);
begin
  return query select n.* from public.notifications n
  where n.recipient_id=v_actor and n.scope=p_scope and (not coalesce(p_unread,false) or n.read_at is null)
    and (p_category is null or n.category=p_category)
    and (p_before is null or (n.created_at,n.id)<(p_before,p_before_id))
  order by n.created_at desc,n.id desc limit least(greatest(coalesce(p_limit,21),1),51);
end;
$$;

create function public.professional_notification_welcome_eligible(p_worker uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.worker_profiles w where w.id=p_worker and w.verification_status='verified')
    and not public.security_is_suspended(p_worker);
$$;

create function public.my_notification_summary(p_scope text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := public.notification_inbox_actor(p_scope);
begin
  return jsonb_build_object('unread',(select count(*) from public.notifications n where n.recipient_id=v_actor and n.scope=p_scope and n.read_at is null),
    'recent',coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc,n.id desc) from public.my_notifications(p_scope,false,null,null,null,6) n),'[]'),
    'categories',array(select c.category from (select distinct e.category from public.notification_event_catalog e where e.scope=p_scope) c
      where exists(select 1 from public.notifications n where n.recipient_id=v_actor and n.scope=p_scope and n.category=c.category)),
    'welcome_pending',p_scope='personal' and exists(select 1 from public.professional_notification_welcomes w
      where w.worker_id=v_actor and w.acknowledged_at is null) and public.professional_notification_welcome_eligible(v_actor));
end;
$$;

create function public.read_my_notification(p_scope text,p_id uuid)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare v_actor uuid := public.notification_inbox_actor(p_scope); v_read timestamptz;
begin
  update public.notifications n set read_at=clock_timestamp()
  where n.id=p_id and n.scope=p_scope and n.recipient_id=v_actor and n.read_at is null returning n.read_at into v_read;
  if v_read is null then
    select n.read_at into v_read from public.notifications n where n.id=p_id and n.scope=p_scope and n.recipient_id=v_actor;
  end if;
  return v_read;
end;
$$;

create function public.read_all_my_notifications(p_scope text)
returns bigint language plpgsql security definer set search_path='' as $$
declare v_actor uuid := public.notification_inbox_actor(p_scope); v_count bigint;
begin
  update public.notifications n set read_at=clock_timestamp()
  where n.recipient_id=v_actor and n.scope=p_scope and n.read_at is null and n.created_at<=statement_timestamp();
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;

-- La reserva breve evita presentar la misma bienvenida en dos pestañas. El reconocimiento es independiente.
create function public.claim_my_professional_welcome(p_view uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid := auth.uid(); v_now timestamptz := clock_timestamp(); v_id uuid;
begin
  if p_view is null then return null; end if;
  perform 1 from public.worker_profiles w where w.id=v_actor for share;
  if not found or not public.professional_notification_welcome_eligible(v_actor) then return null; end if;
  update public.professional_notification_welcomes w set claimed_by=p_view,claim_until=v_now+interval '90 seconds'
  where w.worker_id=v_actor and w.acknowledged_at is null and (w.claimed_by=p_view or w.claim_until is null or w.claim_until<=v_now)
  returning w.notification_id into v_id;
  return v_id;
end;
$$;

create function public.acknowledge_my_professional_welcome(p_notification uuid,p_view uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.professional_notification_welcomes w set acknowledged_at=clock_timestamp(),claimed_by=null,claim_until=null
  where w.worker_id=auth.uid() and w.notification_id=p_notification and w.claimed_by=p_view and w.acknowledged_at is null;
  return found or exists(select 1 from public.professional_notification_welcomes w
    where w.worker_id=auth.uid() and w.notification_id=p_notification and w.acknowledged_at is not null);
end;
$$;

revoke execute on function public.record_notification(text,uuid,uuid,uuid,text),public.notify_administrators(text,uuid,uuid,uuid,uuid),
  public.notification_inbox_actor(text),public.professional_notification_welcome_eligible(uuid),
  public.my_notifications(text,boolean,text,timestamptz,uuid,integer),public.my_notification_summary(text),
  public.read_my_notification(text,uuid),public.read_all_my_notifications(text),
  public.claim_my_professional_welcome(uuid),public.acknowledge_my_professional_welcome(uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.my_notifications(text,boolean,text,timestamptz,uuid,integer),public.my_notification_summary(text),
  public.read_my_notification(text,uuid),public.read_all_my_notifications(text),
  public.claim_my_professional_welcome(uuid),public.acknowledge_my_professional_welcome(uuid,uuid) to authenticated;

alter publication supabase_realtime add table public.notifications;

commit;
