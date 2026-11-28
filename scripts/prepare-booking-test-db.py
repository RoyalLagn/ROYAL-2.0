# Generate an isolated test schema from the captured column definitions and existing domain functions.
# Auth/visibility/referral side-effect helpers are stubs; this is not a hosted Supabase E2E test.
# Usage from repo root: python3 scripts/prepare-booking-test-db.py
from pathlib import Path
schema=Path('scripts/fixtures/booking-schema.sql').read_text()
s='''do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end $$;
create schema auth; create schema private;
create type public.vendor_availability_status as enum ('available','blocked','limited');
create table public.vendors(id uuid primary key default gen_random_uuid(),profile_id uuid,business_name text);
create table public.profiles(id uuid,referral_code text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role',true),'') $$;
create function private.is_admin_or_service() returns boolean language sql stable as $$ select coalesce(auth.role()='service_role',false) $$;
create function private.is_admin() returns boolean language sql stable as $$ select coalesce(auth.role()='service_role',false) $$;
create function private.owns_vendor(uuid) returns boolean language sql stable as $$ select exists(select 1 from public.vendors where id=$1 and profile_id=auth.uid()) $$;
create function private.workspace_vendor_owned(uuid) returns boolean language sql stable as $$ select private.owns_vendor($1) $$;
create function private.vendor_is_public(uuid) returns boolean language sql stable as $$ select exists(select 1 from public.vendors where id=$1) $$;
create function private.effective_vendor_availability_status(uuid,date) returns public.vendor_availability_status language sql stable as $$ select coalesce((select status from public.vendor_availability where vendor_id=$1 and date=$2),'available') $$;
'''
# dependent function created after the tables
fn=s[s.index('create function private.effective'):];s=s[:s.index('create function private.effective')]
s+=schema+'\n'+fn+'''
alter table public.vendor_bookings add primary key(id);
alter table public.vendor_bookings add unique(ticket_id);
alter table public.booking_refund_requests add primary key(id);
alter table public.booking_refund_requests add unique(booking_id);
grant usage on schema public,auth,private to anon,authenticated,service_role;
grant all on all tables in schema public to anon,authenticated,service_role;
create function public.reconcile_referral_profile_balances(uuid) returns void language sql as $$ select $$;
create function public.record_booking_referral_commission(uuid) returns void language sql as $$ select $$;
create function public.calculate_referral_commission(numeric) returns jsonb language sql as $$ select jsonb_build_object('total_commission',500,'referrer_reward',250,'royallagn_commission',250) $$;
'''
source=Path('supabase/migrations/20261014100000_commission_connection_booking_system.sql').read_text()
for name in ['finalize_connection_booking_fee','create_zero_fee_booking','admin_cancel_booking','vendor_reject_booking','customer_cancel_booking','vendor_accept_booking','process_booking_refund']:
 a=source.index('create or replace function public.'+name+'(');b=source.index('$$;',source.index('as $$',a))+3;s+=source[a:b]+'\n'
source=Path('supabase/migrations/20261007171500_sync_referral_profile_balances.sql').read_text();a=source.index('create or replace function public.process_admin_refund(');b=source.index('$$;',source.index('as $$',a))+3;s+=source[a:b]+'\n'
# Old function signature ensures CREATE OR REPLACE default compatibility is tested.
s+='create function public.finalize_verified_booking_payment(p_booking_id uuid,p_payment_id text,p_order_id text default null,p_method text default null) returns jsonb language sql as $$ select \'{}\'::jsonb $$;\n'
source=Path('supabase/migrations/20261007160000_final_referral_commission_system.sql').read_text()
a=source.index('create or replace function public.calculate_referral_commission(');b=source.index('$$;',source.index('as $$',a))+3;s+=source[a:b]+'\n'
s+=Path('supabase/migrations/20261128032438_booking_payment_reliability.sql').read_text()
s+=Path('supabase/migrations/20261128032705_booking_retry_after_cancellation.sql').read_text()
Path('/tmp/royallagn-booking-bootstrap.sql').write_text(s)
