-- Migration v12: an unpaid vendor amount follows its row in the invoice list.
-- Only entries linked to a job and not transferred yet; an amount changed by hand is left alone.
begin;
create or replace function public.fin_sync_vendor() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.fin_vendor_items v set
    vendor = coalesce(nullif(btrim(new.vendor), ''), v.vendor),
    branch_number = new.branch_number,
    amount = case when v.amount = old.vendor_cost and new.vendor_cost > 0 then new.vendor_cost else v.amount end
  where v.job_id = new.id and not v.transferred;
  return new;
end $$;
revoke all on function public.fin_sync_vendor() from public, anon, authenticated;
drop trigger if exists fin_jobs_vendor on public.fin_jobs;
create trigger fin_jobs_vendor after update of vendor, vendor_cost, branch_number on public.fin_jobs
  for each row when (old.vendor is distinct from new.vendor or old.vendor_cost is distinct from new.vendor_cost or old.branch_number is distinct from new.branch_number)
  execute function public.fin_sync_vendor();
commit;
