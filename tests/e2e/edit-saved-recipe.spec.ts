import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

function queryLocalDatabase(statement: string) {
  const url = process.env.SUPABASE_DB_URL;
  if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("Set SUPABASE_DB_URL to the local Supabase Postgres connection.");
  }
  try {
    execFileSync("npx", ["--no-install", "supabase", "db", "query", "--db-url", url, statement], {
      stdio: "ignore",
      timeout: 10_000,
    });
  } catch {
    throw new Error("The local recipe fixture query failed.");
  }
}

// Phase 3, S-05/S-06: an edit updates the owner's ingredient search results.
test("editing an ingredient moves the saved recipe from the old filter to the new filter", async ({ page }) => {
  const importId = randomUUID();
  const fingerprint = randomBytes(32).toString("hex");
  const email = process.env.E2E_USERNAME;
  if (!email) throw new Error("Set E2E_USERNAME to the local Playwright account email.");
  const emailHex = Buffer.from(email).toString("hex");
  const ingredient = `fixture${fingerprint}`;
  const title = `Obiad do edycji ${importId}`;
  const updatedIngredient = `updated${fingerprint}`;
  const ingredients = JSON.stringify([
    { label: null, ingredients: [{ name: ingredient, quantity: null, unit: null, sourceText: ingredient }] },
  ]);
  test.info().annotations.push({ type: "test-data", description: importId });

  queryLocalDatabase(`
    do $fixture$
    declare owner uuid;
    begin
      select id into strict owner from auth.users where email = convert_from(decode('${emailHex}', 'hex'), 'UTF8');
      insert into public.pdf_imports
        (id, client_import_id, owner_id, channel, file_fingerprint, manifest_digest, status, expires_at)
      values ('${importId}', '${importId}', owner, 'product', '${fingerprint}', '${fingerprint}',
        'committed', now() + interval '1 day');
      insert into public.recipes
        (owner_id, file_fingerprint, source_start_page, source_start_item, import_id,
         source_filename, source_pages, title, category, ingredient_groups, instructions)
      values
        (owner, '${fingerprint}', 1, 0, '${importId}', 'playwright.pdf', array[1],
         '${title}', 'lunch', '${ingredients}', '["Podaj."]');
    end
    $fixture$;
  `);

  try {
    await page.goto("/dashboard");
    const applyFilter = async (value: string) => {
      await page.getByRole("button", { name: /^Filtry/ }).click();
      await page.getByLabel("Składnik", { exact: true }).fill(value);
      await page.getByRole("button", { name: "Filtruj", exact: true }).click();
      await expect(page).toHaveURL((url) => url.searchParams.get("ingredient") === value);
    };
    const recipe = page.getByRole("link", { name: title, exact: true });
    await applyFilter(ingredient);
    await recipe.click();
    await page.getByRole("link", { name: "Edytuj przepis", exact: true }).click();
    // The React form has to be hydrated before editing its controlled fields.
    await page.waitForFunction(() => !document.querySelector("astro-island[ssr]"));
    await page.getByLabel("Tekst wyświetlany", { exact: true }).fill(updatedIngredient);
    await page.getByLabel("Nazwa do wyszukiwania", { exact: true }).fill(updatedIngredient);
    await page.getByRole("button", { name: "Zapisz zmiany", exact: true }).click();
    await expect(page.getByText("Przepis został zaktualizowany.", { exact: true })).toBeVisible();

    await page.goto("/dashboard");
    await applyFilter(ingredient);
    await expect(recipe).toHaveCount(0);
    await applyFilter(updatedIngredient);
    await recipe.click();
    await expect(page.getByText(updatedIngredient, { exact: true })).toBeVisible();
  } finally {
    queryLocalDatabase(`
      do $cleanup$
      begin
        delete from public.recipes where import_id = '${importId}';
        delete from public.pdf_imports where id = '${importId}';
        if exists (select from public.recipes where import_id = '${importId}')
           or exists (select from public.pdf_imports where id = '${importId}') then
          raise exception 'Recipe edit fixture remains after cleanup';
        end if;
      end
      $cleanup$;
    `);
  }
});
