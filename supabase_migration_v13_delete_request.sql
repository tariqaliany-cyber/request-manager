-- Migration v13: working, admin-only "Delete Request".
--
-- Why it failed: activity_log.request_id references requests(id) with no ON DELETE
-- rule, and every request has at least a "request_created" log entry, so Postgres
-- refused the delete (HTTP 409) and the app ignored the error.
--
-- delete_request(id) does the whole job in one transaction:
--   * only the owner's signed-in account may call it (same check as the Financial Tracker);
--   * refuses if anything worth keeping is attached, and says what;
--   * keeps a copy of the request and its activity log in deleted_requests;
--   * then removes both.
-- Direct deletes on requests are closed, since they skip those checks (they would
-- unlink invoice rows and erase technician trips without a word).
begin;

create table if not exists public.deleted_requests (
  id          bigint generated always as identity primary key,
  request_id  text not null,
  request     jsonb not null,
  activity    jsonb not null default '[]'::jsonb,
  deleted_by  uuid,
  deleted_at  timestamptz not null default now()
);
alter table public.deleted_requests enable row level security;
revoke all on public.deleted_requests from public, anon, authenticated;
grant select on public.deleted_requests to authenticated;
drop policy if exists "Owner reads" on public.deleted_requests;
create policy "Owner reads" on public.deleted_requests for select to authenticated
  using ((select public.is_finance_owner()));

create or replace function public.delete_request(p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  log jsonb;
  blocked text[] := '{}';
begin
  if not public.is_finance_owner() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The lock also stops anyone attaching a new record while we check.
  select * into r from public.requests where id = p_id for update;
  if not found then
    return jsonb_build_object('deleted', false, 'reason', 'not_found');
  end if;

  if exists (select 1 from public.fin_jobs where request_id = p_id) then blocked := blocked || 'finance'::text; end if;
  if r.invoice_amount is not null or r.repair_cost is not null or r.payment_date is not null
     or coalesce(r.payment_status, 'unpaid') <> 'unpaid' or btrim(coalesce(r.internal_accounting_note, '')) <> ''
  then blocked := blocked || 'amounts'::text; end if;
  if exists (select 1 from public.delivery_notes where request_id = p_id) then blocked := blocked || 'delivery_notes'::text; end if;
  if r.status = 'completed' or btrim(coalesce(r.work_done, '')) <> '' or btrim(coalesce(r.final_summary, '')) <> ''
     or coalesce(r.outlook_draft_id, '') <> ''
  then blocked := blocked || 'report'::text; end if;
  if coalesce(r.problem_photos, '[]') not in ('[]', 'null') or coalesce(r.progress_photos, '[]') not in ('[]', 'null')
     or coalesce(r.completion_photos, '[]') not in ('[]', 'null')
  then blocked := blocked || 'photos'::text; end if;
  if coalesce(r.majed_comments, '[]') not in ('[]', 'null') then blocked := blocked || 'comments'::text; end if;
  if exists (select 1 from public.technician_trips where request_id = p_id) then blocked := blocked || 'trips'::text; end if;

  if cardinality(blocked) > 0 then
    return jsonb_build_object('deleted', false, 'reason', 'linked', 'linked', to_jsonb(blocked));
  end if;

  with gone as (delete from public.activity_log where request_id = p_id returning *)
  select coalesce(jsonb_agg(to_jsonb(gone) order by gone.created_at), '[]') into log from gone;
  insert into public.deleted_requests (request_id, request, activity, deleted_by)
    values (p_id, to_jsonb(r), log, auth.uid());
  delete from public.requests where id = p_id;
  if not found then raise exception 'request % was not deleted', p_id; end if;

  return jsonb_build_object('deleted', true, 'id', p_id);
end $$;
revoke all on function public.delete_request(text) from public, anon, authenticated;
grant execute on function public.delete_request(text) to authenticated;

revoke delete, truncate on public.requests from anon, authenticated;

commit;
