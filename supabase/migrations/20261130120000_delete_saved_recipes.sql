begin;

-- Retain the source key and import decisions so replaying an import cannot restore a deleted recipe.
alter table public.recipes add column deleted_at timestamptz;

alter policy recipes_owner_read on public.recipes
  using ((select auth.uid()) = owner_id and deleted_at is null);

create function public.delete_owned_recipe(p_owner_id uuid, p_recipe_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $delete$
  with deleted as (
    update public.recipes
    set deleted_at = pg_catalog.clock_timestamp()
    where id = p_recipe_id and owner_id = p_owner_id and deleted_at is null
    returning id
  )
  select exists (select 1 from deleted);
$delete$;

revoke all on function public.delete_owned_recipe(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_owned_recipe(uuid, uuid) to service_role;

-- The row lock also checks deletion state when an edit races a deletion.
create or replace function public.update_owned_recipe(
  p_owner_id uuid,
  p_recipe_id uuid,
  p_expected_updated_at timestamptz,
  p_title text,
  p_ingredient_groups jsonb,
  p_instructions jsonb,
  p_current_missing_reason_codes text[]
)
returns table (recipe_id uuid, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $update$
declare
  v_recipe public.recipes%rowtype;
begin
  select r.* into v_recipe
  from public.recipes as r
  where r.id = p_recipe_id and r.owner_id = p_owner_id and r.deleted_at is null
  for update;

  if not found then
    raise exception 'recipe not found';
  end if;
  if v_recipe.updated_at is distinct from p_expected_updated_at then
    raise exception 'recipe conflict';
  end if;

  return query
    update public.recipes as r
    set title = p_title,
        ingredient_groups = p_ingredient_groups,
        instructions = p_instructions,
        current_missing_reason_codes = p_current_missing_reason_codes
    where r.id = v_recipe.id
    returning r.id, r.updated_at;
end;
$update$;

commit;

