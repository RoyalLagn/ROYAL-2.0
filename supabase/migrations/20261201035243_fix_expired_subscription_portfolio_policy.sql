begin;
create or replace function public.process_subscription_lifecycle(
  run_at timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  launch_inserted integer := 0;
  grace_started integer := 0;
  expired_count integer := 0;
  stale_payments integer := 0;
  reminder_count integer := 0;
  scheduled_applied integer := 0;
  free_fallback_count integer := 0;
  launch_start timestamptz;
  launch_end timestamptz;
  launch_plan uuid;
  fallback_plan_id uuid;
begin
  launch_start := private.subscription_setting_timestamp('subscription_launch_offer_start_date');
  launch_end := private.subscription_setting_timestamp('subscription_launch_offer_end_date');
  launch_plan := coalesce(
    private.subscription_setting_uuid('subscription_launch_offer_plan_id'),
    private.subscription_setting_uuid('subscription_default_plan_id')
  );

  if private.subscription_setting_boolean('subscription_launch_offer_enabled', false)
    and private.subscription_setting_boolean('subscription_launch_offer_auto_activation', true)
    and (launch_start is null or run_at >= launch_start)
    and launch_end is not null and run_at < launch_end
    and launch_plan is not null
  then
    with inserted as (
      insert into public.vendor_subscriptions(
        vendor_id, plan_id, status, access_source, start_date, expiry_date,
        launch_offer_start_date, launch_offer_end_date, grace_period_end_date,
        metadata
      )
      select
        vendor.id, launch_plan, 'launch_offer', 'launch_offer',
        coalesce(launch_start, run_at), launch_end,
        coalesce(launch_start, run_at), launch_end,
        launch_end + make_interval(days => private.subscription_setting_integer('subscription_launch_offer_grace_period_days', 0)),
        jsonb_build_object('auto_activated', true)
      from public.vendors vendor
      left join public.profiles profile on profile.id = vendor.profile_id
      where vendor.is_verified
        and coalesce(vendor.management_status, 'active') = 'active'
        and (vendor.profile_id is null or profile.is_active)
        and not exists (
          select 1 from public.vendor_subscriptions current
          where current.vendor_id = vendor.id
            and current.status in ('pending','trial','launch_offer','active','past_due','grace_period','suspended')
        )
      returning id, vendor_id
    ), events as (
      insert into public.subscription_events(
        vendor_id, subscription_id, event_type, new_status, performed_by_role,
        metadata
      )
      select vendor_id, id, 'launch_offer_started', 'launch_offer', 'system',
        jsonb_build_object('auto_activated', true)
      from inserted returning id
    )
    select count(*) into launch_inserted from inserted;
    update public.vendors vendor set subscription_status = 'active', updated_at = run_at
    where exists (
      select 1 from public.vendor_subscriptions subscription
      where subscription.vendor_id = vendor.id and subscription.status = 'launch_offer'
    );
  end if;

  reminder_count := public.queue_subscription_reminders(run_at);

  -- Apply scheduled plan/billing-option changes whose effective date has
  -- arrived (deferred downgrades, and any admin-forced scheduled change).
  -- The vendor's current period is left completely alone until this point.
  with due as (
    select subscription.id, subscription.vendor_id, subscription.scheduled_plan_id, subscription.scheduled_billing_option_id
    from public.vendor_subscriptions subscription
    where subscription.status in ('active', 'past_due', 'grace_period', 'cancelled')
      and subscription.scheduled_plan_id is not null
      and subscription.scheduled_change_at is not null
      and subscription.scheduled_change_at <= run_at
    for update of subscription
  ), applied as (
    update public.vendor_subscriptions subscription set
      plan_id = due.scheduled_plan_id,
      billing_option_id = due.scheduled_billing_option_id,
      status = 'active',
      access_source = 'paid_subscription',
      start_date = run_at,
      expiry_date = case when plan.is_permanent then null
        else coalesce(
          case billing_option.billing_interval
            when 'month' then run_at + make_interval(months => billing_option.interval_count)
            when 'year' then run_at + make_interval(years => billing_option.interval_count)
            else null
          end,
          private.subscription_plan_expiry(run_at, due.scheduled_plan_id)
        )
      end,
      grace_period_end_date = null,
      plan_snapshot = coalesce(subscription.scheduled_plan_snapshot, private.build_plan_snapshot(due.scheduled_plan_id, due.scheduled_billing_option_id)),
      scheduled_plan_id = null,
      scheduled_billing_option_id = null,
      scheduled_plan_snapshot = null,
      scheduled_payment_id = null,
      scheduled_change_at = null,
      scheduled_reason = null,
      cancelled_at = null,
      cancellation_reason = null
    from due
    join public.subscription_plans plan on plan.id = due.scheduled_plan_id
    left join public.subscription_plan_billing_options billing_option on billing_option.id = due.scheduled_billing_option_id
    where subscription.id = due.id
    returning subscription.id, subscription.vendor_id, subscription.expiry_date, subscription.grace_period_end_date
  ), regrace as (
    update public.vendor_subscriptions subscription set
      grace_period_end_date = case when subscription.expiry_date is null then null
        else subscription.expiry_date + make_interval(days => coalesce(
          (subscription.plan_snapshot->>'grace_period_days')::integer,
          (select grace_period_days from public.subscription_plans where id = subscription.plan_id),
          0
        ))
      end
    from applied
    where subscription.id = applied.id
    returning subscription.id
  ), events as (
    insert into public.subscription_events(vendor_id, subscription_id, event_type, new_status, performed_by_role)
    select vendor_id, id, 'scheduled_change_applied', 'active', 'system' from applied returning id
  )
  select count(*) into scheduled_applied from applied;

  with candidates as (
    select subscription.id, subscription.vendor_id, subscription.status,
      case subscription.status
        when 'trial' then coalesce(subscription.trial_end_date, subscription.expiry_date)
        when 'launch_offer' then coalesce(subscription.launch_offer_end_date, subscription.expiry_date)
        else subscription.expiry_date
      end effective_expiry,
      case when subscription.status = 'launch_offer'
        then private.subscription_setting_integer('subscription_launch_offer_grace_period_days', 0)
        when plan.slug = 'premium' then 0
        else coalesce(plan.grace_period_days, private.subscription_setting_integer('subscription_grace_period_days', 0))
      end grace_days
    from public.vendor_subscriptions subscription
    left join public.subscription_plans plan on plan.id = subscription.plan_id
    where subscription.status in ('trial','launch_offer','active','past_due')
  ), updated as (
    update public.vendor_subscriptions subscription set
      status = 'grace_period',
      grace_period_end_date = candidate.effective_expiry + make_interval(days => candidate.grace_days),
      updated_at = run_at
    from candidates candidate
    where subscription.id = candidate.id
      and candidate.effective_expiry <= run_at
      and candidate.grace_days > 0
      and candidate.effective_expiry + make_interval(days => candidate.grace_days) > run_at
    returning subscription.id, subscription.vendor_id, candidate.status previous_status
  ), events as (
    insert into public.subscription_events(
      vendor_id, subscription_id, event_type, previous_status, new_status,
      performed_by_role
    )
    select vendor_id, id, 'grace_period_started', previous_status, 'grace_period', 'system'
    from updated returning id
  )
  select count(*) into grace_started from updated;

  with candidates as (
    select subscription.id, subscription.vendor_id, subscription.status,
      case subscription.status
        when 'trial' then coalesce(subscription.trial_end_date, subscription.expiry_date)
        when 'launch_offer' then coalesce(subscription.launch_offer_end_date, subscription.expiry_date)
        when 'grace_period' then case when exists (select 1 from public.subscription_plans p where p.id = subscription.plan_id and p.slug = 'premium') then subscription.expiry_date else subscription.grace_period_end_date end
        else subscription.expiry_date
      end effective_expiry
    from public.vendor_subscriptions subscription
    where subscription.status in ('trial','launch_offer','active','past_due','grace_period','cancelled')
  ), updated as (
    update public.vendor_subscriptions subscription set
      status = 'expired', updated_at = run_at
    from candidates candidate
    where subscription.id = candidate.id
      and candidate.effective_expiry is not null
      and candidate.effective_expiry <= run_at
      and not (
        subscription.status <> 'grace_period' and not exists (select 1 from public.subscription_plans p where p.id = subscription.plan_id and p.slug = 'premium')
        and subscription.grace_period_end_date is not null
        and subscription.grace_period_end_date > run_at
      )
    returning subscription.id, subscription.vendor_id, candidate.status previous_status
  ), events as (
    insert into public.subscription_events(
      vendor_id, subscription_id, event_type, previous_status, new_status,
      performed_by_role
    )
    select vendor_id, id, 'subscription_expired', previous_status, 'expired', 'system'
    from updated returning id
  )
  select count(*) into expired_count from updated;

  -- Safety net: a vendor who just lost paid/trial/launch/cancelled access
  -- and has no other current subscription row always falls back onto the
  -- permanent Free plan rather than being left with zero entitlements.
  select id into fallback_plan_id
  from public.subscription_plans
  where is_permanent and status = 'active' and archived_at is null
  order by display_order, created_at
  limit 1;

  if fallback_plan_id is not null then
    with needing_fallback as (
      select distinct subscription.vendor_id
      from public.vendor_subscriptions subscription
      where subscription.status = 'expired'
        and not exists (
          select 1 from public.vendor_subscriptions current
          where current.vendor_id = subscription.vendor_id
            and current.status in ('pending','trial','launch_offer','active','past_due','grace_period','suspended')
        )
    ), inserted as (
      insert into public.vendor_subscriptions(
        vendor_id, plan_id, status, access_source, start_date, expiry_date,
        grace_period_end_date, metadata
      )
      select vendor_id, fallback_plan_id, 'active', 'free_fallback', run_at, null, null,
        jsonb_build_object('fallback_from_expiry', true)
      from needing_fallback
      returning id, vendor_id
    ), events as (
      insert into public.subscription_events(vendor_id, subscription_id, event_type, new_status, performed_by_role)
      select vendor_id, id, 'free_fallback_activated', 'active', 'system' from inserted returning id
    )
    select count(*) into free_fallback_count from inserted;

    update public.vendors vendor set subscription_status = 'active', updated_at = run_at
    where exists (
      select 1 from public.vendor_subscriptions subscription
      where subscription.vendor_id = vendor.id and subscription.access_source = 'free_fallback'
        and subscription.status = 'active' and subscription.start_date >= run_at - interval '1 minute'
    );
  end if;

  update public.vendors vendor set subscription_status = 'expired', updated_at = run_at
  where exists (
    select 1 from public.vendor_subscriptions subscription
    where subscription.vendor_id = vendor.id and subscription.status = 'expired'
  ) and not exists (
    select 1 from public.vendor_subscriptions current
    where current.vendor_id = vendor.id
      and current.status in ('trial','launch_offer','active','past_due','grace_period')
  );

  with updated as (
    update public.subscription_payments set
      payment_status = 'failed',
      failure_code = 'stale_pending',
      failure_reason = 'Payment order expired before verification.',
      updated_at = run_at
    where payment_status in ('created','pending')
      and created_at < run_at - make_interval(
        mins => private.subscription_setting_integer('subscription_pending_payment_ttl_minutes', 30)
      )
    returning id
  ) select count(*) into stale_payments from updated;

  return jsonb_build_object(
    'launch_offers_created', launch_inserted,
    'scheduled_changes_applied', scheduled_applied,
    'grace_periods_started', grace_started,
    'subscriptions_expired', expired_count,
    'free_fallbacks_activated', free_fallback_count,
    'stale_payments_failed', stale_payments,
    'reminders_queued', reminder_count,
    'processed_at', run_at
  );
end;
$$;

-- A single durable retention window per expired paid subscription. Old expiries
-- receive a full warning window on rollout; never delete historical excess immediately.
create table private.premium_photo_retention (
 subscription_id uuid primary key references public.vendor_subscriptions(id) on delete cascade,
 vendor_id uuid not null references public.vendors(id) on delete cascade,
 started_at timestamptz not null,
 delete_after timestamptz not null,
 next_slot integer not null default 0 check (next_slot between 0 and 15),
 finished_at timestamptz
);
create table private.portfolio_deletion_outbox (
 media_id uuid primary key, vendor_id uuid not null,
 public_id text not null, secure_url text not null,
 created_at timestamptz not null default now(), attempts integer not null default 0,
 last_error text
);
alter table private.premium_photo_retention enable row level security;
alter table private.portfolio_deletion_outbox enable row level security;

create or replace function private.process_premium_photo_retention(run_at timestamptz default now())
returns void language plpgsql security definer set search_path='' as $$
declare episode record; photo_count integer; slot integer;
begin
 perform pg_advisory_xact_lock(hashtext('premium_photo_retention'));
 insert into private.premium_photo_retention(subscription_id,vendor_id,started_at,delete_after)
 select s.id,s.vendor_id,run_at,run_at+interval '3 days'
 from public.vendor_subscriptions s join public.subscription_plans p on p.id=s.plan_id
 where p.slug='premium' and s.status='expired'
 and (select count(*) from public.vendor_portfolio_media m where m.vendor_id=s.vendor_id and m.resource_type='image' and m.upload_status='completed')>15
 and not exists (select 1 from public.vendor_subscriptions n join public.subscription_plans np on np.id=n.plan_id
   where n.vendor_id=s.vendor_id and np.slug<>'free' and n.status in ('active','trial','launch_offer','past_due','grace_period','cancelled')
   and (n.expiry_date is null or n.expiry_date>run_at))
 and s.id=(select x.id from public.vendor_subscriptions x join public.subscription_plans xp on xp.id=x.plan_id where x.vendor_id=s.vendor_id and xp.slug='premium' order by x.created_at desc,x.id desc limit 1)
 on conflict do nothing;
 for episode in select * from private.premium_photo_retention where finished_at is null for update loop
   -- Serialise with renewals before deciding whether deletion is still allowed.
   perform 1 from public.vendor_subscriptions where vendor_id=episode.vendor_id for update;
   if exists(select 1 from public.vendor_subscriptions s join public.subscription_plans p on p.id=s.plan_id
     where s.vendor_id=episode.vendor_id and p.slug<>'free' and s.status in ('active','trial','launch_offer','past_due','grace_period','cancelled')
     and (s.expiry_date is null or s.expiry_date>run_at)) then
     update private.premium_photo_retention set finished_at=run_at where subscription_id=episode.subscription_id;
     continue;
   end if;
   select count(*) into photo_count from public.vendor_portfolio_media where vendor_id=episode.vendor_id and resource_type='image' and upload_status='completed';
   if photo_count<=15 then
     update private.premium_photo_retention set finished_at=run_at where subscription_id=episode.subscription_id;
     continue;
   end if;
   if run_at<episode.delete_after then
     slot:=floor(extract(epoch from(run_at-episode.started_at))/17280)::integer;
     -- At most one delivery per run; do not flood the inbox after an outage.
     if slot>=episode.next_slot and slot<15 then
       insert into public.vendor_notifications(vendor_id,title,body,kind,target_path,metadata)
       values(episode.vendor_id,'Upgrade to keep your portfolio images',
         format('Your Premium plan expired. You have %s images; the Free plan allows 15. Upgrade to Premium before %s to keep all your images. Images above the 15-image limit will be permanently removed after this 3-day grace period.',photo_count,to_char(episode.delete_after at time zone 'Asia/Kolkata','DD Mon YYYY HH24:MI')||' IST'),
         'premium_photo_expiry_warning','/VendorSubscription',jsonb_build_object('push_status','pending','subscription_id',episode.subscription_id,'slot',slot,'delete_after',episode.delete_after));
       update private.premium_photo_retention set next_slot=slot+1 where subscription_id=episode.subscription_id;
     end if;
   else
     -- Keep the oldest 15 completed images, deterministically. Storage deletion
     -- retries via an outbox even after database visibility has been removed.
     with excess as (
       select id from public.vendor_portfolio_media where vendor_id=episode.vendor_id and resource_type='image' and upload_status='completed'
       order by created_at,id offset 15
     ), removed as (
       delete from public.vendor_portfolio_media m using excess e where m.id=e.id returning m.*
     ) insert into private.portfolio_deletion_outbox(media_id,vendor_id,public_id,secure_url)
       select id,vendor_id,public_id,secure_url from removed on conflict do nothing;
     update private.premium_photo_retention set finished_at=run_at where subscription_id=episode.subscription_id;
   end if;
 end loop;
end;
$$;
revoke all on function private.process_premium_photo_retention(timestamptz) from public,anon,authenticated;

create or replace function public.list_pending_portfolio_deletions()
returns setof private.portfolio_deletion_outbox language sql security definer set search_path='' as $$
 select * from private.portfolio_deletion_outbox order by created_at limit 100;
$$;
create or replace function public.complete_portfolio_deletion(target_media_id uuid,error_message text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 if error_message is null then delete from private.portfolio_deletion_outbox where media_id=target_media_id;
 else update private.portfolio_deletion_outbox set attempts=attempts+1,last_error=left(error_message,1000) where media_id=target_media_id; end if;
end; $$;
revoke all on function public.list_pending_portfolio_deletions() from public,anon,authenticated;
revoke all on function public.complete_portfolio_deletion(uuid,text) from public,anon,authenticated;
grant execute on function public.list_pending_portfolio_deletions() to service_role;
grant execute on function public.complete_portfolio_deletion(uuid,text) to service_role;

-- Reuse the existing authenticated dispatcher and push-delivery path.
create or replace function public.list_pending_elite_expiry_pushes()
returns table(notification_id uuid,vendor_id uuid,profile_id uuid,title text,body text,target_path text,tokens text[])
language sql security definer set search_path='' as $$
 select n.id,n.vendor_id,v.profile_id,n.title,coalesce(n.body,''),n.target_path,
 coalesce(array_agg(t.token) filter(where t.token is not null),'{}'::text[])
 from public.vendor_notifications n join public.vendors v on v.id=n.vendor_id
 left join public.push_tokens t on t.profile_id=v.profile_id and t.role='vendor'
 where n.kind in ('elite_expiry_warning','premium_photo_expiry_warning') and n.metadata->>'push_status'='pending'
 group by n.id,n.vendor_id,v.profile_id;
$$;
create or replace function public.complete_elite_expiry_push(notification_id uuid,error_message text default null)
returns void language sql security definer set search_path='' as $$
 update public.vendor_notifications set metadata=metadata||jsonb_build_object('push_status',case when error_message is null then 'sent' else 'pending' end,'push_processed_at',now(),'push_error',error_message)
 where id=notification_id and kind in ('elite_expiry_warning','premium_photo_expiry_warning');
$$;
select cron.unschedule(jobid) from cron.job where jobname='royallagn-subscription-lifecycle-daily';
select cron.schedule('royallagn-subscription-lifecycle-daily','* * * * *',
 'select public.process_subscription_lifecycle(); select private.process_premium_photo_retention(); select public.dispatch_subscription_lifecycle();');
notify pgrst,'reload schema';
commit;
