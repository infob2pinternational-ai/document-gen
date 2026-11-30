-- Make the company access check run once per query instead of once per row.
--
-- Every office table's row-level security called public.can_access_company(company_id) for each row.
-- That function looks up the caller's role twice (joining auth.users) and their company membership,
-- so loading ~1,500 lead activities spent ~0.8 s inside the database and the CRM's first screen
-- waited on several such reads. The rewritten rules ask the same question with two values that are
-- computed once per query (the caller's role, and the companies they belong to):
--
--   can_access_company(x)
--     = role IS NOT NULL AND (role IN ('owner','admin') OR caller is a member of company x)
--     = role IN ('owner','admin') OR x IN (companies the caller belongs to, only if role IS NOT NULL)
--
-- Who can see or change what is unchanged; only the order of evaluation differs.
-- can_access_company() itself is kept (other functions and RPCs still call it).

create or replace function public.member_company_ids()
returns setof uuid
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select m.company_id
  from public.app_company_members m
  where m.user_id = auth.uid()
    and public.current_app_role() is not null
$$;

revoke all on function public.member_company_ids() from public, anon;
grant execute on function public.member_company_ids() to authenticated;

do $$
declare
  p record;
  pattern constant text := 'can_access_company\(([a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?)\)';
  replacement constant text :=
    '((( SELECT public.current_app_role() AS current_app_role) = ANY (ARRAY[''owner''::text, ''admin''::text])) OR (\1 IN ( SELECT public.member_company_ids() AS member_company_ids)))';
  new_using text;
  new_check text;
begin
  for p in
    select tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (qual like '%can_access_company(%' or with_check like '%can_access_company(%')
  loop
    new_using := case when p.qual is null then null else regexp_replace(p.qual, pattern, replacement, 'g') end;
    new_check := case when p.with_check is null then null else regexp_replace(p.with_check, pattern, replacement, 'g') end;
    if new_using is not null and new_check is not null then
      execute format('alter policy %I on public.%I using (%s) with check (%s)', p.policyname, p.tablename, new_using, new_check);
    elsif new_using is not null then
      execute format('alter policy %I on public.%I using (%s)', p.policyname, p.tablename, new_using);
    else
      execute format('alter policy %I on public.%I with check (%s)', p.policyname, p.tablename, new_check);
    end if;
  end loop;

  if exists (select 1 from pg_policies where schemaname = 'public'
             and (qual like '%can_access_company(%' or with_check like '%can_access_company(%')) then
    raise exception 'Some policies still call can_access_company() per row; nothing was changed.';
  end if;
end $$;
