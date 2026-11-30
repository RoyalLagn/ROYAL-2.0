begin;

alter table public.video_guides
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists sort_order integer not null default 0;

update public.video_guides set id = gen_random_uuid() where id is null;
alter table public.video_guides alter column id set not null;
alter table public.video_guides drop constraint if exists video_guides_pkey;
alter table public.video_guides add constraint video_guides_pkey primary key (id);
create index if not exists video_guides_audience_order_idx on public.video_guides(audience, sort_order, updated_at);

drop policy if exists video_guides_admin_update on public.video_guides;
create policy video_guides_admin_insert on public.video_guides for insert to authenticated with check(private.is_admin());
create policy video_guides_admin_update on public.video_guides for update to authenticated using(private.is_admin()) with check(private.is_admin());
create policy video_guides_admin_delete on public.video_guides for delete to authenticated using(private.is_admin());

grant insert,update,delete on public.video_guides to authenticated,service_role;

commit;
