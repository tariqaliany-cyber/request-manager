-- Migration v14: a request's financial details live only in the owner-only Financial Tracker.
--
-- The Financial tab inside a request now reads and writes the fin_* tables. The old
-- columns on requests could be read by every account (that table is open), so their
-- values move to an owner-only backup and are cleared there. repair_cost is not
-- touched: Majed enters it.
begin;
create table if not exists public.fin_request_legacy (
  request_id               text primary key,
  invoice_amount           numeric,
  payment_status           text,
  payment_date             timestamptz,
  internal_accounting_note text,
  saved_at                 timestamptz not null default now()
);
alter table public.fin_request_legacy enable row level security;
revoke all on public.fin_request_legacy from public, anon, authenticated;
grant select on public.fin_request_legacy to authenticated;
drop policy if exists "Owner reads" on public.fin_request_legacy;
create policy "Owner reads" on public.fin_request_legacy for select to authenticated
  using ((select public.is_finance_owner()));

insert into public.fin_request_legacy (request_id, invoice_amount, payment_status, payment_date, internal_accounting_note)
  select id, invoice_amount, payment_status, payment_date, internal_accounting_note from public.requests
  where invoice_amount is not null or coalesce(payment_status, 'unpaid') <> 'unpaid' or payment_date is not null or coalesce(internal_accounting_note, '') <> ''
  on conflict (request_id) do nothing;

update public.requests r set invoice_amount = null, payment_status = 'unpaid', payment_date = null, internal_accounting_note = ''
  from public.fin_request_legacy l where l.request_id = r.id;
commit;
