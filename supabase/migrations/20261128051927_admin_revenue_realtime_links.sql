-- Admin listeners require publication membership as well as SELECT policies.
-- Keep existing RLS and grants; no records, money or ownership are changed.
do $migration$
declare
  target_table text;
begin
  foreach target_table in array array[
    'admin_equity_splits', 'vendor_subscriptions', 'subscription_plans',
    'subscription_plan_billing_options', 'subscription_plan_features',
    'subscription_feature_definitions', 'subscription_offers', 'subscription_events',
    'featured_vendor_payments', 'account_deletion_requests'
  ] loop
    if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = target_table) then
      execute format('alter publication supabase_realtime add table public.%I', target_table);
    end if;
  end loop;
end;
$migration$;
