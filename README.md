# Dishly

Dishly is a private recipe collection for home cooks who keep recipes in PDFs. It turns recipes from text-based PDFs into searchable entries with ingredients, preparation steps, and a reference to the source file and page. The interface is in Polish.

## Features

- **Private accounts and collections** with email/password registration, sign-in, and sign-out.
- **Recipe browsing** with pagination and combined category and ingredient filters.
- **Recipe details and corrections** for titles, ingredient groups, ingredient text, and preparation steps. Saved recipes can also be deleted after confirmation.
- **PDF import** when enabled. Complete recipes are saved automatically. Users can review and keep or discard incomplete candidates. Imports deduplicate recipes by source identity within the owner's collection.

## Tech stack

| Layer                | Technologies                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------- |
| Web application      | Astro 7 with server rendering, React 19 for interactive islands, and TypeScript 6         |
| UI                   | Tailwind CSS 4, local shadcn/ui-style components, and Lucide icons                        |
| Identity and data    | Supabase Auth, PostgreSQL 17 in local development, SQL migrations, and row-level security |
| PDF processing       | PDF.js in the browser and OpenAI Responses API (`gpt-5.4-mini`) for recipe extraction     |
| Runtime and delivery | Cloudflare Workers, Wrangler, and GitHub Actions                                          |
| Quality checks       | Node.js test runner, Playwright with Chromium, ESLint, and Prettier                       |
| AI code review       | Standalone AI SDK 7 reviewer with OpenRouter and Zod                                     |

## Architecture

Astro renders pages and handles API routes on the web Worker. Middleware looks up the current user through Supabase Auth with a request-scoped, cookie-backed client. Signed-in reads use PostgreSQL row-level security. Sensitive recipe writes validate the session and request origin before calling owner-scoped database functions with a server-only credential. Edits use a timestamp check to detect concurrent changes.

The browser reads PDF text and layout with PDF.js and sends bounded batches to authenticated import endpoints. The server calls OpenAI for extraction, validates the results, and records import state and usage in PostgreSQL. Pending incomplete candidates remain in the active browser tab until resolved.

```mermaid
flowchart LR
    Browser["Browser · Astro pages, React, PDF.js"]
    Web["Cloudflare web Worker · Astro SSR and API"]
    Data["Supabase · Auth and PostgreSQL"]
    OpenAI["OpenAI Responses API"]
    Browser -->|"Session cookies and PDF text batches"| Web
    Web -->|"Auth, owner-scoped queries and writes"| Data
    Web -->|"Bounded extraction requests"| OpenAI
```

The deployment also includes a separate Queue/R2 consumer for infrastructure diagnostics. Recipe extraction runs through the web Worker's import endpoints. See [contract surfaces](docs/reference/contract-surfaces.md) for request, authorization, and data invariants.

## Project structure

| Path                                                  | Purpose                                                        |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| [`src/pages/`](src/pages/)                            | Public and protected pages, plus HTTP API routes               |
| [`src/components/`](src/components/)                  | Astro views, React islands, and shared UI                      |
| [`src/lib/`](src/lib/)                                | Supabase access, recipe logic, PDF processing, and diagnostics |
| [`supabase/`](supabase/)                              | Local Supabase configuration and versioned SQL migrations      |
| [`workers/pdf-consumer/`](workers/pdf-consumer/)      | Cloudflare Queue/R2 diagnostic consumer                        |
| [`scripts/`](scripts/) and [`tests/e2e/`](tests/e2e/) | Test suites, deployment tooling, and browser scenarios         |
| [`tools/ui-preview/`](tools/ui-preview/)              | Isolated UI fixtures with no backend credentials               |
| [`tools/code-reviewer/`](tools/code-reviewer/)        | Standalone diff reviewer and PR comment renderer               |
| [`.github/workflows/`](.github/workflows/)            | Validation, preview uploads, and production releases           |

## Getting started

Use Git, **Node.js 24** with npm, and a running Docker engine for local Supabase. Node.js 24 matches CI. The repository also contains a legacy `.nvmrc` pin of 22.14.0. Use the npm-installed Supabase CLI and Wrangler from the lockfile.

1. Clone the repository, install dependencies, and start Supabase.

   ```bash
   git clone https://github.com/KlaudiaDabrowska/10x-Dishly.git
   cd 10x-Dishly
   npm ci
   npx --no-install supabase start
   cp .env.example .env
   ```

2. Fill in `SUPABASE_URL`, `SUPABASE_KEY`, and `SUPABASE_SECRET_KEY` in `.env`. Run `npx --no-install supabase status -o env` to see the local variable names listed below and their values. For test fixtures, also set `SUPABASE_DB_URL`. Leave PDF import disabled for a setup without an OpenAI key.

3. Start Astro and open the URL printed in the terminal, usually `http://localhost:4321`.

   ```bash
   npm run dev
   ```

4. Register a local account at `/auth/signup`, then sign in at `/auth/signin`. The checked-in local Supabase configuration has email confirmation disabled. The collection opens at `/dashboard`. To test a real PDF import, enable the product flag and add an OpenAI API key, then restart Astro.

The local API, Postgres, and Studio use ports **54321**, **54322**, and **54323** respectively. Stop the local stack with `npx --no-install supabase stop` when you finish.

### Environment variables

Use the checked-in [`.env.example`](.env.example) as a template. Astro declares runtime application settings as server-only in [`astro.config.mjs`](astro.config.mjs). Keep account credentials and keys in an ignored local file or in the deployment secret store.

| Variable                                                 | Purpose                                                                                                                                                                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUPABASE_URL`                                           | Supabase API URL. Use `API_URL` from local CLI output.                                                                                                                                                             |
| `SUPABASE_KEY`                                           | Publishable key for Auth and session-bound queries. Use `PUBLISHABLE_KEY` locally.                                                                                                                                 |
| `SUPABASE_SECRET_KEY`                                    | Server-only credential for privileged recipe mutations and import persistence. Use `SECRET_KEY`, or the CLI's `SERVICE_ROLE_KEY` fallback.                                                                         |
| `OPENAI_API_KEY`                                         | Server-only provider credential needed to create and process real PDF imports.                                                                                                                                     |
| `OPENROUTER_API_KEY`                                     | Credential for the standalone reviewer. Set it in the shell or ignored `.env` for local runs and as a GitHub Actions secret for PR review. |
| `PDF_IMPORT_ENABLED`                                     | Set to `true` to allow creation of product PDF imports when the required infrastructure is configured. Defaults to disabled.                                                                                       |
| `PDF_VALIDATION_ENABLED`, `PDF_VALIDATION_EVALUATOR_IDS` | Enable the separate PDF evaluation flow and restrict it to a comma-separated list of Supabase user IDs. Leave unset for normal development.                                                                        |
| `DEPLOYMENT_ENV`, `DEPLOY_PROBE_TOKEN`                   | Wrangler sets the deployment environment. The probe token protects the operational endpoint and is required by the production Worker configuration. Use a dedicated local-only value for the built-Worker preview. |
| `SUPABASE_DB_URL`                                        | Local Postgres URL from `DB_URL` for smoke and browser fixtures.                                                                                                                                                   |
| `E2E_USERNAME`, `E2E_PASSWORD`                           | Credentials for a dedicated account in local Supabase used by Playwright. Create it through local sign-up or local Supabase before running browser tests.                                                          |

### Database

The existing [Supabase configuration](supabase/config.toml) and [migrations](supabase/migrations/) are ready to use. A fresh local Supabase startup applies the SQL migrations. They define recipes, owner-scoped import and batch state, incomplete-recipe decisions, and usage and budget records for PDF processing. Recipe search uses a generated ingredient index, and database policies and functions enforce ownership. Apply pending migrations to the target database before releasing application code that depends on them.

## Build and test

| Command                                                   | Purpose                                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run dev`                                             | Run the application in development mode.                                                         |
| `npm run dev:ui`                                          | Open the isolated component and screen fixtures on port 4322.                                    |
| `npm run build`                                           | Build the web Worker and the separate PDF reader inspection bundle.                              |
| `npm run build:preview`                                   | Build the isolated PR variant.                                                                   |
| `npm run lint` and `npx --no-install astro check`         | Run ESLint, the UI contract check, and Astro type diagnostics.                                   |
| `npm run test:recipes`                                    | Verify recipe reads, filters, edits, and API contracts.                                          |
| `npm run test:pdf`                                        | Verify PDF processing, limits, usage accounting, and import contracts using deterministic tests. |
| `npm run test:security` and `npm run test:client-privacy` | Check HTTP security contracts and the client privacy scanner.                                    |
| `npm run test:pdf:db`                                     | Run integration tests in a separate temporary Supabase project. Requires Docker.                 |

For end-to-end testing, keep local Supabase running and set `SUPABASE_DB_URL`, `E2E_USERNAME`, and `E2E_PASSWORD` in `.env`. Add a dedicated local-only `DEPLOY_PROBE_TOKEN` for the Worker configuration. Stop any app instance already on port 4321 to make Playwright start its own built Worker.

```bash
npx --no-install playwright install chromium
npx --no-install playwright test
```

Playwright signs in with the dedicated account and exercises combined filters, editing, and deletion. For the HTTP smoke checks, use the same local `.env` and start the built Worker in one terminal.

```bash
npm run build
npm run prepare:smoke-worker
npm run preview:worker -- --host 127.0.0.1 --port 4321 --env-file .env
```

In another terminal, with the local database and Worker running:

```bash
BASE_URL=http://127.0.0.1:4321 node --env-file=.env scripts/smoke.mjs
BASE_URL=http://127.0.0.1:4321 node --env-file=.env scripts/pdf-product-http.mjs
```

The first smoke check covers account isolation, authentication, and recipe reads and mutations. The second uses a deterministic extraction fixture to check PDF import recovery through HTTP. Both scripts require local services.

See the [test plan](context/foundation/test-plan.md) for the rollout record and the separate PDF release gate.

## CI/CD and deployment

- [**CI**](.github/workflows/ci.yml) runs on pushes and pull requests targeting `main`. Validation checks types, lint, test suites, built assets, and deployment configuration. The smoke job starts local Supabase and runs database integration, Playwright, and built-Worker HTTP checks.
- **Pull request previews** are uploaded for eligible same-repository PRs after validation and smoke pass. The preview Worker has no production secrets, database access, or Queue/R2 bindings.
- [**AI Code Review**](.github/workflows/ai-code-review.yml) reviews same-repository PRs targeting `main` and posts an informational comment through the composite action. The [reviewer guide](tools/code-reviewer/README.md) covers local use, the six criteria, security and cost limits, and promptfoo results from the open evaluation PR.
- [**Deploy production**](.github/workflows/deploy.yml) is manually dispatched from `main` with a full commit SHA from that branch's history. It reruns CI on the selected commit, then publishes the diagnostic consumer followed by the web Worker. GitHub's `production` environment supplies Cloudflare deployment credentials. The publish script checks that the web Worker already has its required runtime secrets. The workflow summary records deployed versions and the web URL.

Deployment expects the Queue, dead-letter queue, and R2 bucket declared in the [web](wrangler.jsonc) and [consumer](workers/pdf-consumer/wrangler.jsonc) configurations to exist. The production and preview upload jobs read `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` from their respective GitHub environments. Configure the application secrets separately on the production Worker. Database migrations and the live PDF acceptance gate are run separately from Worker deployment.

## Project status

The repository implements the private collection and a deployment-gated PDF import flow. The current reader requires extractable PDF text and caps files at 20 MB and 115 pages. Image-only scans require text extraction before import. Import availability depends on the environment, feature flag, and provider credentials.

The [roadmap](context/foundation/roadmap.md) records delivered slices. The PDF product release gate requires revision-specific evidence as described in the [test plan](context/foundation/test-plan.md#64-test-krytycznego-przepływu). The [deployment record](context/deployment/deploy-plan.md) preserves the initial diagnostic rollout.
