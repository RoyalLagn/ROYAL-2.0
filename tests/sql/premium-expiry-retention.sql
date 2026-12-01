-- Transaction-only fixtures. No customer images or notifications survive rollback.
begin;
create temporary table expiry_fixture(v uuid,s uuid,t timestamptz);
set local session_replication_role=replica;
do $$
declare v uuid; a uuid; s uuid; p uuid; t timestamptz:=now(); i integer; n integer;
begin
 select vendor_id,id into v,a from public.vendor_portfolio_albums limit 1;
 select id into p from public.subscription_plans where slug='premium';
 if v is null or p is null then raise exception 'Portfolio/vendor fixture required'; end if;
 update public.vendor_subscriptions set status='expired',expiry_date=t-interval '1 day',grace_period_end_date=null,scheduled_plan_id=null,scheduled_change_at=null where vendor_id=v;
 insert into public.vendor_subscriptions(vendor_id,plan_id,status,access_source,start_date,expiry_date)
 values(v,p,'expired','paid_subscription',t-interval '31 days',t-interval '1 day') returning id into s;
 delete from public.vendor_portfolio_media where vendor_id=v;
 insert into public.vendor_portfolio_media(vendor_id,album_id,secure_url,public_id,resource_type,upload_status,processing_status)
 select v,a,'https://example.com/test/'||g,'test-'||g,'image','completed','ready' from generate_series(1,17) g;
 insert into expiry_fixture values(v,s,t);
end $$;
set local session_replication_role=origin;
do $$
declare v uuid; s uuid; t timestamptz; i integer; n integer;
begin
 select f.v,f.s,f.t into v,s,t from expiry_fixture f;
 perform private.process_premium_photo_retention(t);
 perform private.process_premium_photo_retention(t);
 select count(*) into n from public.vendor_notifications where metadata->>'subscription_id'=s::text;
 if n<>1 then raise exception 'Expected 1 deduplicated warning, got %',n; end if;
 for i in 1..14 loop perform private.process_premium_photo_retention(t+make_interval(secs=>i*17280)); end loop;
 select count(*) into n from public.vendor_notifications where metadata->>'subscription_id'=s::text;
 if n<>15 then raise exception 'Expected 15 warnings, got %',n; end if;
 perform private.process_premium_photo_retention(t+interval '3 days'-interval '1 second');
 select count(*) into n from public.vendor_portfolio_media where vendor_id=v;
 if n<>17 then raise exception 'Images removed before deadline'; end if;
 perform private.process_premium_photo_retention(t+interval '3 days');
 select count(*) into n from public.vendor_portfolio_media where vendor_id=v;
 if n<>15 then raise exception 'Expected 15 retained images, got %',n; end if;
 select count(*) into n from private.portfolio_deletion_outbox where vendor_id=v and public_id like 'test-%';
 if n<>2 then raise exception 'Expected 2 storage cleanup jobs, got %',n; end if;
end $$;
set local session_replication_role=replica;
insert into public.vendor_portfolio_media(vendor_id,album_id,secure_url,public_id,resource_type,upload_status,processing_status)
select f.v,a.id,'https://example.com/recheck/'||g,'renewal-test-'||g,'image','completed','ready'
from expiry_fixture f join lateral(select id from public.vendor_portfolio_albums where vendor_id=f.v limit 1)a on true cross join generate_series(1,2)g;
set local session_replication_role=origin;
do $$
declare f record; n integer;
begin
 select * into f from expiry_fixture;
 update public.vendor_subscriptions set expiry_date=f.t+interval '4 days' where id=f.s;
 perform private.process_premium_photo_retention(f.t+interval '4 days');
 if not exists(select 1 from private.premium_photo_retention where subscription_id=f.s and finished_at is null and next_slot=1 and delete_after=f.t+interval '7 days') then
   raise exception 'A later expiry must start a fresh 3-day window';
 end if;
 update public.vendor_subscriptions set status='active',expiry_date=f.t+interval '40 days' where id=f.s;
 perform private.process_premium_photo_retention(f.t+interval '5 days');
 perform private.process_premium_photo_retention(f.t+interval '8 days');
 select count(*) into n from public.vendor_portfolio_media where vendor_id=f.v;
 if n<>17 then raise exception 'Renewal must cancel cleanup: % retained',n; end if;
end $$;
select 'PASS: renewal cancels deletion; repeated expiry starts a fresh warning window' as renewal_result;
select 'PASS: no duplicates, 15 warnings, exact 3-day deadline, 15 retained, 2 storage cleanup jobs' as result;
rollback;
