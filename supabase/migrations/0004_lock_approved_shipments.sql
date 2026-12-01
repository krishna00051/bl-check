-- Once approved, a shipment can only be changed by an admin (keeps the approval record intact).
create or replace function public.lock_approved_shipment()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'approved' and auth.uid() is not null and not private.is_admin() then
    raise exception 'Shipment is approved and locked';
  end if;
  return new;
end;
$$;
create trigger shipments_lock_approved
  before update on public.shipments
  for each row execute function public.lock_approved_shipment();
revoke execute on function public.lock_approved_shipment() from public, anon, authenticated;
