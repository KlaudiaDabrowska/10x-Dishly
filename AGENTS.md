## Repository-wide commit rules

Before creating or amending any commit, read and follow [commit conventions](.agents/AGENTS.md). These conventions apply to every commit in this repository, regardless of which files are changed.

## Dishly UI contract

- Treat `src/styles/global.css` as the applied token source. The original tweakcn `cagops` values are preserved in
  `context/changes/unify-dashboard-design-system/theme-source.json`, and documented mappings and accessibility
  corrections live in `theme-contract.md` beside it.
- Reuse primitives from `src/components/ui` and existing feature components before creating another component. Add a
  missing primitive through the existing shadcn setup in `components.json`, then review the generated diff.
- In product views, use semantic roles such as `background`, `foreground`, `primary`, `muted`, `card`, `border`, and
  `ring`. Do not add literal colours, palette colour utilities, inline styles, or arbitrary Tailwind values there.
- Keep controls on the shared Button scale (`min-h-11`, `rounded-lg`) and surfaces on the shared Card/Alert scale
  (`rounded-xl`, `shadow-surface`). Use the documented spacing scale instead of one-off dimensions.
- Exercise shared states in `tools/ui-preview`. Store change-specific visual evidence and its viewport/state matrix
  under `context/changes/<change-id>/`; do not create a public product route for fixtures.

<!-- BEGIN @przeprogramowani/10x-cli -->

## 10xDevs AI Toolkit - Module 3, Lesson 4 (E2E Tests)

**For E2E tests, use the two M3L4 skills in this order:**

1. **`/10x-e2e-setup`** — one-time setup: Playwright config (`webServer`,
   auth `setup` project, `storageState`), a green seed test, and `context/foundation/test-stack.md`.
2. **`/10x-e2e`** — the per-risk loop: risk → explore the running app with
   `playwright-cli` → generate → review against the five anti-patterns →
   re-prompt by name → verify with a deliberate break.

The skills' `references/` carry the full rules, anti-patterns, seed pattern, and
prompt-template.

A few hard rules that hold even before you invoke the skill:

- **Locators:** `getByRole` / `getByLabel` / `getByText` first; `getByTestId`
  only when accessibility attributes are ambiguous. Never CSS selectors, XPath,
  or DOM structure.
- **Never `page.waitForTimeout()`.** Wait for state: `toBeVisible()`,
  `waitForURL()`, `waitForResponse()`.
- **Test independence + cleanup.** Each test runs standalone — its own setup,
  action, assertion, and cleanup; unique ids (timestamp suffix) so parallel runs
  and re-runs don't collide.

Two boundaries to keep straight:

- **DOM (snapshot) is the default.** Vision (`--caps=vision`) is a supplement for
  visual-only risks (layout, z-index, animation); for pixel regression prefer
  deterministic tools (`toHaveScreenshot`, Argos, Lost Pixel). VLM model
  selection/cost is a debugging topic (Lesson 5), not testing.
- **A red test is a signal, not a chore.** A changed selector → update the
  locator in a reviewed diff. A changed business behavior → the test caught a
  bug; never edit the assertion to match it. Fixing failing tests is Lesson 5.

<!-- END @przeprogramowani/10x-cli -->
