begin;
alter table private.premium_photo_retention add column expired_at timestamptz;
update private.premium_photo_retention r set expired_at=coalesce(s.expiry_date,s.updated_at) from public.vendor_subscriptions s where s.id=r.subscription_id;
alter table private.premium_photo_retention alter column expired_at set not null;
create or replace function private.process_premium_photo_retention(run_at timestamptz default now())
returns void language plpgsql security definer set search_path='' as $$
declare episode record; photo_count integer; slot integer;
begin
 perform pg_advisory_xact_lock(hashtext('premium_photo_retention'));
 insert into private.premium_photo_retention(subscription_id,vendor_id,started_at,delete_after,expired_at)
 select s.id,s.vendor_id,run_at,run_at+interval '3 days',coalesce(s.expiry_date,s.updated_at)
 from public.vendor_subscriptions s join public.subscription_plans p on p.id=s.plan_id
 where p.slug='premium' and s.status='expired'
 and (select count(*) from public.vendor_portfolio_media m where m.vendor_id=s.vendor_id and m.resource_type='image' and m.upload_status='completed')>15
 and not exists (select 1 from public.vendor_subscriptions n join public.subscription_plans np on np.id=n.plan_id
   where n.vendor_id=s.vendor_id and np.slug<>'free' and n.status in ('active','trial','launch_offer','past_due','grace_period','cancelled')
   and (n.expiry_date is null or n.expiry_date>run_at))
 and s.id=(select x.id from public.vendor_subscriptions x join public.subscription_plans xp on xp.id=x.plan_id where x.vendor_id=s.vendor_id and xp.slug='premium' order by x.created_at desc,x.id desc limit 1)
 on conflict (subscription_id) do update set
 started_at=excluded.started_at,delete_after=excluded.delete_after,expired_at=excluded.expired_at,next_slot=0,finished_at=null
 where premium_photo_retention.finished_at is not null and excluded.expired_at>premium_photo_retention.expired_at;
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
commit;
