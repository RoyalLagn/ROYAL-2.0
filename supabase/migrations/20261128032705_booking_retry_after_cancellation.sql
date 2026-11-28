begin;
-- Cancelled intents may be deliberately booked again; retry chains still converge on one active record.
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
 loop
   select * into b from public.vendor_bookings where checkout_request_key=k;
   exit when not found;
   if lower(b.booking_status) ~ '(cancel|reject)' then k:=k||':'||b.id::text; continue; end if;
   return to_jsonb(b);
 end loop;
 insert into public.vendor_bookings(booking_id,ticket_id,vendor_id,customer_name,customer_phone,event_date,start_date,end_date,total_days,
 event_type,package_title,package_price,total_amount,advance_amount,due_amount,booking_status,payment_status,source,special_notes,checkout_request_key)
 values('bkg_off_'||gen_random_uuid()::text,'RL-'||gen_random_uuid()::text,p_vendor_id,trim(p_customer_name),p_customer_phone,p_event_date,p_event_date,p_event_date,1,
 p_event_type,p_package_title,p_total_amount,p_total_amount,p_advance_amount,p_total_amount-p_advance_amount,'confirmed',
 case when p_advance_amount=0 then 'pending' when p_advance_amount=p_total_amount then 'paid' else 'paid_advance' end,'offline',p_notes,k) returning * into b;
 return to_jsonb(b);
end $$;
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
commit;
