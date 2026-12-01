alter table public.finance_tax_records
  add column if not exists tax_name text,
  add column if not exists rate_percentage numeric(7, 4),
  add column if not exists taxable_base numeric(14, 2);

alter table public.finance_tax_records
  drop constraint if exists finance_tax_custom_name_length,
  drop constraint if exists finance_tax_rate_range,
  drop constraint if exists finance_tax_base_nonnegative;

alter table public.finance_tax_records
  add constraint finance_tax_custom_name_length
    check (tax_name is null or char_length(btrim(tax_name)) between 1 and 120),
  add constraint finance_tax_rate_range
    check (rate_percentage is null or (rate_percentage > 0 and rate_percentage <= 100)),
  add constraint finance_tax_base_nonnegative
    check (taxable_base is null or taxable_base >= 0);

comment on column public.finance_tax_records.tax_name is
  'Admin-defined display name for a custom percentage tax.';
comment on column public.finance_tax_records.rate_percentage is
  'Percentage applied to the selected period net revenue before tax.';
comment on column public.finance_tax_records.taxable_base is
  'Pre-tax revenue snapshot used when the custom tax was saved.';
