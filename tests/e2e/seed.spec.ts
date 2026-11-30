import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

function localDatabaseQuery(statement: string) {
  const databaseUrl = process.env.SUPABASE_DB_URL;
  if (!databaseUrl || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname)) {
    throw new Error("Set SUPABASE_DB_URL to the local Supabase Postgres connection.");
  }
  try {
    execFileSync("npx", ["--no-install", "supabase", "db", "query", "--db-url", databaseUrl, statement], {
      stdio: "ignore",
      timeout: 10_000,
    });
  } catch {
    throw new Error("The local Supabase fixture query failed. Check the database and migrations.");
  }
}

function sqlString(value: string) {
  return "'" + value.replaceAll("'", "''") + "'";
}

// Test plan risk #6: category and ingredient filters must combine with AND.
test("recipe filters require both the selected category and the ingredient", async ({ page }) => {
  const runId = randomUUID();
  const fingerprint = createHash("sha256").update(runId).digest("hex");
  const email = process.env.E2E_USERNAME;
  if (!email) throw new Error("Set E2E_USERNAME to the local Playwright account email.");

  const matching = `Pomidorowy obiad ${runId}`;
  const categoryOnly = `Paprykowy obiad ${runId}`;
  const ingredientOnly = `Pomidorowa kolacja ${runId}`;
  const recipes = [
    { title: matching, category: "lunch", ingredient: "pomidorów" },
    { title: categoryOnly, category: "lunch", ingredient: "papryka" },
    { title: ingredientOnly, category: "dinner", ingredient: "pomidorów" },
  ];
  const values = recipes.map(({ title, category, ingredient }, index) => {
    const groups = [{ label: null, ingredients: [{ name: ingredient, sourceText: ingredient }] }];
    return `(owner, '${fingerprint}', 1, ${index}, '${runId}', 'playwright.pdf', array[1],
      ${sqlString(title)}, '${category}', ${sqlString(JSON.stringify(groups))}::jsonb, '["Podaj."]'::jsonb)`;
  });

  localDatabaseQuery(`
    do $fixture$
    declare owner uuid;
    begin
      select id into strict owner from auth.users where email = ${sqlString(email)};
      insert into public.pdf_imports
        (id, client_import_id, owner_id, channel, file_fingerprint, manifest_digest, status, expires_at)
      values ('${runId}', '${runId}', owner, 'product', '${fingerprint}', '${fingerprint}',
        'committed', now() + interval '1 day');
      insert into public.recipes
        (owner_id, file_fingerprint, source_start_page, source_start_item, import_id,
         source_filename, source_pages, title, category, ingredient_groups, instructions)
      values ${values.join(", ")};
    end
    $fixture$;
  `);

  try {
    await page.goto("/dashboard");
    const recipeLink = (title: string) => page.getByRole("link", { name: title, exact: true });
    for (const recipe of recipes) await expect(recipeLink(recipe.title)).toBeVisible();

    await expect(page.getByLabel("Składnik", { exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Filtry", exact: true }).click();
    await page.getByLabel("Kategoria", { exact: true }).selectOption({ label: "Obiad" });
    await page.getByLabel("Składnik", { exact: true }).fill("pomidor");
    await page.getByRole("button", { name: "Filtruj", exact: true }).click();

    await page.getByRole("button", { name: "Filtry", description: "Filtry są aktywne", exact: true }).click();
    await expect(page.getByRole("link", { name: "Wyczyść filtry", exact: true })).toBeVisible();
    await expect(recipeLink(matching)).toBeVisible();
    await expect(recipeLink(categoryOnly)).toHaveCount(0);
    await expect(recipeLink(ingredientOnly)).toHaveCount(0);
  } finally {
    localDatabaseQuery(`
      do $cleanup$
      begin
        delete from public.recipes where import_id = '${runId}';
        delete from public.pdf_imports where id = '${runId}';
      end
      $cleanup$;
    `);
  }
});
