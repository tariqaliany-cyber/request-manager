-- Migration v6 — Financial Tracker (owner only, confidential)
--
-- SECURITY MODEL: the same as the Price List (v3). The rest of the app uses
-- "allow all" RLS; these tables answer ONLY to Tariq's Supabase Auth session.
-- Essa, Majed, Abdullah, Ahmad, or anyone holding the public anon key get an
-- error or nothing at all, whatever they call.
--
-- Additive only: creates new tables/functions, changes nothing that exists.
-- Rollback: drop table fin_payments, fin_jobs, fin_invoices;
--           drop function fin_import(jsonb), is_finance_owner(), fin_touch();

begin;

create or replace function public.is_finance_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email = 'tariq@request-manager.example'
  );
$$;
revoke all on function public.is_finance_owner() from public, anon;
grant execute on function public.is_finance_owner() to authenticated;

-- One row per invoice: its total lives here once, however many jobs it covers.
create table public.fin_invoices (
  id          uuid primary key default gen_random_uuid(),
  invoice_no  text not null unique check (invoice_no = btrim(invoice_no) and invoice_no <> ''),
  amount      numeric(14,2) check (amount >= 0),            -- incl. VAT; NULL = not known
  vat_rate    numeric(5,4) not null default 0.15 check (vat_rate >= 0 and vat_rate < 1),
  pr_number   text,
  po_number   text,
  due_date    date,
  red_flag    boolean not null default false,               -- manual red highlight
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- One row per job (a line of the workbook's Project sheet).
create table public.fin_jobs (
  id              uuid primary key default gen_random_uuid(),
  seq             integer,                                  -- the workbook's "#"
  invoice_id      uuid references public.fin_invoices(id) on delete set null,
  request_id      text references public.requests(id) on delete set null,
  branch_number   text not null,
  request_date    date,
  completion_date date,
  job_status      text check (job_status in ('complete')),  -- NULL = not complete / not known
  vendor          text,
  report_number   text,
  vendor_cost     numeric(14,2) check (vendor_cost >= 0),   -- NULL = not known
  vendor_cost_vat text not null default 'included' check (vendor_cost_vat in ('included','none')),
  amount          numeric(14,2) check (amount >= 0),        -- this job's own figure in the workbook, kept for history
  notes           text,
  import_key      text unique,                              -- stops a second import from duplicating
  source          jsonb,                                    -- the original row, exactly as imported
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index fin_jobs_invoice_idx on public.fin_jobs(invoice_id);
create index fin_jobs_request_idx on public.fin_jobs(request_id);

create table public.fin_payments (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.fin_invoices(id) on delete restrict,
  amount      numeric(14,2) not null check (amount > 0),
  paid_on     date,                                         -- NULL = date not recorded
  reference   text,
  notes       text,
  import_key  text unique,
  created_at  timestamptz not null default now()
);
create index fin_payments_invoice_idx on public.fin_payments(invoice_id);

create or replace function public.fin_touch() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;
revoke all on function public.fin_touch() from public, anon, authenticated;
create trigger fin_invoices_touch before update on public.fin_invoices for each row execute function public.fin_touch();
create trigger fin_jobs_touch     before update on public.fin_jobs     for each row execute function public.fin_touch();

do $$
declare t text;
begin
  foreach t in array array['fin_invoices','fin_jobs','fin_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "Owner only" on public.%I for all to authenticated
                    using ((select public.is_finance_owner())) with check ((select public.is_finance_owner()))', t);
  end loop;
end $$;

-- All-or-nothing import: one bad row and nothing at all is saved.
-- SECURITY INVOKER, so the policies above still apply to the caller.
create or replace function public.fin_import(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare ni int; nj int; np int;
begin
  if not public.is_finance_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.fin_invoices (id, invoice_no, amount, due_date, red_flag, notes)
    select id, invoice_no, amount, due_date, coalesce(red_flag,false), notes
    from jsonb_populate_recordset(null::public.fin_invoices, p->'invoices');
  get diagnostics ni = row_count;
  insert into public.fin_jobs (id, seq, invoice_id, request_id, branch_number, request_date, completion_date, job_status,
      vendor, report_number, vendor_cost, vendor_cost_vat, amount, notes, import_key, source)
    select id, seq, invoice_id, request_id, branch_number, request_date, completion_date, job_status,
      vendor, report_number, vendor_cost, coalesce(vendor_cost_vat,'included'), amount, notes, import_key, source
    from jsonb_populate_recordset(null::public.fin_jobs, p->'jobs');
  get diagnostics nj = row_count;
  insert into public.fin_payments (id, invoice_id, amount, paid_on, notes, import_key)
    select id, invoice_id, amount, paid_on, notes, import_key
    from jsonb_populate_recordset(null::public.fin_payments, p->'payments');
  get diagnostics np = row_count;
  return jsonb_build_object('invoices', ni, 'jobs', nj, 'payments', np);
end $$;
revoke all on function public.fin_import(jsonb) from public, anon;
grant execute on function public.fin_import(jsonb) to authenticated;

commit;
