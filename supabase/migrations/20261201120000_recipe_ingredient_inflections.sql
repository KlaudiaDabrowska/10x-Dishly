begin;

create or replace function public.recipe_search_tokens(p_value text)
returns jsonb
language sql
immutable
strict
set search_path = ''
as $tokens$
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.to_jsonb(
        case
          when token.value ~ '^pomidor(a|owi|em|ze|y|ów|om|ami|ach|owy|owa|owe|owego|owej|owemu|owym|ową|owych|owymi)?$'
            then 'pomidor'
          when token.value ~ '^cebul(a|i|ę|ą|o|e|om|ami|ach)?$'
            then 'cebula'
          when token.value ~ '^czosn(ek|ku|kowi|kiem|ki|ków|kom|kami|kach)$'
            then 'czosnek'
          when token.value ~ '^(marchew|marchwi(ą|om|ami|ach)?|marchew(ka|ki|ce|kę|ką|ko|ek|kom|kami|kach))$'
            then 'marchewka'
          when token.value ~ '^ziemniak(a|owi|iem|u|i|ów|om|ami|ach)?$'
            then 'ziemniak'
          when token.value ~ '^(papryk(a|i|ę|ą|o|om|ami|ach)?|papryce)$'
            then 'papryka'
          when token.value ~ '^jaj(ko|ka|ku|kiem|ek|kom|kami|kach|o|a|u|em|om|ami|ach)?$'
            then 'jajko'
          else token.value
        end
      ) order by token.position
    ),
    '[]'::jsonb
  )
  from (
    select match[1] as value, position
    from pg_catalog.regexp_matches(
      pg_catalog.lower(pg_catalog.normalize(p_value)),
      '[0-9a-ząćęłńóśźż]+',
      'g'
    ) with ordinality as matches(match, position)
  ) as token;
$tokens$;

-- Recompute stored tokens and their GIN index for existing recipes.
alter table public.recipes
  alter column ingredient_search_groups
  set expression as (public.recipe_ingredient_search_groups(ingredient_groups));

-- The search RPC runs with caller privileges. The tokenizer only processes its input.
grant execute on function public.recipe_search_tokens(text) to authenticated;

create or replace function public.search_recipes(
  p_category text default null,
  p_ingredient text default null
)
returns table (
  id uuid,
  title text,
  current_missing_reason_codes text[],
  created_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $search$
begin
  if p_category is not null and p_category not in ('breakfast', 'lunch', 'dinner', 'dessert') then
    raise exception 'invalid recipe filter' using errcode = '22023';
  end if;
  if p_ingredient is not null
     and pg_catalog.char_length(pg_catalog.normalize(pg_catalog.btrim(p_ingredient))) > 500 then
    raise exception 'invalid recipe filter' using errcode = '22023';
  end if;

  return query
  with query_tokens as (
    select public.recipe_search_tokens(p_ingredient) as value
  )
  select
    recipe.id,
    recipe.title,
    recipe.current_missing_reason_codes,
    recipe.created_at
  from public.recipes as recipe
  cross join query_tokens
  where recipe.owner_id = (select auth.uid())
    and (p_category is null or recipe.category = p_category)
    and (
      p_ingredient is null
      or pg_catalog.btrim(p_ingredient) = ''
      or (
        query_tokens.value <> '[]'::jsonb
        and recipe.ingredient_search_groups @> pg_catalog.jsonb_build_array(query_tokens.value)
      )
    )
  order by recipe.created_at desc, recipe.id asc;
end;
$search$;

commit;
