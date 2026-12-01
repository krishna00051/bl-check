-- Move role helpers out of the exposed API schema; split write policies; FK indexes.
create schema if not exists private;
grant usage on schema private to authenticated;
alter function public.current_app_role() set schema private;
alter function public.can_edit() set schema private;
alter function public.is_admin() set schema private;
create or replace function private.can_edit()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(private.current_app_role() in ('admin', 'logistics'), false) $$;
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(private.current_app_role() = 'admin', false) $$;
revoke all on function private.current_app_role(), private.can_edit(), private.is_admin() from public, anon;
grant execute on function private.current_app_role(), private.can_edit(), private.is_admin() to authenticated;

drop policy chas_write on public.chas;
create policy chas_ins on public.chas for insert to authenticated with check ((select private.is_admin()));
create policy chas_upd on public.chas for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy chas_del on public.chas for delete to authenticated using ((select private.is_admin()));
drop policy addr_write on public.address_master;
create policy addr_ins on public.address_master for insert to authenticated with check ((select private.is_admin()));
create policy addr_upd on public.address_master for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy addr_del on public.address_master for delete to authenticated using ((select private.is_admin()));
drop policy fmap_write on public.field_map;
create policy fmap_upd on public.field_map for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy cont_write on public.containers;
create policy cont_ins on public.containers for insert to authenticated with check ((select private.can_edit()));
create policy cont_upd on public.containers for update to authenticated using ((select private.can_edit())) with check ((select private.can_edit()));
create policy cont_del on public.containers for delete to authenticated using ((select private.can_edit()));

create index if not exists cha_queries_shipment_idx on public.cha_queries (shipment_id);
create index if not exists cha_queries_run_idx on public.cha_queries (check_run_id);
create index if not exists check_runs_shipment_idx on public.check_runs (shipment_id);
create index if not exists field_checks_container_idx on public.field_checks (container_id);
create index if not exists field_checks_srcdoc_idx on public.field_checks (source_document_id);
create index if not exists shipments_cha_idx on public.shipments (cha_id);
create index if not exists shipments_status_idx on public.shipments (status, created_at desc);
