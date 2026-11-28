begin;
create table public.vendor_expenses (
 id uuid primary key default gen_random_uuid(),
 vendor_id uuid not null references public.vendors(id) on delete cascade,
 category text not null check(length(trim(category)) between 1 and 80),
 description text not null default '' check(length(description)<=500),
 amount numeric(12,2) not null check(amount>0 and amount<10000000000),
 incurred_on date not null,
 created_by uuid not null default auth.uid() references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index vendor_expenses_vendor_date_idx on public.vendor_expenses(vendor_id,incurred_on,id);
alter table public.vendor_expenses enable row level security;
create policy vendor_expenses_select on public.vendor_expenses for select to authenticated using(private.owns_vendor(vendor_id));
create policy vendor_expenses_insert on public.vendor_expenses for insert to authenticated with check(private.owns_vendor(vendor_id) and created_by=auth.uid());
create policy vendor_expenses_update on public.vendor_expenses for update to authenticated using(private.owns_vendor(vendor_id)) with check(private.owns_vendor(vendor_id));
create policy vendor_expenses_delete on public.vendor_expenses for delete to authenticated using(private.owns_vendor(vendor_id));
create function private.guard_vendor_expense_audit() returns trigger language plpgsql set search_path='' as $$
begin
 if new.vendor_id is distinct from old.vendor_id or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then raise exception 'Expense ownership and audit fields are immutable' using errcode='42501'; end if;
 new.updated_at:=now(); return new;
end $$;
revoke all on function private.guard_vendor_expense_audit() from public,anon,authenticated;
create trigger vendor_expense_audit before update on public.vendor_expenses for each row execute function private.guard_vendor_expense_audit();
grant select,insert,update,delete on public.vendor_expenses to authenticated,service_role;

create table public.video_guides (
 audience text primary key check(audience in ('public','vendor')),
 title text not null check(length(trim(title)) between 1 and 120),
 video_url text check(video_url is null or (video_url like 'https://%' and length(video_url)<=2048)),
 updated_at timestamptz not null default now()
);
alter table public.video_guides enable row level security;
create policy video_guides_public_read on public.video_guides for select to anon,authenticated using(audience='public');
create policy video_guides_vendor_read on public.video_guides for select to authenticated using(private.is_admin() or (audience='vendor' and exists(select 1 from public.vendors where profile_id=auth.uid())));
create policy video_guides_admin_update on public.video_guides for update to authenticated using(private.is_admin()) with check(private.is_admin());
grant select on public.video_guides to anon,authenticated,service_role;
grant update on public.video_guides to authenticated,service_role;
insert into public.video_guides(audience,title) values('public','How to use RoyalLagn'),('vendor','Vendor dashboard video guide');
alter publication supabase_realtime add table public.vendor_expenses,public.video_guides;
commit;
