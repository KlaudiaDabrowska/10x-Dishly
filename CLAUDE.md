# Dishly repository instructions

Follow [AGENTS.md](AGENTS.md) for shared repository rules, including commits and the UI contract. Use the [README](README.md) for setup, environment variables, test commands and CI/CD. See the [contract registry](docs/reference/contract-surfaces.md) for authorization, API and persistence invariants.

- Astro uses server rendering and React islands. Use Astro for static content and layout, and React where interactivity is needed.
- The `@/*` alias maps to `src/*`. Use the shared `cn()` helper for class composition.
- Session handling lives in `src/lib/supabase.ts` and `src/middleware.ts`. Preserve the ownership and cache contracts of existing routes.
- Put database migrations in `supabase/migrations/` using the existing timestamped naming convention. Enable RLS with explicit policies for new user-owned tables.
