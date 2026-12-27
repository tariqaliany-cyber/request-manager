-- Migration v8: visit number on each Financial Tracker job, e.g. 163-1, 163-2.
-- Set once per job and stored, so it never shifts when other rows change. Editable by the owner.
begin;
alter table public.fin_jobs add column if not exists visit_no text;

-- Existing rows, per branch, in the workbook's order
update public.fin_jobs j set visit_no = j.branch_number || '-' || x.n
from (select id, row_number() over (partition by branch_number order by seq nulls last, created_at, id) as n from public.fin_jobs) x
where x.id = j.id and j.visit_no is null;

-- New jobs (and jobs moved to another branch) take that branch's next number
create or replace function public.fin_set_visit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.branch_number = old.branch_number or new.visit_no is distinct from old.visit_no) then return new; end if;
  if tg_op = 'INSERT' and new.visit_no is not null then return new; end if;
  select new.branch_number || '-' || (coalesce(max(substring(visit_no from '(\d+)$')::int), 0) + 1) into new.visit_no
  from public.fin_jobs
  where id <> new.id and left(visit_no, length(new.branch_number) + 1) = new.branch_number || '-'
    and substring(visit_no from length(new.branch_number) + 2) ~ '^\d{1,6}$';
  return new;
end $$;
revoke all on function public.fin_set_visit() from public, anon, authenticated;
drop trigger if exists fin_jobs_visit on public.fin_jobs;
create trigger fin_jobs_visit before insert or update of branch_number on public.fin_jobs for each row execute function public.fin_set_visit();
commit;
