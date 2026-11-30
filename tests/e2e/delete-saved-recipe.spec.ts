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

// Risk #3, S-07: the owner's delete removes only the selected recipe.
// Uses the local database and saved sign-in pattern from seed.spec.ts.
test("deleting a saved recipe removes it from the owner's filtered collection and detail page", async ({ page }) => {
  const importId = randomUUID();
  const fingerprint = randomBytes(32).toString("hex");
  const email = process.env.E2E_USERNAME;
  if (!email) throw new Error("Set E2E_USERNAME to the local Playwright account email.");
  const emailHex = Buffer.from(email).toString("hex");
  const ingredient = `fixture${fingerprint}`;
  const removedTitle = `Obiad do usunięcia ${importId}`;
  const keptTitle = `Obiad do zachowania ${importId}`;
  const ingredients = JSON.stringify([
    { label: null, ingredients: [{ name: ingredient, quantity: null, unit: null, sourceText: ingredient }] },
  ]);
  test.info().annotations.push({ type: "test-data", description: importId });

  // Seed two matching recipes so an overbroad deletion cannot pass.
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
         '${removedTitle}', 'lunch', '${ingredients}', '["Podaj."]'),
        (owner, '${fingerprint}', 1, 1, '${importId}', 'playwright.pdf', array[1],
         '${keptTitle}', 'lunch', '${ingredients}', '["Podaj."]');
    end
    $fixture$;
  `);

  try {
    // Find the target in the collection and confirm deletion on its detail page.
    await page.goto("/dashboard");
    const applyFilter = async () => {
      await page.getByRole("button", { name: "Filtry", exact: true }).click();
      await page.getByLabel("Składnik", { exact: true }).fill(ingredient);
      await page.getByRole("button", { name: "Filtruj", exact: true }).click();
      await page.getByRole("button", { name: "Filtry", description: "Filtry są aktywne", exact: true }).click();
      await expect(page.getByRole("link", { name: "Wyczyść filtry", exact: true })).toBeVisible();
    };
    const removed = page.getByRole("link", { name: removedTitle, exact: true });
    const kept = page.getByRole("link", { name: keptTitle, exact: true });
    await applyFilter();
    await expect(kept).toBeVisible();
    await removed.click();
    await expect(page.getByRole("heading", { name: removedTitle, exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Ścieżka nawigacji" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Edytuj przepis", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Importuj przepisy z PDF" })).toHaveCount(0);
    const detailUrl = page.url();
    const deleteButton = page.getByRole("button", { name: "Usuń przepis", exact: true });
    await expect(deleteButton).toBeEnabled();
    await deleteButton.click();
    const dialog = page.getByRole("dialog", { name: "Usunąć przepis z kolekcji?" });
    await expect(dialog.getByRole("button", { name: "Anuluj" })).toBeFocused();
    await dialog.getByRole("button", { name: "Anuluj" }).click();
    await expect(dialog).toBeHidden();
    await expect(deleteButton).toBeFocused();
    await deleteButton.click();
    await dialog.getByRole("button", { name: "Usuń przepis", exact: true }).click();
    const toast = page.getByText("Przepis został usunięty z kolekcji.", { exact: true });
    await expect(toast).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(toast).toBeHidden({ timeout: 8000 });

    // Reapply the filter after reload and revisit the previously accessible detail.
    await page.reload();
    await applyFilter();
    await expect(kept).toBeVisible();
    await expect(removed).toHaveCount(0);
    const detail = await page.goto(detailUrl);
    expect(detail?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Przepis niedostępny", exact: true })).toBeVisible();
  } finally {
    queryLocalDatabase(`
      do $cleanup$
      begin
        delete from public.recipes where import_id = '${importId}';
        delete from public.pdf_imports where id = '${importId}';
        if exists (select from public.recipes where import_id = '${importId}')
           or exists (select from public.pdf_imports where id = '${importId}') then
          raise exception 'Recipe deletion fixture remains after cleanup';
        end if;
      end
      $cleanup$;
    `);
  }
});
