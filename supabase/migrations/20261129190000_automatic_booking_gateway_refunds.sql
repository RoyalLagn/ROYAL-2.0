-- One-click, idempotent Razorpay refunds for paid cancelled bookings.

alter table public.booking_refund_requests
  add column if not exists provider text not null default 'razorpay',
  add column if not exists provider_refund_id text,
  add column if not exists provider_receipt text,
  add column if not exists gateway_status text,
  add column if not exists failure_reason text,
  add column if not exists initiated_at timestamptz,
  add column if not exists last_attempt_at timestamptz,
  add column if not exists attempt_count integer not null default 0;

create unique index if not exists booking_refund_requests_provider_refund_unique_idx
  on public.booking_refund_requests(provider, provider_refund_id)
  where provider_refund_id is not null;

create or replace function public.claim_booking_refund_for_gateway(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.vendor_bookings;
  r public.booking_refund_requests;
  v_receipt text;
begin
  if not private.is_admin() then
    raise exception 'Unauthorized: Admin access required' using errcode = '42501';
  end if;

  select * into b from public.vendor_bookings where id = p_booking_id for update;
  select * into r from public.booking_refund_requests where booking_id = p_booking_id for update;

  if b.id is null or r.id is null then raise exception 'Paid refund request not found' using errcode = 'P0002'; end if;
  if b.booking_status not in ('ADMIN_CANCELLED','CUSTOMER_CANCELLED','VENDOR_REJECTED','admin_cancelled','customer_cancelled','vendor_rejected','cancelled_by_vendor','cancelled_by_customer','cancelled') then
    raise exception 'Only cancelled or rejected bookings can be refunded' using errcode = '22023';
  end if;
  if b.source <> 'online' or b.payment_status not in ('paid_advance','paid_booking_fee','paid')
     or b.razorpay_payment_id is null or b.razorpay_payment_id !~ '^pay_[A-Za-z0-9]+$'
     or r.razorpay_payment_id is distinct from b.razorpay_payment_id
     or r.amount <= 0 or round(r.amount * 100) <= 0 then
    raise exception 'A verified captured Razorpay payment is required' using errcode = '22023';
  end if;

  if r.status in ('refunded','REFUND_SUCCESSFUL') or b.refund_status in ('refunded','REFUND_SUCCESSFUL') then
    return jsonb_build_object('success',true,'already_refunded',true,'refund_status','refunded');
  end if;
  if r.status in ('processing','REFUND_PROCESSING') and r.last_attempt_at > now() - interval '10 minutes' then
    return jsonb_build_object('success',true,'already_processing',true,'refund_status','processing','provider_refund_id',r.provider_refund_id);
  end if;

  v_receipt := case
    when r.status in ('failed','REFUND_FAILED') or r.provider_receipt is null
      then 'booking-refund-' || replace(r.id::text, '-', '') || '-' || (r.attempt_count + 1)::text
    else r.provider_receipt
  end;

  update public.booking_refund_requests
  set status = 'processing', gateway_status = 'initiating', failure_reason = null,
      initiated_at = coalesce(initiated_at, now()), last_attempt_at = now(),
      attempt_count = attempt_count + 1, provider_receipt = v_receipt,
      processed_by = auth.uid(), updated_at = now()
  where id = r.id;
  update public.vendor_bookings
  set refund_status = 'processing', refund_notes = 'Automatic Razorpay refund initiated by admin', updated_at = now()
  where id = b.id;

  return jsonb_build_object(
    'success', true,
    'request_id', r.id,
    'booking_id', b.id,
    'booking_ref', b.booking_id,
    'ticket_id', b.ticket_id,
    'payment_id', b.razorpay_payment_id,
    'amount_minor', round(r.amount * 100)::bigint,
    'receipt', v_receipt
  );
end;
$$;

revoke all on function public.claim_booking_refund_for_gateway(uuid) from public, anon;
grant execute on function public.claim_booking_refund_for_gateway(uuid) to authenticated;

create or replace function public.record_booking_gateway_refund_result(
  p_booking_id uuid,
  p_payment_id text,
  p_refund_id text,
  p_amount_minor bigint,
  p_status text,
  p_failure_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.booking_refund_requests;
  result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Gateway service required' using errcode = '42501';
  end if;
  if p_status not in ('pending','processed','failed') or p_refund_id !~ '^rfnd_[A-Za-z0-9]+$' then
    raise exception 'Invalid gateway refund result' using errcode = '22023';
  end if;

  select * into r from public.booking_refund_requests where booking_id = p_booking_id for update;
  if r.id is null or r.razorpay_payment_id is distinct from p_payment_id
     or p_amount_minor <> round(r.amount * 100) then
    raise exception 'Gateway refund does not match queued refund' using errcode = '22023';
  end if;

  update public.booking_refund_requests
  set provider = 'razorpay', provider_refund_id = p_refund_id,
      transaction_reference = p_refund_id, gateway_status = p_status,
      failure_reason = case when p_status = 'failed' then left(coalesce(p_failure_reason, 'Razorpay refund failed'), 500) else null end,
      updated_at = now()
  where id = r.id;

  if p_status = 'processed' then
    return public.reconcile_booking_gateway_refund(p_booking_id, p_payment_id, p_refund_id, p_amount_minor, 'refunded');
  elsif p_status = 'failed' then
    result := public.process_booking_refund(p_booking_id, 'failed', p_refund_id, left(coalesce(p_failure_reason, 'Razorpay refund failed; retry from Refunds Queue'), 500));
    return result || jsonb_build_object('provider_refund_id', p_refund_id);
  end if;

  update public.booking_refund_requests set status = 'processing' where id = r.id;
  update public.vendor_bookings set refund_status = 'processing', updated_at = now() where id = p_booking_id;
  return jsonb_build_object('success',true,'refund_status','processing','provider_refund_id',p_refund_id);
end;
$$;

revoke all on function public.record_booking_gateway_refund_result(uuid,text,text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.record_booking_gateway_refund_result(uuid,text,text,bigint,text,text) to service_role;

