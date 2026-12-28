-- Migration v14: amounts are for the owner only.
--
-- The requests table can be read by every account, so it must hold no money. The
-- Financial tab inside a request now uses the owner-only fin_* tables, and the
-- technician's repair-cost box is gone. Old values are copied to an owner-only
-- table, cleared on requests, and a trigger keeps those columns empty from now on.
begin;
create table if not exists public.fin_request_legacy (
  request_id               text primary key,
  invoice_amount           numeric,
  payment_status           text,
  payment_date             timestamptz,
  internal_accounting_note text,
  repair_cost              numeric,
  saved_at                 timestamptz not null default now()
);
alter table public.fin_request_legacy enable row level security;
revoke all on public.fin_request_legacy from public, anon, authenticated;
grant select on public.fin_request_legacy to authenticated;
drop policy if exists "Owner reads" on public.fin_request_legacy;
create policy "Owner reads" on public.fin_request_legacy for select to authenticated
  using ((select public.is_finance_owner()));

insert into public.fin_request_legacy (request_id, invoice_amount, payment_status, payment_date, internal_accounting_note, repair_cost)
  select id, invoice_amount, payment_status, payment_date, internal_accounting_note, repair_cost from public.requests
  where invoice_amount is not null or coalesce(payment_status, 'unpaid') <> 'unpaid' or payment_date is not null
     or coalesce(internal_accounting_note, '') <> '' or repair_cost is not null
  on conflict (request_id) do nothing;

create or replace function public.requests_no_money() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.invoice_amount := null; new.payment_status := 'unpaid'; new.payment_date := null;
  new.internal_accounting_note := ''; new.repair_cost := null;
  return new;
end $$;
revoke all on function public.requests_no_money() from public, anon, authenticated;
drop trigger if exists requests_no_money on public.requests;
create trigger requests_no_money before insert or update on public.requests
  for each row execute function public.requests_no_money();

-- The trigger clears the copied values.
update public.requests r set invoice_amount = null from public.fin_request_legacy l where l.request_id = r.id;
commit;
