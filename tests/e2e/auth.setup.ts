import { expect, test as setup } from "@playwright/test";

setup("sign in through the app and save the session", async ({ page }) => {
  const { E2E_USERNAME: username, E2E_PASSWORD: password, SUPABASE_URL: backend } = process.env;
  if (!username || !password || !backend) {
    throw new Error("Set E2E_USERNAME, E2E_PASSWORD and SUPABASE_URL for local Supabase.");
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(backend).hostname)) {
    throw new Error("Playwright sign-in requires a local Supabase backend.");
  }

  await page.goto("/auth/signin");
  const emailField = page.getByLabel("Adres e-mail", { exact: true });
  const passwordField = page.getByLabel("Hasło", { exact: true });

  // The sign-in island can reset controlled inputs while it hydrates.
  await expect(async () => {
    await emailField.clear();
    await emailField.fill(username);
    await passwordField.clear();
    await passwordField.fill(password);
    await page.getByRole("button", { name: "Zaloguj się", exact: true }).click();
    await page.waitForURL("**/dashboard", { timeout: 5_000 });
  }).toPass({ timeout: 15_000 });

  await expect(page.getByRole("heading", { name: "Twoje przepisy", exact: true })).toBeVisible();
  await page.context().storageState({ path: "playwright/.auth/user.json" });
});
