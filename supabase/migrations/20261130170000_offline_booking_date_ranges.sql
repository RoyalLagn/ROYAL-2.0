-- Vendors may deliberately record overlapping offline work, while every online
-- checkout still treats any reserved online/offline date as unavailable.
create or replace function private.guard_booking_availability()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.vendor_id::text,0));
 if tg_op='UPDATE' then
   if new.vendor_id=old.vendor_id and new.start_date is not distinct from old.start_date
      and new.end_date is not distinct from old.end_date and new.event_date=old.event_date
      and private.booking_reserves_dates(old.booking_status,old.soft_lock_expires_at) then return new; end if;
 end if;
 if private.booking_reserves_dates(new.booking_status,new.soft_lock_expires_at) and new.source='online' then
   if exists(select 1 from public.vendor_bookings b where b.vendor_id=new.vendor_id and b.id<>new.id
     and private.booking_reserves_dates(b.booking_status,b.soft_lock_expires_at)
     and coalesce(b.start_date,b.event_date)<=coalesce(new.end_date,new.event_date)
     and coalesce(b.end_date,b.event_date)>=coalesce(new.start_date,new.event_date)) then
     raise exception 'Selected dates are already reserved. Refresh availability.' using errcode='23P01';
   end if;
   if exists(select 1 from generate_series(coalesce(new.start_date,new.event_date),coalesce(new.end_date,new.event_date),'1 day') d
     where private.effective_vendor_availability_status(new.vendor_id,d::date)::text='blocked') then
     raise exception 'Selected dates are unavailable.' using errcode='23P01';
   end if;
 end if;
 return new;
end $$;

create or replace function public.create_offline_booking_range(
 p_vendor_id uuid,p_customer_name text,p_customer_phone text,p_event_date date,p_end_date date,
 p_event_type text,p_package_title text,p_total_amount numeric,p_advance_amount numeric,p_notes text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.vendor_bookings; k text; days integer;
begin
 if not (private.owns_vendor(p_vendor_id) or private.is_admin_or_service()) then raise exception 'Vendor ownership required' using errcode='42501'; end if;
 if trim(p_customer_name)='' or p_customer_phone !~ '^[0-9]{10,15}$' or p_event_date is null or p_end_date is null or p_end_date<p_event_date
 or p_total_amount is null or p_total_amount<=0 or p_total_amount='NaN'::numeric
 or p_advance_amount is null or p_advance_amount<0 or p_advance_amount>p_total_amount or p_advance_amount='NaN'::numeric then
 raise exception 'Invalid customer, date range or received amount' using errcode='22023'; end if;
 days:=(p_end_date-p_event_date)+1;
 k:='offline-range:'||md5(jsonb_build_array(p_vendor_id,trim(p_customer_name),p_customer_phone,p_event_date,p_end_date,p_event_type,p_package_title,p_total_amount,p_advance_amount,p_notes)::text);
 perform pg_advisory_xact_lock(hashtextextended(p_vendor_id::text,0));
 select * into b from public.vendor_bookings where checkout_request_key=k;
 if found then
   if lower(b.booking_status) like '%cancel%' or lower(b.booking_status) like '%reject%' then raise exception 'An identical cancelled booking already exists. Review that record before recording it again.'; end if;
   return to_jsonb(b);
 end if;
 insert into public.vendor_bookings(booking_id,ticket_id,vendor_id,customer_name,customer_phone,event_date,start_date,end_date,total_days,
 event_type,package_title,package_price,total_amount,advance_amount,due_amount,booking_status,payment_status,source,special_notes,checkout_request_key)
 values('bkg_off_'||gen_random_uuid()::text,'RL-'||gen_random_uuid()::text,p_vendor_id,trim(p_customer_name),p_customer_phone,p_event_date,p_event_date,p_end_date,days,
 p_event_type,p_package_title,p_total_amount,p_total_amount,p_advance_amount,p_total_amount-p_advance_amount,'confirmed',
 case when p_advance_amount=0 then 'pending' when p_advance_amount=p_total_amount then 'paid' else 'paid_advance' end,'offline',p_notes,k) returning * into b;
 return to_jsonb(b);
end $$;
revoke all on function public.create_offline_booking_range(uuid,text,text,date,date,text,text,numeric,numeric,text) from public,anon;
grant execute on function public.create_offline_booking_range(uuid,text,text,date,date,text,text,numeric,numeric,text) to authenticated,service_role;
