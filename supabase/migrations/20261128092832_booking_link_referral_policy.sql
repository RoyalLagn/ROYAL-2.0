begin;
-- Preserve existing bookings/commissions as policy v1; only new rows default to link-only v2.
alter table public.vendor_bookings add column booking_referral_policy smallint not null default 1 check (booking_referral_policy in (1,2));
alter table public.vendor_bookings alter column booking_referral_policy set default 2;
alter table public.vendor_bookings add column referral_link_verified boolean not null default false;
alter table public.vendor_bookings add constraint booking_verified_link_code check (booking_referral_policy=1 or referral_link_verified = (length(trim(coalesce(referral_code,'')))>0));
comment on column public.vendor_bookings.referral_link_verified is 'Set only by authenticated gateway service after validating a signed, customer/vendor-bound referral-link token.';
create or replace function private.guard_booking_referral_context() returns trigger language plpgsql set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' then
   if tg_op='INSERT' then new.booking_referral_policy:=2; new.referral_link_verified:=false; new.referral_code:=null;
   elsif new.booking_referral_policy is distinct from old.booking_referral_policy or new.referral_link_verified is distinct from old.referral_link_verified or new.referral_code is distinct from old.referral_code then
     raise exception 'Booking referral context cannot be changed' using errcode='42501';
   end if;
 end if;
 return new;
end $$;
revoke all on function private.guard_booking_referral_context() from public,anon,authenticated;
create trigger trg_guard_booking_referral_context before insert or update on public.vendor_bookings for each row execute function private.guard_booking_referral_context();
CREATE OR REPLACE FUNCTION public.reserve_booking_checkout(p_payload jsonb, p_request_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.vendor_bookings; r public.vendor_bookings; k text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Gateway service required' using errcode='42501'; end if;
 r:=jsonb_populate_record(null::public.vendor_bookings,p_payload);
 if r.customer_id is null or r.vendor_id is null or r.start_date is null or r.end_date<r.start_date
 or r.total_amount<=0 or r.total_amount is null or r.booking_fee_amount<0 then raise exception 'Invalid checkout payload'; end if;
 k:='online:'||r.customer_id::text||':'||p_request_key;
 if p_request_key is null or length(p_request_key)<10 then raise exception 'Checkout request key required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(r.vendor_id::text,0));
 loop
   select * into b from public.vendor_bookings where checkout_request_key=k;
   exit when not found;
   if lower(b.booking_status) ~ '(cancel|reject)' then k:=k||':'||b.id::text; continue; end if;
   if b.vendor_id<>r.vendor_id or b.total_amount<>r.total_amount or b.start_date<>r.start_date or b.end_date<>r.end_date
      or b.selected_packages is distinct from r.selected_packages or b.add_ons is distinct from r.add_ons then
      raise exception 'Checkout details changed; start a new booking'; end if;
   if b.booking_status='pending_payment' and b.soft_lock_expires_at<=now() then
     update public.vendor_bookings set soft_lock_expires_at=now()+interval '15 minutes' where id=b.id returning * into b;
   end if;
   return to_jsonb(b);
 end loop;
 insert into public.vendor_bookings(booking_id,ticket_id,vendor_id,customer_id,customer_name,customer_phone,customer_email,event_date,start_date,end_date,
 total_days,event_type,package_id,package_title,package_price,selected_packages,add_ons,special_notes,total_amount,booking_fee_amount,
 referral_commission_amount,royallagn_commission_amount,advance_amount,due_amount,booking_status,payment_status,soft_lock_expires_at,referral_code,source,
 event_start_at,cancellation_cutoff_at,customer_contact_number,customer_whatsapp_number,service_map_url,booking_description,checkout_request_key,booking_referral_policy,referral_link_verified)
 values('bkg_'||gen_random_uuid()::text,'RL-'||gen_random_uuid()::text,r.vendor_id,r.customer_id,r.customer_name,r.customer_phone,r.customer_email,r.event_date,r.start_date,r.end_date,
 r.total_days,r.event_type,r.package_id,r.package_title,r.package_price,r.selected_packages,r.add_ons,r.special_notes,r.total_amount,r.booking_fee_amount,
 r.referral_commission_amount,r.royallagn_commission_amount,r.advance_amount,r.due_amount,
 case when r.booking_fee_amount=0 then 'ADMIN_PENDING' else 'pending_payment' end,
 case when r.booking_fee_amount=0 then 'free_zero_fee' else 'pending' end,
 case when r.booking_fee_amount>0 then now()+interval '15 minutes' else null end,r.referral_code,'online',
 r.event_start_at,r.cancellation_cutoff_at,r.customer_contact_number,r.customer_whatsapp_number,r.service_map_url,r.booking_description,k,2,coalesce(r.referral_link_verified,false)) returning * into b;
 if b.booking_fee_amount=0 then
 insert into public.admin_notifications(title,body,kind,target_path,is_read) values('New zero-fee booking: '||b.ticket_id,'Verify availability and forward to vendor.','booking_request','/AdminBookings',false);
 end if;
 return to_jsonb(b);
end $function$
;
CREATE OR REPLACE FUNCTION public.record_booking_referral_commission(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_booking record;
  v_ref_code text;
  v_referrer_id uuid;
  v_calc jsonb;
  v_ref_reward numeric;
  v_rl_cut numeric;
  v_total_cut numeric;
  v_slab text;
  v_comm_rec public.referral_commissions;
begin
  select * into v_booking
  from public.vendor_bookings
  where id = p_booking_id;

  if not found then
    return jsonb_build_object('success', false, 'reason', 'booking_not_found');
  end if;

  -- RULE 1 GUARD: Commission MUST NOT be created before payment is verified!
  if coalesce(v_booking.payment_status, '') not in ('paid_advance', 'paid_booking_fee', 'paid')
     or v_booking.booking_status in ('pending_payment', 'cancelled_by_vendor', 'cancelled_by_customer', 'cancelled', 'CUSTOMER_CANCELLED', 'ADMIN_CANCELLED', 'VENDOR_REJECTED') then
    return jsonb_build_object('success', false, 'reason', 'payment_not_verified');
  end if;

  -- RULE 8 GUARD: Check if commission record already exists (idempotency & duplicate protection)
  select * into v_comm_rec
  from public.referral_commissions
  where booking_record_id = p_booking_id;

  if found then
    return jsonb_build_object(
      'success', true,
      'already_exists', true,
      'commission_id', v_comm_rec.id,
      'status', v_comm_rec.status
    );
  end if;

  -- New bookings use only the server-verified link snapshot, never account first-touch.
  if v_booking.booking_referral_policy >= 2 then
    v_ref_code := upper(trim(coalesce(v_booking.referral_code,'')));
    if not v_booking.referral_link_verified or v_ref_code='' then
      return jsonb_build_object('success',true,'reason','no_referral_link');
    end if;
    select customer_id into v_referrer_id from public.referral_profiles where referral_code=v_ref_code;
    if not found then select id into v_referrer_id from public.profiles where referral_code=v_ref_code; end if;
  else
  -- RULE 9 GUARD: PERSISTED ATTRIBUTION IS THE SOURCE OF TRUTH
  if v_booking.customer_id is not null then
    select referrer_customer_id, referral_code into v_referrer_id, v_ref_code
    from public.referral_attributions
    where referred_customer_id = v_booking.customer_id;
  end if;

  if v_referrer_id is null then
    v_ref_code := upper(trim(coalesce(v_booking.referral_code, '')));

    if v_ref_code <> '' then
      select customer_id into v_referrer_id
      from public.referral_profiles
      where referral_code = v_ref_code;

      if not found then
        select id into v_referrer_id
        from public.profiles
        where referral_code = v_ref_code;
      end if;

      if v_referrer_id is not null and v_booking.customer_id is not null and v_referrer_id <> v_booking.customer_id then
        insert into public.referral_attributions (
          referrer_customer_id,
          referred_customer_id,
          referral_code,
          attribution_source
        ) values (
          v_referrer_id,
          v_booking.customer_id,
          v_ref_code,
          'checkout'
        )
        on conflict (referred_customer_id) do nothing;
      end if;
    end if;
  end if;

  end if;

  if v_referrer_id is null then
    return jsonb_build_object('success', false, 'reason', 'no_referrer');
  end if;

  -- RULE 14 GUARD: Self-referral prevention
  if v_referrer_id = v_booking.customer_id then
    return jsonb_build_object('success', false, 'reason', 'self_referral_blocked');
  end if;

  -- RULE 4 GUARD: Calculate commission strictly on TOTAL BOOKING VALUE
  v_calc := public.calculate_referral_commission(v_booking.total_amount);
  v_ref_reward := (v_calc ->> 'referrer_reward')::numeric;
  v_rl_cut := (v_calc ->> 'royallagn_commission')::numeric;
  v_total_cut := (v_calc ->> 'total_commission')::numeric;
  v_slab := v_calc ->> 'slab';

  if v_ref_reward <= 0 and v_rl_cut <= 0 then
    return jsonb_build_object(
      'success', true,
      'zero_commission', true,
      'booking_total', v_booking.total_amount,
      'slab', v_slab
    );
  end if;

  insert into public.referral_commissions (
    booking_id,
    booking_record_id,
    ticket_id,
    referrer_id,
    referred_customer_id,
    referral_code,
    booking_total,
    advance_paid,
    remaining_due,
    commission_slab,
    referrer_reward,
    royallagn_commission,
    total_commission,
    status,
    payout_status
  ) values (
    v_booking.booking_id,
    v_booking.id,
    v_booking.ticket_id,
    v_referrer_id,
    v_booking.customer_id,
    v_ref_code,
    coalesce(v_booking.total_amount, 0),
    coalesce(v_booking.advance_amount, 0),
    coalesce(v_booking.due_amount, 0),
    v_slab,
    v_ref_reward,
    v_rl_cut,
    v_total_cut,
    'pending',
    'unpaid'
  )
  returning * into v_comm_rec;

  -- Reconcile balances from ledger
  perform public.reconcile_referral_profile_balances(v_referrer_id);

  -- Notify referrer about pending reward
  insert into public.customer_notifications (
    customer_id,
    type,
    title,
    message,
    target_path,
    metadata
  ) values (
    v_referrer_id,
    'referral_pending',
    'Pending Referral Reward: ₹' || v_ref_reward::text,
    'A friend booked with your referral code! You have ₹' || v_ref_reward::text || ' pending commission awaiting vendor confirmation.',
    '/(tabs)/referral',
    jsonb_build_object(
      'commission_id', v_comm_rec.id,
      'booking_id', v_booking.booking_id,
      'reward_amount', v_ref_reward,
      'slab', v_slab
    )
  );

  return jsonb_build_object(
    'success', true,
    'commission_id', v_comm_rec.id,
    'referrer_reward', v_ref_reward,
    'royallagn_commission', v_rl_cut,
    'slab', v_slab,
    'status', 'pending'
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.finalize_connection_booking_fee(p_booking_id uuid, p_payment_id text, p_order_id text DEFAULT NULL::text, p_method text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  if v_ref_code <> '' and (v_booking.booking_referral_policy=1 or v_booking.referral_link_verified) then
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

  if v_booking.booking_referral_policy >= 2 then
    -- A ledger-write failure must roll back finalization so callback/webhook recovery can retry.
    perform public.record_booking_referral_commission(p_booking_id);
  else
    begin perform public.record_booking_referral_commission(p_booking_id); exception when others then end;
  end if;

  return jsonb_build_object(
    'success', true,
    'booking_id', v_booking.booking_id,
    'ticket_id', v_booking.ticket_id,
    'booking_status', 'ADMIN_PENDING',
    'booking_fee_amount', v_fee
  );
end;
$function$
;
commit;
