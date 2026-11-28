-- Nullable reporting fields: unknown provider costs must never be fabricated as zero.
begin;
alter table public.vendor_bookings
  add column if not exists gateway_fee_minor bigint check (gateway_fee_minor >= 0),
  add column if not exists gateway_tax_minor bigint check (gateway_tax_minor >= 0);
alter table public.featured_vendor_payments
  add column if not exists gateway_fee_minor bigint check (gateway_fee_minor >= 0),
  add column if not exists gateway_tax_minor bigint check (gateway_tax_minor >= 0);
comment on column public.vendor_bookings.gateway_fee_minor is 'Actual Razorpay fee in paise, including GST; NULL means not yet supplied by provider.';
comment on column public.featured_vendor_payments.gateway_fee_minor is 'Actual Razorpay fee in paise, including GST; NULL means not yet supplied by provider.';
commit;
