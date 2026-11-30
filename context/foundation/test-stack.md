# Test stack

## E2E

<!-- Written by /10x-e2e-setup. Re-run it to change this section; other skills only read it. -->

- runner: Playwright Test, @playwright/test 1.65.1
- config: playwright.config.ts
- single-spec command: `npx playwright test tests/e2e/seed.spec.ts`
- full-suite command: `npx playwright test`
- base URL: http://127.0.0.1:4321
- port: 4321 (Astro default; detected default 4321, override with E2E_PORT)
- web server command: `npm run build && npm run prepare:smoke-worker && npm run preview:worker -- --host 127.0.0.1 --port $E2E_PORT --env-file .env` (env-file flag when .env exists). reuseExistingServer outside CI
- auth setup project: setup (tests/e2e/auth.setup.ts), credentials from E2E_USERNAME / E2E_PASSWORD in .env
- storageState: playwright/.auth/user.json (gitignored)
- seed: tests/e2e/seed.spec.ts — protects risk #6, which covers combining category and ingredient filters and matching Polish inflection
- browser CLI: playwright-cli, command skill at .agents/skills/playwright-cli/SKILL.md
- updated: 2026-11-30

Start the local Supabase stack with `npx supabase start` and use a dedicated, confirmed local account. Set `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_SECRET_KEY`, `DEPLOY_PROBE_TOKEN`, and the two E2E account variables in the gitignored `.env`. Set `SUPABASE_DB_URL` to the local Postgres connection reported by `npx supabase status` so the tests can insert and remove their own recipes. Use a free port for cold verification so Playwright builds and starts the Worker itself.
