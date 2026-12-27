-- Migration v10: what each vendor is owed (Financial Tracker, owner only).
-- A separate list: it never changes a job's vendor cost, an invoice or a payment status.
begin;
create table public.fin_vendor_items (
  id             uuid primary key default gen_random_uuid(),
  vendor         text not null check (vendor = btrim(vendor) and vendor <> ''),
  branch_number  text not null check (btrim(branch_number) <> ''),
  amount         numeric(14,2) not null check (amount > 0),
  job_id         uuid unique references public.fin_jobs(id) on delete set null,  -- set when picked from the list; one entry per job
  notes          text,
  transferred    boolean not null default false,
  transferred_on date,
  created_at     timestamptz not null default now()
);
alter table public.fin_vendor_items enable row level security;
revoke all on public.fin_vendor_items from anon, public, authenticated;
grant select, insert, update, delete on public.fin_vendor_items to authenticated;
create policy "Owner only" on public.fin_vendor_items for all to authenticated
  using ((select public.is_finance_owner())) with check ((select public.is_finance_owner()));
commit;
