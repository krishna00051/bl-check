-- BL Check: core schema
-- Shipment (custom invoice) -> containers, documents, check runs -> field checks -> CHA queries.
-- Documents' files live in Cloudflare R2; rows here persist after the file is purged.

create extension if not exists pgcrypto;

-- ---------- enums ----------
create type public.app_role as enum ('admin', 'logistics', 'viewer');
create type public.doc_type as enum (
  'draft_bl', 'addresses_for_bl', 'booking_mail', 'custom_invoice', 'packing_list',
  'dock_challan', 'cart_in', 'leo_copy', 'shipping_instruction', 'other'
);
create type public.shipment_status as enum ('awaiting_docs', 'ready_for_review', 'queried', 'approved');
create type public.match_rule as enum ('tbd', 'exact', 'normalised', 'number_tolerance', 'date');
create type public.src_status as enum ('match', 'mismatch', 'no_source');
create type public.si_status as enum ('match', 'differs', 'na', 'no_source');

-- ---------- users ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  role public.app_role not null default 'viewer',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.current_app_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active
$$;

create or replace function public.can_edit()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.current_app_role() in ('admin', 'logistics'), false)
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.current_app_role() = 'admin', false)
$$;

-- New auth user -> profile. Only company addresses allowed.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if lower(new.email) not like '%@crescentfoundry.in' then
    raise exception 'Only @crescentfoundry.in accounts are allowed';
  end if;
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce((new.raw_app_meta_data ->> 'role')::public.app_role, 'viewer')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- masters ----------
create table public.chas (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  email text not null,
  cc_emails text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.address_master (
  id uuid primary key default gen_random_uuid(),
  consignee_code text not null unique,
  consignee_name text not null,
  consignee_details text not null default '',
  notify_details text not null default '',
  notify2_details text not null default '',
  delivery_address text not null default '',
  active boolean not null default true,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

create table public.field_map (
  field_key text primary key,
  sl_no int not null unique,
  field_label text not null,
  source_doc public.doc_type not null,
  level text not null check (level in ('shipment', 'container')),
  check_vs_si boolean not null default true,
  match_rule public.match_rule not null default 'tbd',
  tolerance numeric,
  active boolean not null default true,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

-- ---------- shipments ----------
create table public.shipments (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null unique,               -- link key
  consignee_code text,
  consignee_name text,
  cha_id uuid references public.chas (id),
  mail_format text not null default 'single' check (mail_format in ('single', 'per_container')),
  expected_containers int check (expected_containers > 0),
  status public.shipment_status not null default 'awaiting_docs',
  invoice_data jsonb,                            -- from SAP later, or extracted from upload
  packing_list_data jsonb,
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  approval_remark text,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.containers (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  container_no text not null,
  seq int not null default 1,
  unique (shipment_id, container_no)
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  doc_type public.doc_type not null,
  container_no text,                             -- container-wise Draft BL mails
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  sha256 text not null,                          -- proves which file was checked, after purge
  r2_key text not null unique,
  extraction_status text not null default 'pending' check (extraction_status in ('pending', 'running', 'done', 'failed')),
  extraction jsonb,                              -- fields read from the file; kept after purge
  extraction_error text,
  uploaded_by uuid references public.profiles (id) default auth.uid(),
  uploaded_at timestamptz not null default now(),
  purge_after timestamptz,                       -- approval date + 15 days
  purged_at timestamptz
);
create index documents_shipment_idx on public.documents (shipment_id);
create index documents_purge_idx on public.documents (purge_after) where purged_at is null;

-- ---------- checks ----------
create table public.check_runs (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  run_no int not null,
  run_by uuid references public.profiles (id) default auth.uid(),
  run_at timestamptz not null default now(),
  total_fields int not null default 0,
  matched int not null default 0,
  mismatched int not null default 0,
  si_differs int not null default 0,
  no_source int not null default 0,
  unique (shipment_id, run_no)
);

create table public.field_checks (
  id bigint generated always as identity primary key,
  check_run_id uuid not null references public.check_runs (id) on delete cascade,
  container_id uuid references public.containers (id) on delete cascade,  -- null = shipment level
  field_key text not null references public.field_map (field_key),
  bl_value text,
  source_value text,
  source_document_id uuid references public.documents (id) on delete set null,
  src_status public.src_status not null,
  si_value text,
  si_status public.si_status not null default 'na',
  accepted boolean not null default false,       -- accepted with remark
  accept_remark text,
  accepted_by uuid references public.profiles (id),
  accepted_at timestamptz
);
create index field_checks_run_idx on public.field_checks (check_run_id);

create table public.cha_queries (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  check_run_id uuid not null references public.check_runs (id) on delete cascade,
  to_email text not null,
  cc_emails text[] not null default '{}',
  subject text not null,
  body text not null,
  items jsonb not null default '[]',
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  marked_sent_at timestamptz
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  shipment_id uuid references public.shipments (id) on delete set null,
  actor uuid references public.profiles (id) default auth.uid(),
  action text not null,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_log_shipment_idx on public.audit_log (shipment_id, at desc);

-- ---------- retention + locking ----------
-- On approval: every document of the shipment is due for purge 15 days later.
create or replace function public.on_shipment_approved()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.approved_at is not null and (old.approved_at is null or old.approved_at <> new.approved_at) then
    update public.documents
       set purge_after = new.approved_at + interval '15 days'
     where shipment_id = new.id and purged_at is null;
  end if;
  return new;
end;
$$;
create trigger shipments_approved
  before update on public.shipments
  for each row execute function public.on_shipment_approved();

-- Documents added after approval inherit the same purge date.
create or replace function public.on_document_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare appr timestamptz;
begin
  select approved_at into appr from public.shipments where id = new.shipment_id;
  if appr is not null then new.purge_after := appr + interval '15 days'; end if;
  return new;
end;
$$;
create trigger documents_inherit_purge
  before insert on public.documents
  for each row execute function public.on_document_insert();

-- Approved shipments are locked: field results cannot change.
create or replace function public.block_if_approved()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare st public.shipment_status;
begin
  select s.status into st
    from public.check_runs r join public.shipments s on s.id = r.shipment_id
   where r.id = coalesce(new.check_run_id, old.check_run_id);
  if st = 'approved' then
    raise exception 'Shipment is approved and locked';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger field_checks_lock
  before insert or update or delete on public.field_checks
  for each row execute function public.block_if_approved();

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.chas enable row level security;
alter table public.address_master enable row level security;
alter table public.field_map enable row level security;
alter table public.shipments enable row level security;
alter table public.containers enable row level security;
alter table public.documents enable row level security;
alter table public.check_runs enable row level security;
alter table public.field_checks enable row level security;
alter table public.cha_queries enable row level security;
alter table public.audit_log enable row level security;

-- profiles
create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.current_app_role()) is not null);
create policy profiles_admin_write on public.profiles for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- masters: everyone active reads, admin writes
create policy chas_read on public.chas for select to authenticated using ((select public.current_app_role()) is not null);
create policy chas_write on public.chas for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy addr_read on public.address_master for select to authenticated using ((select public.current_app_role()) is not null);
create policy addr_write on public.address_master for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy fmap_read on public.field_map for select to authenticated using ((select public.current_app_role()) is not null);
create policy fmap_write on public.field_map for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- operational: everyone active reads; logistics + admin write; only admin deletes shipments
create policy ship_read on public.shipments for select to authenticated using ((select public.current_app_role()) is not null);
create policy ship_insert on public.shipments for insert to authenticated with check ((select public.can_edit()));
create policy ship_update on public.shipments for update to authenticated using ((select public.can_edit())) with check ((select public.can_edit()));
create policy ship_delete on public.shipments for delete to authenticated using ((select public.is_admin()));

create policy cont_read on public.containers for select to authenticated using ((select public.current_app_role()) is not null);
create policy cont_write on public.containers for all to authenticated using ((select public.can_edit())) with check ((select public.can_edit()));

-- documents are written by the API (service role) after upload to R2; users read
create policy docs_read on public.documents for select to authenticated using ((select public.current_app_role()) is not null);

create policy runs_read on public.check_runs for select to authenticated using ((select public.current_app_role()) is not null);
create policy fc_read on public.field_checks for select to authenticated using ((select public.current_app_role()) is not null);
create policy fc_accept on public.field_checks for update to authenticated using ((select public.can_edit())) with check ((select public.can_edit()));

create policy chaq_read on public.cha_queries for select to authenticated using ((select public.current_app_role()) is not null);
create policy chaq_write on public.cha_queries for insert to authenticated with check ((select public.can_edit()));
create policy chaq_update on public.cha_queries for update to authenticated using ((select public.can_edit())) with check ((select public.can_edit()));

create policy audit_read on public.audit_log for select to authenticated using ((select public.current_app_role()) is not null);
create policy audit_insert on public.audit_log for insert to authenticated
  with check ((select public.can_edit()) and actor = (select auth.uid()));

-- helper functions are for policies/triggers only
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.on_shipment_approved() from public, anon, authenticated;
revoke execute on function public.on_document_insert() from public, anon, authenticated;
revoke execute on function public.block_if_approved() from public, anon, authenticated;
