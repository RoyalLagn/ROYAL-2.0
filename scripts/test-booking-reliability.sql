-- Isolated PostgreSQL integration tests; fixtures and auth helper stubs live only in the test database.
\set ON_ERROR_STOP on
begin;
insert into public.vendors(id,profile_id,business_name) values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','Booking test fixture');
select set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$ declare a jsonb; b jsonb; begin
 a:=public.create_offline_booking('11111111-1111-4111-8111-111111111111','Fixture customer','9876543210','2027-06-01','Wedding','Service',10000,0,null);
 b:=public.create_offline_booking('11111111-1111-4111-8111-111111111111','Fixture customer','9876543210','2027-06-01','Wedding','Service',10000,0,null);
 assert a->>'id'=b->>'id','offline retry duplicated booking';
 assert a->>'payment_status'='pending','zero received marked paid';
 assert (a->>'due_amount')::numeric=10000,'offline due incorrect';
 assert (select booking_blocked from public.get_vendor_availability_calendar('11111111-1111-4111-8111-111111111111','2027-06-01','2027-06-01')),'offline calendar missing';
 begin perform public.create_offline_booking('11111111-1111-4111-8111-111111111111','Other','9876543211','2027-06-01','Wedding','Service',10000,1,null); raise exception 'overlap accepted'; exception when exclusion_violation then null; end;
 begin perform public.create_offline_booking('11111111-1111-4111-8111-111111111111','Other','9876543211','2027-06-02','Wedding','Service',10000,-1,null); raise exception 'negative accepted'; exception when invalid_parameter_value then null; end;
 perform set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
 begin perform public.create_offline_booking('11111111-1111-4111-8111-111111111111','Other','9876543211','2027-06-02','Wedding','Service',10000,1,null); raise exception 'foreign vendor accepted'; exception when insufficient_privilege then null; end;
 assert not has_table_privilege('authenticated','public.vendor_bookings','INSERT'),'client can forge bookings';
 assert not has_table_privilege('authenticated','public.vendor_bookings','UPDATE'),'client can forge financial fields';
 assert not has_function_privilege('authenticated','public.create_zero_fee_booking(uuid,text,text,text,date,date,date,integer,text,uuid,text,numeric,jsonb,jsonb,text,text,text,text,text,text)','EXECUTE'),'zero fee bypass exposed';
end $$;
select set_config('request.jwt.claim.role','service_role',true);
do $$ declare payload jsonb; a jsonb; b jsonb; booking_uuid uuid; before_notifications integer; begin
 payload:=jsonb_build_object('vendor_id','11111111-1111-4111-8111-111111111111','customer_id','33333333-3333-4333-8333-333333333333','customer_name','Fixture online','customer_phone','9876543210','event_date','2027-06-02','start_date','2027-06-02','end_date','2027-06-03','total_days',2,'event_type','Wedding','package_title','Package','package_price',8000,'selected_packages','[]'::jsonb,'add_ons','[]'::jsonb,'total_amount',8000,'booking_fee_amount',500,'advance_amount',500,'due_amount',7500,'referral_commission_amount',0,'royallagn_commission_amount',500);
 a:=public.reserve_booking_checkout(payload,'integration-key-1');
 b:=public.reserve_booking_checkout(payload,'integration-key-1');
 assert a->>'id'=b->>'id','checkout retry duplicated reservation';
 assert a->>'customer_id'='33333333-3333-4333-8333-333333333333','customer ownership lost';
 booking_uuid:=(a->>'id')::uuid;
 update public.vendor_bookings set razorpay_order_id='order_fixture1' where id=booking_uuid;
 a:=public.finalize_verified_booking_payment(booking_uuid,'pay_fixture1','order_fixture1','upi');
 assert a->>'booking_status'='ADMIN_PENDING','payment bypassed admin verification';
 select count(*) into before_notifications from public.admin_notifications;
 b:=public.finalize_verified_booking_payment(booking_uuid,'pay_fixture1','order_fixture1','upi');
 assert b->>'already_finalized'='true','capture retry not idempotent';
 assert (select count(*) from public.admin_notifications)=before_notifications,'duplicate notifications';
 assert (select bool_and(booking_blocked) from public.get_vendor_availability_calendar('11111111-1111-4111-8111-111111111111','2027-06-02','2027-06-03')),'ADMIN_PENDING calendar missing';
 begin perform public.finalize_verified_booking_payment(booking_uuid,'pay_other','order_fixture1','upi'); raise exception 'different payment overwritten'; exception when raise_exception then assert sqlerrm like 'Different payment%'; end;
 perform public.admin_cancel_booking(booking_uuid,'Fixture cancellation');
 assert (select amount=500 from public.booking_refund_requests where booking_id=booking_uuid),'paid refund not queued';
 assert not (select booking_blocked from public.get_vendor_availability_calendar('11111111-1111-4111-8111-111111111111','2027-06-02','2027-06-02')),'cancelled dates not released';
 perform public.reconcile_booking_gateway_refund(booking_uuid,'pay_fixture1','rfnd_fixture1',50000,'refunded');
 assert (select payment_status='refunded' from public.vendor_bookings where id=booking_uuid),'refund payment history not synchronized';
 perform public.reconcile_booking_gateway_refund(booking_uuid,'pay_fixture1','rfnd_fixture1',50000,'refunded');
 -- Zero fee keeps authenticated customer ownership despite service-role database client.
 payload:=payload||jsonb_build_object('event_date','2027-06-04','start_date','2027-06-04','end_date','2027-06-04','total_amount',1000,'booking_fee_amount',0,'advance_amount',0,'due_amount',1000);
 a:=public.reserve_booking_checkout(payload,'integration-zero-fee');
 assert a->>'customer_id'='33333333-3333-4333-8333-333333333333' and a->>'payment_status'='free_zero_fee','zero fee unowned/incorrect';
 -- Unpaid cancellation must not queue imaginary refunds.
 payload:=payload||jsonb_build_object('event_date','2027-06-05','start_date','2027-06-05','end_date','2027-06-05','total_amount',8000,'booking_fee_amount',500,'advance_amount',500,'due_amount',7500);
 a:=public.reserve_booking_checkout(payload,'integration-unpaid'); booking_uuid:=(a->>'id')::uuid;
 perform public.admin_cancel_booking(booking_uuid,'Never paid');
 assert not exists(select 1 from public.booking_refund_requests where booking_id=booking_uuid),'unpaid booking queued refund';
 a:=public.reserve_booking_checkout(payload,'integration-unpaid');
 assert (a->>'id')::uuid<>booking_uuid,'cannot book again after cancellation';
 b:=public.reserve_booking_checkout(payload,'integration-unpaid');
 assert a->>'id'=b->>'id','cancelled intent retry duplicated';
 -- Late capture after another booking wins the expired date is recorded and queued for refund.
 payload:=payload||jsonb_build_object('event_date','2027-06-06','start_date','2027-06-06','end_date','2027-06-06');
 a:=public.reserve_booking_checkout(payload,'integration-late'); booking_uuid:=(a->>'id')::uuid;
 update public.vendor_bookings set soft_lock_expires_at=now()-interval '1 hour',razorpay_order_id='order_late' where id=booking_uuid;
 perform public.create_offline_booking('11111111-1111-4111-8111-111111111111','Date winner','9876543210','2027-06-06','Wedding','Service',10000,0,null);
 a:=public.finalize_verified_booking_payment(booking_uuid,'pay_late','order_late','upi');
 assert a->>'refund_pending'='true','late capture lost instead of queued';
 assert (select razorpay_payment_id='pay_late' and refund_status='pending' from public.vendor_bookings where id=booking_uuid),'late capture missing from database';
end $$;
rollback;
\echo 'PASS: offline persistence/retry/ownership, overlap, financial validation, permissions, online retry, customer link, capture idempotency, calendar, unpaid cancellation, full refund and late capture recovery.'
