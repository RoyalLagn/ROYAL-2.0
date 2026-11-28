begin;
alter table public.vendor_bookings add column if not exists checkout_order_claimed_at timestamptz;
alter table public.vendor_bookings add column if not exists checkout_request_key text;
alter table public.vendor_bookings add column if not exists payment_method text;
alter table public.vendor_bookings add column if not exists paid_at timestamptz;
create unique index vendor_bookings_checkout_request_key on public.vendor_bookings(checkout_request_key) where checkout_request_key is not null;
create unique index vendor_bookings_gateway_payment_unique on public.vendor_bookings(razorpay_payment_id) where razorpay_payment_id is not null;
create unique index vendor_bookings_gateway_order_unique on public.vendor_bookings(razorpay_order_id) where razorpay_order_id is not null;
-- All mutations go through owned, validating RPCs or verified gateway functions.
revoke insert, update, delete on public.vendor_bookings from anon, authenticated;
revoke all on function public.create_zero_fee_booking from public, anon, authenticated;
revoke all on function public.finalize_connection_booking_fee from public, anon, authenticated;

create or replace function private.booking_reserves_dates(p_status text,p_expiry timestamptz)
returns boolean language sql stable set search_path='' as $$
 select lower(p_status) in ('admin_pending','vendor_pending','accepted','confirmed','pending_vendor_confirmation','pending')
 or (p_status='pending_payment' and p_expiry>now());
$$;

-- Serialize competing reservations for the same vendor. Existing historical overlaps
-- are preserved; only new reservations/date changes must satisfy availability.
create or replace function private.guard_booking_availability()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.vendor_id::text,0));
 if tg_op='UPDATE' then
   if new.vendor_id=old.vendor_id and new.start_date is not distinct from old.start_date
      and new.end_date is not distinct from old.end_date and new.event_date=old.event_date
      and private.booking_reserves_dates(old.booking_status,old.soft_lock_expires_at) then return new; end if;
 end if;
 if private.booking_reserves_dates(new.booking_status,new.soft_lock_expires_at) then
   if exists(select 1 from public.vendor_bookings b where b.vendor_id=new.vendor_id and b.id<>new.id
     and private.booking_reserves_dates(b.booking_status,b.soft_lock_expires_at)
     and coalesce(b.start_date,b.event_date)<=coalesce(new.end_date,new.event_date)
     and coalesce(b.end_date,b.event_date)>=coalesce(new.start_date,new.event_date)) then
     raise exception 'Selected dates are already reserved. Refresh availability.' using errcode='23P01';
   end if;
   if new.source='online' and exists(select 1 from generate_series(coalesce(new.start_date,new.event_date),coalesce(new.end_date,new.event_date),'1 day') d
     where private.effective_vendor_availability_status(new.vendor_id,d::date)::text='blocked') then
     raise exception 'Selected dates are unavailable.' using errcode='23P01';
   end if;
 end if;
 return new;
end $$;
create trigger trg_booking_availability before insert or update on public.vendor_bookings
for each row execute function private.guard_booking_availability();

create or replace function public.get_vendor_availability_calendar(target_vendor_id uuid,start_date date,end_date date)
returns table(date date,status public.vendor_availability_status,is_exception boolean,booking_blocked boolean)
language sql stable security definer set search_path='' as $$
 select day::date,private.effective_vendor_availability_status(target_vendor_id,day::date),exception.id is not null,
 exists(select 1 from public.vendor_bookings b where b.vendor_id=target_vendor_id
   and private.booking_reserves_dates(b.booking_status,b.soft_lock_expires_at)
   and day::date between coalesce(b.start_date,b.event_date) and coalesce(b.end_date,b.event_date))
 from generate_series(start_date,end_date,'1 day') day
 left join public.vendor_availability exception on exception.vendor_id=target_vendor_id and exception.date=day::date
 where start_date<=end_date and end_date-start_date<=730
 and (private.vendor_is_public(target_vendor_id) or private.workspace_vendor_owned(target_vendor_id) or private.is_admin_or_service()) order by day;
$$;

create or replace function public.create_offline_booking(p_vendor_id uuid,p_customer_name text,p_customer_phone text,p_event_date date,
 p_event_type text,p_package_title text,p_total_amount numeric,p_advance_amount numeric,p_notes text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.vendor_bookings; k text;
begin
 if not (private.owns_vendor(p_vendor_id) or private.is_admin_or_service()) then raise exception 'Vendor ownership required' using errcode='42501'; end if;
 if trim(p_customer_name)='' or p_customer_phone !~ '^[0-9]{10,15}$' or p_event_date is null
 or p_total_amount is null or p_total_amount<=0 or p_total_amount='NaN'::numeric
 or p_advance_amount is null or p_advance_amount<0 or p_advance_amount>p_total_amount or p_advance_amount='NaN'::numeric then
 raise exception 'Invalid customer, date or received amount' using errcode='22023'; end if;
 -- A retry after a lost response returns the committed booking, even on another device.
 k:='offline:'||md5(jsonb_build_array(p_vendor_id,trim(p_customer_name),p_customer_phone,p_event_date,p_event_type,p_package_title,p_total_amount,p_advance_amount,p_notes)::text);
 perform pg_advisory_xact_lock(hashtextextended(p_vendor_id::text,0));
 select * into b from public.vendor_bookings where checkout_request_key=k;
 if found then
   if lower(b.booking_status) like '%cancel%' or lower(b.booking_status) like '%reject%' then raise exception 'An identical cancelled booking already exists. Review that record before recording it again.'; end if;
   return to_jsonb(b);
 end if;
 insert into public.vendor_bookings(booking_id,ticket_id,vendor_id,customer_name,customer_phone,event_date,start_date,end_date,total_days,
 event_type,package_title,package_price,total_amount,advance_amount,due_amount,booking_status,payment_status,source,special_notes,checkout_request_key)
 values('bkg_off_'||gen_random_uuid()::text,'RL-'||gen_random_uuid()::text,p_vendor_id,trim(p_customer_name),p_customer_phone,p_event_date,p_event_date,p_event_date,1,
 p_event_type,p_package_title,p_total_amount,p_total_amount,p_advance_amount,p_total_amount-p_advance_amount,'confirmed',
 case when p_advance_amount=0 then 'pending' when p_advance_amount=p_total_amount then 'paid' else 'paid_advance' end,'offline',p_notes,k) returning * into b;
 return to_jsonb(b);
end $$;
revoke all on function public.create_offline_booking from public,anon;
grant execute on function public.create_offline_booking to authenticated,service_role;

-- Only server-calculated, authenticated checkout data is admitted here.
create or replace function public.reserve_booking_checkout(p_payload jsonb,p_request_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.vendor_bookings; r public.vendor_bookings; k text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Gateway service required' using errcode='42501'; end if;
 r:=jsonb_populate_record(null::public.vendor_bookings,p_payload);
 if r.customer_id is null or r.vendor_id is null or r.start_date is null or r.end_date<r.start_date
 or r.total_amount<=0 or r.total_amount is null or r.booking_fee_amount<0 then raise exception 'Invalid checkout payload'; end if;
 k:='online:'||r.customer_id::text||':'||p_request_key;
 if p_request_key is null or length(p_request_key)<10 then raise exception 'Checkout request key required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(r.vendor_id::text,0));
 select * into b from public.vendor_bookings where checkout_request_key=k;
 if found then
   if b.vendor_id<>r.vendor_id or b.total_amount<>r.total_amount or b.start_date<>r.start_date or b.end_date<>r.end_date
      or b.selected_packages is distinct from r.selected_packages or b.add_ons is distinct from r.add_ons then
      raise exception 'Checkout details changed; start a new booking'; end if;
   if b.booking_status='pending_payment' and b.soft_lock_expires_at<=now() then
     update public.vendor_bookings set soft_lock_expires_at=now()+interval '15 minutes' where id=b.id returning * into b;
   end if;
   return to_jsonb(b);
 end if;
 insert into public.vendor_bookings(booking_id,ticket_id,vendor_id,customer_id,customer_name,customer_phone,customer_email,event_date,start_date,end_date,
 total_days,event_type,package_id,package_title,package_price,selected_packages,add_ons,special_notes,total_amount,booking_fee_amount,
 referral_commission_amount,royallagn_commission_amount,advance_amount,due_amount,booking_status,payment_status,soft_lock_expires_at,referral_code,source,
 event_start_at,cancellation_cutoff_at,customer_contact_number,customer_whatsapp_number,service_map_url,booking_description,checkout_request_key)
 values('bkg_'||gen_random_uuid()::text,'RL-'||gen_random_uuid()::text,r.vendor_id,r.customer_id,r.customer_name,r.customer_phone,r.customer_email,r.event_date,r.start_date,r.end_date,
 r.total_days,r.event_type,r.package_id,r.package_title,r.package_price,r.selected_packages,r.add_ons,r.special_notes,r.total_amount,r.booking_fee_amount,
 r.referral_commission_amount,r.royallagn_commission_amount,r.advance_amount,r.due_amount,
 case when r.booking_fee_amount=0 then 'ADMIN_PENDING' else 'pending_payment' end,
 case when r.booking_fee_amount=0 then 'free_zero_fee' else 'pending' end,
 case when r.booking_fee_amount>0 then now()+interval '15 minutes' else null end,r.referral_code,'online',
 r.event_start_at,r.cancellation_cutoff_at,r.customer_contact_number,r.customer_whatsapp_number,r.service_map_url,r.booking_description,k) returning * into b;
 if b.booking_fee_amount=0 then
 insert into public.admin_notifications(title,body,kind,target_path,is_read) values('New zero-fee booking: '||b.ticket_id,'Verify availability and forward to vendor.','booking_request','/AdminBookings',false);
 end if;
 return to_jsonb(b);
end $$;
revoke all on function public.reserve_booking_checkout from public,anon,authenticated;
grant execute on function public.reserve_booking_checkout to service_role;

-- Shared by callback verification and signed webhooks, including late captures.
create or replace function public.finalize_verified_booking_payment(p_booking_id uuid,p_payment_id text,p_order_id text default null,p_method text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.vendor_bookings; result jsonb; conflict boolean;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Gateway service required' using errcode='42501'; end if;
 select * into b from public.vendor_bookings where id=p_booking_id;
 if not found then raise exception 'Booking not found'; end if;
 perform pg_advisory_xact_lock(hashtextextended(b.vendor_id::text,0));
 select * into b from public.vendor_bookings where id=p_booking_id for update;
 if b.source<>'online' or b.razorpay_order_id is distinct from p_order_id or p_payment_id !~ '^pay_[A-Za-z0-9]+$' then raise exception 'Payment reference mismatch'; end if;
 if b.razorpay_payment_id is not null and b.razorpay_payment_id<>p_payment_id then raise exception 'Different payment already recorded; manual reconciliation required'; end if;
 if exists(select 1 from public.vendor_bookings where razorpay_payment_id=p_payment_id and id<>b.id) then raise exception 'Payment already used'; end if;
 if b.payment_status in ('paid_advance','paid_booking_fee','paid','refunded') and b.razorpay_payment_id=p_payment_id then
 return jsonb_build_object('success',true,'already_finalized',true,'booking_id',b.booking_id,'ticket_id',b.ticket_id,'booking_status',b.booking_status); end if;
 select exists(select 1 from public.vendor_bookings other where other.vendor_id=b.vendor_id and other.id<>b.id
 and private.booking_reserves_dates(other.booking_status,other.soft_lock_expires_at)
 and coalesce(other.start_date,other.event_date)<=coalesce(b.end_date,b.event_date)
 and coalesce(other.end_date,other.event_date)>=coalesce(b.start_date,b.event_date)) into conflict;
 if conflict or lower(b.booking_status) in ('customer_cancelled','admin_cancelled','vendor_rejected','cancelled','cancelled_by_vendor','cancelled_by_customer','rejected') then
 update public.vendor_bookings set booking_status=case when conflict then 'ADMIN_CANCELLED' else booking_status end,
 payment_status='paid_advance',razorpay_payment_id=p_payment_id,payment_method=p_method,paid_at=now(),refund_status='pending',refund_amount=b.booking_fee_amount,
 soft_lock_expires_at=null,cancellation_reason=coalesce(cancellation_reason,'Late payment received after date reservation expired; refund required') where id=b.id;
 insert into public.booking_refund_requests(booking_id,customer_id,vendor_id,razorpay_order_id,razorpay_payment_id,amount,status,reason)
 values(b.id,b.customer_id,b.vendor_id,p_order_id,p_payment_id,b.booking_fee_amount,'pending','Captured payment for cancelled/unavailable booking')
 on conflict(booking_id) do update set razorpay_payment_id=excluded.razorpay_payment_id,amount=excluded.amount,status='pending';
 insert into public.admin_notifications(title,body,kind,target_path,is_read) values('Captured booking needs refund: '||b.ticket_id,'Late captured payment recorded; process the queued refund.','booking_cancelled','/AdminBookings',false);
 return jsonb_build_object('success',true,'booking_id',b.booking_id,'ticket_id',b.ticket_id,'booking_status','ADMIN_CANCELLED','refund_pending',true);
 end if;
 result:=public.finalize_connection_booking_fee(b.id,p_payment_id,p_order_id,p_method);
 update public.vendor_bookings set payment_method=p_method,paid_at=coalesce(paid_at,now()) where id=b.id;
 return result;
end $$;
revoke all on function public.finalize_verified_booking_payment from public,anon,authenticated;
grant execute on function public.finalize_verified_booking_payment to service_role;


create or replace function public.reconcile_booking_gateway_refund(p_booking_id uuid,p_payment_id text,p_refund_id text,p_amount_minor bigint,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.vendor_bookings; r public.booking_refund_requests; result jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Gateway service required' using errcode='42501'; end if;
 select * into b from public.vendor_bookings where id=p_booking_id for update;
 select * into r from public.booking_refund_requests where booking_id=p_booking_id for update;
 if b.id is null or r.id is null or b.razorpay_payment_id is distinct from p_payment_id
 or p_refund_id !~ '^rfnd_[A-Za-z0-9]+$' or p_amount_minor<>round(r.amount*100) or p_status not in ('refunded','failed') then
 raise exception 'Refund does not match the full queued booking refund; manual review required'; end if;
 if r.status in ('refunded','REFUND_SUCCESSFUL') then return jsonb_build_object('success',true,'already_processed',true); end if;
 if p_status='refunded' then
 result:=public.process_admin_refund(p_booking_id,'Verified Razorpay refund webhook',p_refund_id);
 update public.vendor_bookings set payment_status='refunded' where id=p_booking_id;
 else
 result:=public.process_booking_refund(p_booking_id,'failed',p_refund_id,'Razorpay refund failed; retry or review in Razorpay');
 end if;
 return result;
end $$;
revoke all on function public.reconcile_booking_gateway_refund from public,anon,authenticated;
grant execute on function public.reconcile_booking_gateway_refund to service_role;

create or replace function public.admin_cancel_booking(
  p_booking_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_refund_amt numeric := 0;
  v_comm public.referral_commissions;
begin
  if not private.is_admin_or_service() then
    raise exception 'Unauthorized: Service or admin role required' using errcode = '42501';
  end if;

  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.booking_status in ('ACCEPTED', 'confirmed') then
    raise exception 'Cannot cancel booking after formal vendor acceptance' using errcode = '22023';
  end if;

  if v_booking.booking_status in ('ADMIN_CANCELLED', 'CUSTOMER_CANCELLED', 'VENDOR_REJECTED', 'cancelled') then
    return jsonb_build_object(
      'success', true,
      'already_cancelled', true,
      'booking_id', v_booking.booking_id,
      'refund_status', v_booking.refund_status
    );
  end if;

  v_refund_amt := case when v_booking.source='online' and v_booking.razorpay_payment_id is not null
      and v_booking.payment_status in ('paid_advance','paid_booking_fee','paid')
      then coalesce(nullif(v_booking.booking_fee_amount,0),v_booking.advance_amount,0) else 0 end;

  update public.vendor_bookings
  set booking_status = 'ADMIN_CANCELLED',
      admin_cancelled_at = now(),
      cancelled_at = now(),
      cancelled_by = 'admin',
      admin_cancellation_reason = p_reason,
      cancellation_reason = p_reason,
      refund_status = case when v_refund_amt > 0 then 'pending' else null end,
      refund_amount = case when v_refund_amt > 0 then v_refund_amt else 0 end,
      soft_lock_expires_at = now(),
      updated_at = now()
  where id = p_booking_id;

  if v_refund_amt > 0 then
    insert into public.booking_refund_requests (
      booking_id,
      customer_id,
      vendor_id,
      razorpay_order_id,
      razorpay_payment_id,
      amount,
      status,
      reason
    ) values (
      v_booking.id,
      v_booking.customer_id,
      v_booking.vendor_id,
      v_booking.razorpay_order_id,
      v_booking.razorpay_payment_id,
      v_refund_amt,
      'pending',
      coalesce(nullif(p_reason, ''), 'Cancelled by Admin')
    )
    on conflict (booking_id) do update
      set amount = v_refund_amt,
          status = 'pending',
          reason = coalesce(nullif(p_reason, ''), 'Cancelled by Admin');
  end if;

  update public.referral_commissions
  set status = 'cancelled',
      updated_at = now()
  where booking_record_id = p_booking_id
    and status = 'pending'
  returning * into v_comm;

  if found and v_comm.referrer_reward > 0 then
    update public.referral_profiles
    set pending_earnings = greatest(0, pending_earnings - v_comm.referrer_reward),
        updated_at = now()
    where customer_id = v_comm.referrer_id;
  end if;

  if v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'booking_cancelled_admin',
      'Booking Request Cancelled by RoyalLagn',
      case
        when v_refund_amt > 0 then format('Your booking was cancelled (%s). Your 100%% booking fee of ₹%s has been queued for a full refund.', coalesce(p_reason, 'Vendor unavailable'), v_refund_amt)
        else format('Your zero-fee booking was cancelled (%s).', coalesce(p_reason, 'Vendor unavailable'))
      end,
      format('/ticket?ticket_id=%s&booking_id=%s', v_booking.ticket_id, v_booking.booking_id),
      jsonb_build_object('booking_id', v_booking.booking_id, 'refund_amount', v_refund_amt)
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'booking_status', 'ADMIN_CANCELLED',
    'refund_amount', v_refund_amt,
    'booking_id', v_booking.booking_id
  );
end;
$$;

create or replace function public.vendor_reject_booking(
  p_booking_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_vendor_name text := 'Wedding Vendor';
  v_refund_amt numeric := 0;
  v_comm public.referral_commissions;
begin
  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if not (private.owns_vendor(v_booking.vendor_id) or private.is_admin_or_service()) then
    raise exception 'Unauthorized: Caller does not own this vendor' using errcode = '42501';
  end if;

  if v_booking.booking_status in ('ACCEPTED', 'confirmed') then
    raise exception 'Cannot reject booking after formal vendor acceptance' using errcode = '22023';
  end if;

  if v_booking.booking_status in ('VENDOR_REJECTED', 'CUSTOMER_CANCELLED', 'ADMIN_CANCELLED', 'cancelled') then
    return jsonb_build_object(
      'success', true,
      'already_rejected', true,
      'booking_id', v_booking.booking_id,
      'refund_status', v_booking.refund_status
    );
  end if;

  v_refund_amt := case when v_booking.source='online' and v_booking.razorpay_payment_id is not null
      and v_booking.payment_status in ('paid_advance','paid_booking_fee','paid')
      then coalesce(nullif(v_booking.booking_fee_amount,0),v_booking.advance_amount,0) else 0 end;

  update public.vendor_bookings
  set booking_status = 'VENDOR_REJECTED',
      vendor_rejected_at = now(),
      cancelled_at = now(),
      cancelled_by = 'vendor',
      rejection_reason = p_reason,
      cancellation_reason = p_reason,
      refund_status = case when v_refund_amt > 0 then 'pending' else null end,
      refund_amount = case when v_refund_amt > 0 then v_refund_amt else 0 end,
      soft_lock_expires_at = now(),
      updated_at = now()
  where id = p_booking_id;

  select coalesce(business_name, 'Wedding Vendor') into v_vendor_name
  from public.vendors
  where id = v_booking.vendor_id;

  if v_refund_amt > 0 then
    insert into public.booking_refund_requests (
      booking_id,
      customer_id,
      vendor_id,
      razorpay_order_id,
      razorpay_payment_id,
      amount,
      status,
      reason
    ) values (
      v_booking.id,
      v_booking.customer_id,
      v_booking.vendor_id,
      v_booking.razorpay_order_id,
      v_booking.razorpay_payment_id,
      v_refund_amt,
      'pending',
      coalesce(nullif(p_reason, ''), 'Rejected by vendor')
    )
    on conflict (booking_id) do update
      set amount = v_refund_amt,
          status = 'pending',
          reason = coalesce(nullif(p_reason, ''), 'Rejected by vendor');
  end if;

  update public.referral_commissions
  set status = 'cancelled',
      updated_at = now()
  where booking_record_id = p_booking_id
    and status = 'pending'
  returning * into v_comm;

  if found and v_comm.referrer_reward > 0 then
    update public.referral_profiles
    set pending_earnings = greatest(0, pending_earnings - v_comm.referrer_reward),
        updated_at = now()
    where customer_id = v_comm.referrer_id;
  end if;

  if v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'booking_rejected_vendor',
      'Booking Request Declined by Vendor',
      case
        when v_refund_amt > 0 then format('Vendor %s was unable to accept your request (%s). Your 100%% booking fee of ₹%s has been queued for a full refund.', v_vendor_name, coalesce(p_reason, 'Vendor unavailable'), v_refund_amt)
        else format('Vendor %s was unable to accept your request (%s).', v_vendor_name, coalesce(p_reason, 'Vendor unavailable'))
      end,
      format('/ticket?ticket_id=%s&booking_id=%s', v_booking.ticket_id, v_booking.booking_id),
      jsonb_build_object('booking_id', v_booking.booking_id, 'refund_amount', v_refund_amt)
    );
  end if;

  insert into public.admin_notifications (
    title,
    body,
    kind,
    target_path,
    is_read
  ) values (
    format('Booking Rejected by Vendor: Ticket #%s', v_booking.ticket_id),
    format('Vendor %s declined booking for %s. Reason: %s. 100%% refund of ₹%s queued.',
      v_vendor_name,
      v_booking.customer_name,
      coalesce(p_reason, 'None'),
      v_refund_amt
    ),
    'booking_cancelled',
    '/AdminBookings',
    false
  );

  return jsonb_build_object(
    'success', true,
    'booking_status', 'VENDOR_REJECTED',
    'refund_amount', v_refund_amt,
    'booking_id', v_booking.booking_id
  );
end;
$$;

create or replace function public.customer_cancel_booking(
  p_booking_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_refund_amt numeric := 0;
  v_comm public.referral_commissions;
begin
  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if (v_booking.customer_id is null or auth.uid() is distinct from v_booking.customer_id) and not private.is_admin_or_service() then
    raise exception 'Unauthorized: You do not own this booking' using errcode = '42501';
  end if;

  if v_booking.booking_status in ('ACCEPTED', 'accepted', 'confirmed') then
    raise exception 'Cancellation prohibited: Booking has already been formally accepted by the vendor.' using errcode = '22023';
  end if;

  if v_booking.booking_status in ('CUSTOMER_CANCELLED', 'ADMIN_CANCELLED', 'VENDOR_REJECTED', 'cancelled') then
    return jsonb_build_object(
      'success', true,
      'already_cancelled', true,
      'booking_id', v_booking.booking_id,
      'refund_status', v_booking.refund_status
    );
  end if;

  v_refund_amt := case when v_booking.source='online' and v_booking.razorpay_payment_id is not null
      and v_booking.payment_status in ('paid_advance','paid_booking_fee','paid')
      then coalesce(nullif(v_booking.booking_fee_amount,0),v_booking.advance_amount,0) else 0 end;

  update public.vendor_bookings
  set booking_status = 'CUSTOMER_CANCELLED',
      cancelled_at = now(),
      cancelled_by = 'customer',
      cancellation_reason = p_reason,
      rejection_reason = p_reason,
      refund_status = case when v_refund_amt > 0 then 'pending' else null end,
      refund_amount = case when v_refund_amt > 0 then v_refund_amt else 0 end,
      soft_lock_expires_at = now(),
      updated_at = now()
  where id = p_booking_id;

  if v_refund_amt > 0 then
    insert into public.booking_refund_requests (
      booking_id,
      customer_id,
      vendor_id,
      razorpay_order_id,
      razorpay_payment_id,
      amount,
      status,
      reason
    ) values (
      v_booking.id,
      v_booking.customer_id,
      v_booking.vendor_id,
      v_booking.razorpay_order_id,
      v_booking.razorpay_payment_id,
      v_refund_amt,
      'pending',
      coalesce(nullif(p_reason, ''), 'Cancelled by customer before acceptance')
    )
    on conflict (booking_id) do update
      set amount = v_refund_amt,
          status = 'pending',
          reason = coalesce(nullif(p_reason, ''), 'Cancelled by customer before acceptance');
  end if;

  update public.referral_commissions
  set status = 'cancelled',
      updated_at = now()
  where booking_record_id = p_booking_id
    and status = 'pending'
  returning * into v_comm;

  if found and v_comm.referrer_reward > 0 then
    update public.referral_profiles
    set pending_earnings = greatest(0, pending_earnings - v_comm.referrer_reward),
        updated_at = now()
    where customer_id = v_comm.referrer_id;
  end if;

  insert into public.admin_notifications (
    title,
    body,
    kind,
    target_path,
    is_read
  ) values (
    format('Booking Cancelled by Customer: Ticket #%s', v_booking.ticket_id),
    format('Customer %s cancelled booking #%s before vendor acceptance. Full refund of ₹%s queued in Admin Refunds.',
      v_booking.customer_name,
      v_booking.ticket_id,
      v_refund_amt
    ),
    'booking_cancelled',
    '/AdminBookings',
    false
  );

  return jsonb_build_object(
    'success', true,
    'booking_status', 'CUSTOMER_CANCELLED',
    'refund_amount', v_refund_amt,
    'booking_id', v_booking.booking_id
  );
end;
$$;

create or replace function public.confirm_vendor_booking(target_booking_id uuid) returns jsonb language sql security definer set search_path='' as $$ select public.vendor_accept_booking(target_booking_id); $$;

create or replace function public.cancel_customer_booking(target_booking_id uuid,cancel_reason text) returns jsonb language sql security definer set search_path='' as $$ select public.customer_cancel_booking(target_booking_id,cancel_reason); $$;

create or replace function public.cancel_vendor_booking(target_booking_id uuid,cancel_reason text) returns jsonb language sql security definer set search_path='' as $$ select public.vendor_reject_booking(target_booking_id,cancel_reason); $$;



create or replace function public.process_booking_refund(
  p_booking_id uuid,
  p_refund_status text,
  p_txn_ref text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
begin
  if not private.is_admin_or_service() then
    raise exception 'Unauthorized: Service or admin role required' using errcode = '42501';
  end if;

  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if p_refund_status not in ('pending','processing','refunded','failed','REFUND_PENDING','REFUND_PROCESSING','REFUND_SUCCESSFUL','REFUND_FAILED') then
    raise exception 'Invalid refund status'; end if;
  if not exists(select 1 from public.booking_refund_requests where booking_id=p_booking_id and amount>0) then raise exception 'No paid refund is queued'; end if;
  if p_refund_status in ('refunded','REFUND_SUCCESSFUL') and coalesce(trim(p_txn_ref),'')='' then raise exception 'Completed refund transaction reference is required'; end if;
  if v_booking.refund_status in ('refunded','REFUND_SUCCESSFUL') then return jsonb_build_object('success',true,'already_processed',true); end if;

  update public.booking_refund_requests
  set status = p_refund_status,
      transaction_reference = coalesce(p_txn_ref, transaction_reference),
      notes = coalesce(p_notes, notes),
      processed_at = case when p_refund_status in ('refunded', 'REFUND_SUCCESSFUL') then now() else processed_at end,
      processed_by = auth.uid(),
      updated_at = now()
  where booking_id = p_booking_id;

  update public.vendor_bookings
  set payment_status = case when p_refund_status in ('refunded','REFUND_SUCCESSFUL') then 'refunded' else payment_status end,
      refund_status = p_refund_status,
      refund_notes = coalesce(p_notes, refund_notes),
      refunded_at = case when p_refund_status in ('refunded', 'REFUND_SUCCESSFUL') then now() else refunded_at end,
      updated_at = now()
  where id = p_booking_id;

  if p_refund_status in ('refunded', 'REFUND_SUCCESSFUL') and v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'refund_completed',
      'Refund Completed Successfully',
      format('Your 100%% booking fee refund of ₹%s has been successfully processed to your original payment method. Ref: %s',
        coalesce(v_booking.refund_amount, v_booking.booking_fee_amount, v_booking.advance_amount),
        coalesce(p_txn_ref, 'Standard Gateway Refund')
      ),
      format('/ticket?ticket_id=%s&booking_id=%s', v_booking.ticket_id, v_booking.booking_id),
      jsonb_build_object('booking_id', v_booking.booking_id, 'txn_ref', p_txn_ref)
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'booking_id', v_booking.booking_id,
    'refund_status', p_refund_status
  );
end;
$$;


create or replace function public.process_admin_refund(
  target_booking_id uuid,
  ref_notes text,
  txn_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_comm record;
  v_old_status text;
  v_ref_id uuid;
  v_reward numeric;
begin
  if not private.is_admin() and not private.is_admin_or_service() then
    raise exception 'Unauthorized: Admin access required' using errcode = '42501';
  end if;

  select * into v_booking
  from public.vendor_bookings
  where id = target_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if coalesce(trim(txn_ref),'')='' then raise exception 'Completed refund transaction reference required'; end if;
  if not exists(select 1 from public.booking_refund_requests where booking_id=target_booking_id and amount>0) then raise exception 'No paid refund is queued'; end if;
  if v_booking.refund_status in ('refunded','REFUND_SUCCESSFUL') then return jsonb_build_object('success',true,'already_processed',true); end if;
  update public.vendor_bookings
  set payment_status='refunded', refund_status = 'refunded',
      refunded_at = now(),
      refund_notes = coalesce(nullif(ref_notes, ''), 'Processed by admin'),
      updated_at = now()
  where id = target_booking_id;

  update public.booking_refund_requests
  set status = 'refunded',
      processed_at = now(),
      processed_by = auth.uid(),
      transaction_reference = txn_ref,
      notes = coalesce(nullif(ref_notes, ''), notes),
      updated_at = now()
  where booking_id = target_booking_id;

  -- Ensure referral commission is marked REVERSED and balances adjusted
  select status, referrer_id, referrer_reward into v_old_status, v_ref_id, v_reward
  from public.referral_commissions
  where booking_record_id = target_booking_id and status in ('pending', 'earned');

  if found then
    update public.referral_commissions
    set status = 'reversed',
        payout_status = case when payout_status = 'paid' then 'reversed' else payout_status end,
        updated_at = now()
    where booking_record_id = target_booking_id and status in ('pending', 'earned')
    returning * into v_comm;

    -- Reconcile balances from ledger
    perform public.reconcile_referral_profile_balances(v_ref_id);
  end if;

  if v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'refund_completed',
      'Refund Completed',
      'Your refund of ₹' || coalesce(v_booking.refund_amount, v_booking.advance_amount, 0)::text || ' for booking #' || v_booking.ticket_id || ' has been successfully processed.',
      '/ticket?ticket_id=' || v_booking.ticket_id || '&booking_id=' || v_booking.booking_id,
      jsonb_build_object(
        'ticket_id', v_booking.ticket_id,
        'booking_id', v_booking.booking_id,
        'refund_amount', coalesce(v_booking.refund_amount, v_booking.advance_amount, 0),
        'transaction_reference', txn_ref
      )
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'refund_status', 'refunded',
    'booking_id', v_booking.booking_id
  );
end;
$$;


create or replace function public.admin_forward_booking_to_vendor(
  p_booking_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_vendor_name text := 'Wedding Vendor';
begin
  if not private.is_admin_or_service() then
    raise exception 'Unauthorized: Service or admin role required' using errcode = '42501';
  end if;

  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.source='online' and not (
    (v_booking.payment_status in ('paid_advance','paid_booking_fee','paid') and v_booking.razorpay_payment_id is not null)
    or (v_booking.payment_status='free_zero_fee' and v_booking.booking_fee_amount=0)
  ) then raise exception 'Payment must be verified before forwarding or accepting this booking' using errcode='22023'; end if;

  if v_booking.booking_status in ('CUSTOMER_CANCELLED', 'ADMIN_CANCELLED', 'VENDOR_REJECTED', 'cancelled', 'rejected') then
    raise exception 'Cannot forward cancelled or rejected booking' using errcode = '22023';
  end if;

  if v_booking.booking_status in ('VENDOR_PENDING', 'vendor_pending', 'ACCEPTED', 'confirmed') then
    return jsonb_build_object(
      'success', true,
      'already_forwarded', true,
      'booking_id', v_booking.booking_id,
      'ticket_id', v_booking.ticket_id,
      'booking_status', v_booking.booking_status
    );
  end if;

  update public.vendor_bookings
  set booking_status = 'VENDOR_PENDING',
      admin_verified_at = coalesce(admin_verified_at, now()),
      forwarded_to_vendor_at = now(),
      updated_at = now()
  where id = p_booking_id;

  select coalesce(business_name, 'Wedding Vendor') into v_vendor_name
  from public.vendors
  where id = v_booking.vendor_id;

  insert into public.vendor_notifications (
    vendor_id,
    title,
    body,
    kind,
    target_path,
    is_read
  ) values (
    v_booking.vendor_id,
    'New Booking Request Forwarded by Admin!',
    format('%s has requested a booking for %s (Ticket #%s). Please review and accept or decline.',
      v_booking.customer_name,
      to_char(v_booking.event_date, 'DD Mon YYYY'),
      v_booking.ticket_id
    ),
    'booking_request',
    '/VendorBookings',
    false
  );

  if v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'booking_vendor_pending',
      'Booking Request Sent to Vendor',
      format('Admin has verified your request with %s. The request is now awaiting vendor dashboard acceptance.', v_vendor_name),
      format('/ticket?ticket_id=%s&booking_id=%s', v_booking.ticket_id, v_booking.booking_id),
      jsonb_build_object('booking_id', v_booking.booking_id, 'ticket_id', v_booking.ticket_id)
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'booking_id', v_booking.booking_id,
    'ticket_id', v_booking.ticket_id,
    'booking_status', 'VENDOR_PENDING'
  );
end;
$$;

create or replace function public.vendor_accept_booking(
  p_booking_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_vendor_name text := 'Wedding Vendor';
  v_comm public.referral_commissions;
begin
  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if not (private.owns_vendor(v_booking.vendor_id) or private.is_admin_or_service()) then
    raise exception 'Unauthorized: Caller does not own this vendor' using errcode = '42501';
  end if;

  if v_booking.source='online' and not (
    (v_booking.payment_status in ('paid_advance','paid_booking_fee','paid') and v_booking.razorpay_payment_id is not null)
    or (v_booking.payment_status='free_zero_fee' and v_booking.booking_fee_amount=0)
  ) then raise exception 'Payment must be verified before forwarding or accepting this booking' using errcode='22023'; end if;

  if v_booking.booking_status in ('CUSTOMER_CANCELLED', 'ADMIN_CANCELLED', 'VENDOR_REJECTED', 'cancelled', 'rejected') then
    raise exception 'Cannot accept booking: already %', v_booking.booking_status using errcode = '22023';
  end if;

  if v_booking.booking_status in ('ACCEPTED', 'accepted', 'confirmed') then
    return jsonb_build_object(
      'success', true,
      'already_accepted', true,
      'booking_id', v_booking.booking_id,
      'ticket_id', v_booking.ticket_id,
      'booking_status', v_booking.booking_status
    );
  end if;

  if v_booking.booking_status not in ('VENDOR_PENDING', 'vendor_pending', 'pending_vendor_confirmation', 'pending') then
    raise exception 'Booking cannot be accepted from current status: %', v_booking.booking_status using errcode = '22023';
  end if;

  update public.vendor_bookings
  set booking_status = 'ACCEPTED',
      vendor_accepted_at = now(),
      contact_unlocked_at = now(),
      updated_at = now()
  where id = p_booking_id;

  select coalesce(business_name, 'Wedding Vendor') into v_vendor_name
  from public.vendors
  where id = v_booking.vendor_id;

  update public.referral_commissions
  set status = 'earned',
      updated_at = now()
  where booking_record_id = p_booking_id
    and status = 'pending'
  returning * into v_comm;

  if found and v_comm.referrer_reward > 0 then
    update public.referral_profiles
    set pending_earnings = greatest(0, pending_earnings - v_comm.referrer_reward),
        earned_balance = earned_balance + v_comm.referrer_reward,
        successful_referrals = successful_referrals + 1,
        updated_at = now()
    where customer_id = v_comm.referrer_id;
  end if;

  if v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'booking_accepted',
      'Booking Confirmed! Contacts Unlocked',
      format('%s has formally accepted your booking! Direct contact details are now unlocked on your booking ticket.', v_vendor_name),
      format('/ticket?ticket_id=%s&booking_id=%s', v_booking.ticket_id, v_booking.booking_id),
      jsonb_build_object('booking_id', v_booking.booking_id, 'ticket_id', v_booking.ticket_id)
    );
  end if;

  insert into public.admin_notifications (
    title,
    body,
    kind,
    target_path,
    is_read
  ) values (
    format('Booking Accepted: Ticket #%s', v_booking.ticket_id),
    format('Vendor %s has formally accepted booking #%s for customer %s.', v_vendor_name, v_booking.ticket_id, v_booking.customer_name),
    'booking_confirmed',
    '/AdminBookings',
    false
  );

  return jsonb_build_object(
    'success', true,
    'booking_status', 'ACCEPTED',
    'booking_id', v_booking.booking_id,
    'ticket_id', v_booking.ticket_id,
    'contact_unlocked', true
  );
end;
$$;



revoke all on function public.admin_cancel_booking from public,anon;
grant execute on function public.admin_cancel_booking to authenticated,service_role;

revoke all on function public.admin_forward_booking_to_vendor from public,anon;
grant execute on function public.admin_forward_booking_to_vendor to authenticated,service_role;

revoke all on function public.vendor_accept_booking from public,anon;
grant execute on function public.vendor_accept_booking to authenticated,service_role;

revoke all on function public.vendor_reject_booking from public,anon;
grant execute on function public.vendor_reject_booking to authenticated,service_role;

revoke all on function public.customer_cancel_booking from public,anon;
grant execute on function public.customer_cancel_booking to authenticated,service_role;

revoke all on function public.confirm_vendor_booking from public,anon;
grant execute on function public.confirm_vendor_booking to authenticated,service_role;

revoke all on function public.cancel_vendor_booking from public,anon;
grant execute on function public.cancel_vendor_booking to authenticated,service_role;

revoke all on function public.cancel_customer_booking from public,anon;
grant execute on function public.cancel_customer_booking to authenticated,service_role;

revoke all on function public.process_booking_refund from public,anon;
grant execute on function public.process_booking_refund to authenticated,service_role;

revoke all on function public.process_admin_refund from public,anon;
grant execute on function public.process_admin_refund to authenticated,service_role;

revoke all on function public.record_booking_referral_commission from public,anon,authenticated;
grant execute on function public.record_booking_referral_commission to service_role;

create or replace function public.finalize_connection_booking_fee(
  p_booking_id uuid,
  p_payment_id text,
  p_order_id text default null,
  p_method text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking record;
  v_vendor_name text := 'Wedding Vendor';
  v_calc jsonb;
  v_ref_reward numeric := 0;
  v_rl_cut numeric := 0;
  v_fee numeric := 0;
  v_has_referral boolean := false;
  v_ref_code text;
begin
  if not private.is_admin_or_service() then
    raise exception 'Unauthorized: Service or admin role required' using errcode = '42501';
  end if;

  if p_payment_id is null or trim(p_payment_id) = '' then
    raise exception 'Valid Razorpay payment ID is required' using errcode = '22000';
  end if;

  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;

  if v_booking.booking_status in ('CUSTOMER_CANCELLED', 'ADMIN_CANCELLED', 'VENDOR_REJECTED', 'cancelled', 'rejected') then
    raise exception 'Cannot finalize payment for % booking', v_booking.booking_status using errcode = '22000';
  end if;

  if v_booking.razorpay_order_id is not null and p_order_id is not null and v_booking.razorpay_order_id <> p_order_id then
    raise exception 'Order ID mismatch: reservation order is %, provided order is %', v_booking.razorpay_order_id, p_order_id
      using errcode = '22000';
  end if;

  if v_booking.booking_status in ('ADMIN_PENDING', 'VENDOR_PENDING', 'ACCEPTED', 'confirmed')
     and v_booking.payment_status in ('paid_advance', 'paid_booking_fee', 'paid') then
    return jsonb_build_object(
      'success', true,
      'already_finalized', true,
      'booking_id', v_booking.booking_id,
      'ticket_id', v_booking.ticket_id,
      'booking_status', v_booking.booking_status,
      'booking_fee_amount', coalesce(v_booking.booking_fee_amount, v_booking.advance_amount)
    );
  end if;

  v_calc := public.calculate_referral_commission(v_booking.total_amount);
  v_fee := (v_calc ->> 'total_commission')::numeric;
  v_ref_code := upper(trim(coalesce(v_booking.referral_code, '')));

  if v_ref_code <> '' then
    if exists (select 1 from public.referral_profiles where referral_code = v_ref_code and customer_id is distinct from v_booking.customer_id)
       or exists (select 1 from public.profiles where referral_code = v_ref_code and id is distinct from v_booking.customer_id) then
      v_has_referral := true;
      v_ref_reward := (v_calc ->> 'referrer_reward')::numeric;
      v_rl_cut := (v_calc ->> 'royallagn_commission')::numeric;
    end if;
  end if;

  if not v_has_referral then
    v_ref_reward := 0;
    v_rl_cut := v_fee;
  end if;

  update public.vendor_bookings
  set booking_status = 'ADMIN_PENDING',
      payment_status = 'paid_advance',
      booking_fee_amount = v_fee,
      referral_commission_amount = v_ref_reward,
      royallagn_commission_amount = v_rl_cut,
      advance_amount = v_fee,
      due_amount = greatest(0, v_booking.total_amount - v_fee),
      razorpay_payment_id = p_payment_id,
      razorpay_order_id = coalesce(p_order_id, razorpay_order_id),
      soft_lock_expires_at = null,
      updated_at = now()
  where id = p_booking_id;

  select coalesce(business_name, 'Wedding Vendor') into v_vendor_name
  from public.vendors
  where id = v_booking.vendor_id;

  insert into public.admin_notifications (
    title,
    body,
    kind,
    target_path,
    is_read
  ) values (
    format('New Booking Fee Paid: Ticket #%s', v_booking.ticket_id),
    format('%s paid ₹%s booking fee for %s (%s). Please verify vendor availability and forward to vendor.',
      v_booking.customer_name,
      v_fee,
      v_vendor_name,
      coalesce(v_booking.package_title, 'Service')
    ),
    'booking_request',
    '/AdminBookings',
    false
  );

  if v_booking.customer_id is not null then
    insert into public.customer_notifications (
      customer_id,
      type,
      title,
      message,
      target_path,
      metadata
    ) values (
      v_booking.customer_id,
      'booking_admin_pending',
      'Booking Fee Received — Under Verification',
      format('Your booking fee of ₹%s has been successfully received. RoyalLagn is verifying vendor availability before forwarding.', v_fee),
      format('/ticket?ticket_id=%s&booking_id=%s', v_booking.ticket_id, v_booking.booking_id),
      jsonb_build_object(
        'booking_id', v_booking.booking_id,
        'ticket_id', v_booking.ticket_id,
        'booking_fee', v_fee
      )
    );
  end if;

  begin
    perform public.record_booking_referral_commission(p_booking_id);
  exception when others then
  end;

  return jsonb_build_object(
    'success', true,
    'booking_id', v_booking.booking_id,
    'ticket_id', v_booking.ticket_id,
    'booking_status', 'ADMIN_PENDING',
    'booking_fee_amount', v_fee
  );
end;
$$;
commit;
