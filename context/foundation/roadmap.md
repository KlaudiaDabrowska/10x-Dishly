---
project: Dishly
version: 6
status: draft
created: 2026-09-23
updated: 2026-11-30
prd_version: 5
main_goal: low-complexity
top_blocker: pdf-processing-validation
milestone_id: private-pdf-to-meal
milestone_seq: 1
milestone_status: open
---

# Roadmap: Dishly

> Derived from PRD v5 and the researched codebase baseline, confirmed by the user.
> Items are listed in dependency order. The "At a glance" table is their index.
> Update this document in place; when replacing it entirely, follow the foundation-document archive convention.

## Milestone

**M-1: From a personal PDF to finding meals and managing recipes** — Status: open

- **Intent:** The user can import their own ebook, find a meal and use private recipes, then correct and delete them. The first usefulness check is the complete import → filter → open recipe flow.
- **Source materials:** `context/foundation/prd.md` (v5). Supplementary materials: `context/foundation/shape-notes.md`, `context/foundation/tech-stack.md`, `context/foundation/infrastructure.md`, `context/deployment/deploy-plan.md`, `context/deployment/pdf-processing-requirements.md`, `context/foundation/lessons.md`.
- **Done when:** every F-NN and S-NN below is `done`; US-01–US-04 acceptance criteria and the PRD's non-functional requirements are met. Working diagnostics do not prove that import requirements are satisfied.
- **Scope anchors:** FR-001–FR-009, US-01–US-04; Non-Functional Requirements, Business Logic and Access Control sections.
- **Sequencing:** the user chose simplicity, US-02 as the first target flow, and the PDF-processing decision as the main risk. This is dependency ordering, without a schedule or new estimates.
- **Investment:** greater care in processing and data follows from completeness, user isolation and private text-processing requirements; UI and infrastructure remain minimal. Required safeguards, measurements and persistence are introduced in the first capability that uses them.

## Vision recap

The creator owns many cooking PDFs, but browsing each separately makes choosing lunch or dinner difficult. Dishly brings recipes into one private collection to find a meal by type or an ingredient available in the fridge. Searching by one ingredient and choosing today's meal are sufficient for the first version.

## North star

Here, "north star" means the smallest complete flow whose delivery demonstrates the product's usefulness.

**S-05: Find a meal by category and ingredient** — completes US-02 from a personal PDF to a recipe to cook from; supports the chosen simplicity goal and follows its essential prerequisites, before editing and deletion.

## At a glance

| ID   | Change ID                     | Outcome (user can …)                                                                                                                                                                                                                              | Prerequisites | PRD refs                                                                                                        | Status      |
| ---- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------- | ----------- |
| F-01 | validate-pdf-processing       | (foundation) The AI provider, budget and text-processing terms have been agreed, and the accepted local-reading and AI recipe-recognition flow has been verified.                                                                                 | —             | FR-002, FR-003, US-01; Non-Functional Requirements — import performance and text privacy                        | done        |
| S-01 | private-recipe-collection     | The user can use the existing registration and login, enter their own empty collection and see the no-recipes state; another user's collection remains inaccessible.                                                                              | —             | FR-001, FR-006, US-02; Access Control                                                                           | done        |
| S-02 | import-complete-recipes       | The user can select a local PDF, follow reading, AI analysis and saving of complete recipes, or see an error with no results saved after complete extraction failure and retry by selecting the file again. The original PDF stays on the device. | F-01, S-01    | FR-001, FR-002, FR-003, FR-004, US-01; Non-Functional Requirements — import, privacy and temporary-data release | done        |
| S-08 | unify-dashboard-design-system | The user can use the existing dashboard with consistent colours, typography, spacing, layout and shared controls on desktop and mobile, with clear interactive and feedback states.                                                               | S-02          | FR-006, US-02; Non-Functional Requirements — responsiveness                                                     | done        |
| S-03 | resolve-incomplete-recipes    | The user sees missing elements in detected incomplete recipes and can keep or discard each during import; saved results and pending decisions are counted separately.                                                                             | S-02          | FR-005, FR-003, US-01; Business Logic                                                                           | done        |
| S-04 | browse-and-read-recipes       | The user can browse their own saved recipes and open their titles, ingredients, instructions and available source metadata: PDF filename and page number.                                                                                         | S-02, S-08    | FR-001, FR-006, FR-007, US-02; Non-Functional Requirements — privacy and responsiveness                         | done        |
| S-05 | find-meal-from-pdf            | After import, the user can find a meal by category, one ingredient or both together and open a matching recipe to cook from.                                                                                                                      | S-03, S-04    | FR-006, FR-007, US-02; Non-Functional Requirements — filtering and responsiveness                               | done        |
| S-06 | edit-saved-recipe             | The user can correct the title, ingredients and instructions of their own saved recipe, including one kept despite incompleteness, and read the saved corrections.                                                                                | S-04          | FR-008, US-03; Access Control                                                                                   | done        |
| S-07 | delete-saved-recipe           | The user can delete their own saved recipe; it disappears from the collection, read access and filtering results.                                                                                                                                 | S-04          | FR-009, US-04; Access Control                                                                                   | done        |

## Baseline

State as of 2026-09-23, researched in the repository and confirmed by the user. Technology choices in tech-stack are not evidence of completed capabilities. Tech-stack was updated to reflect the existing Workers deployment with manual production publication. The AI decision concerns a planned feature, not an existing integration. Remote services were not reverified.

- **Frontend:** partial — Astro/React scaffold per tech-stack; account forms and a demonstration screen exist, but no recipe UI (`src/pages/dashboard.astro`).
- **Backend / API:** partial — account handling and diagnostics exist; user import and recipe operations are absent (`src/pages/api/auth/`, `src/pages/api/ops/deployment-probe.ts`).
- **Data:** partial — Supabase client and local configuration exist; migrations and a recipe model are absent (`src/lib/supabase.ts:9`, `supabase/config.toml`).
- **Auth:** present — registration, login, logout and session checks exist; the protected screen redirects unauthenticated users to login (`src/middleware.ts:31`). Protection for future recipe resources will be implemented alongside those resources.
- **Deploy / infra:** partial — application and diagnostic infrastructure exist; documentation records deployment, a queue probe and marker deletion. There is no evidence of real extraction (`context/deployment/deploy-plan.md`, `workers/pdf-consumer/index.ts`, `.github/workflows/deploy.yml`).
- **Observability:** partial — Worker observability and structured diagnostic logs exist; product-operation measurements do not yet exist (`wrangler.jsonc:12`, `workers/pdf-consumer/wrangler.jsonc:7`, `src/lib/deployment-probe.ts:27`).

Do not rebuild authentication, the queue or publication mechanisms. F-01 is limited to feasibility evidence and agreement on real-processing terms; S-02 then integrates these into a user capability.

## Foundations

### F-01: Verify real import feasibility

- **Outcome:** (foundation) The AI provider, budget and text-processing terms have been agreed, and the accepted local-reading and AI recipe-recognition flow has been verified.
- **Change ID:** validate-pdf-processing
- **PRD refs:** FR-002, FR-003, US-01; Non-Functional Requirements — import performance and text privacy
- **Unlocks:** S-02; completeness checks against the accepted representative ebooks and measurement of real processing. Q4 is resolved.
- **Prerequisites:** —
- **Parallel with:** S-01
- **Blockers:** —
- **Unknowns:**
  - Q4 resolved on 2026-09-28: provider, budget and processing terms accepted; see the decision below. Block: no.
  - Does preserving columns, variants and page numbers produce correct recipes, and does the complete flow meet the PRD requirements? — Owner: team. Block: no; verification of this is required to complete F-01.
- **Risk:** Reading text and having all fields present do not prove AI extraction accuracy; the bounded F-01 check precedes account, persistence and UI integration in S-02.
- **Status:** done

## Slices

### S-01: Access a private collection

- **Outcome:** The user can use the existing registration and login, enter their own empty collection and see the no-recipes state; another user's collection remains inaccessible.
- **Change ID:** private-recipe-collection
- **PRD refs:** FR-001, FR-006, US-02; Access Control
- **Prerequisites:** —
- **Parallel with:** F-01
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Existing authentication does not yet isolate future recipes; this capability establishes a private entry point, and subsequent capabilities extend protection to their own operations.
- **Status:** done

Q3 resolved on 2026-09-23: an unauthenticated user opening a protected screen is redirected to login. The decision was recorded in PRD v2.

### S-02: Import complete recipes from a PDF

- **Outcome:** The user can select a local PDF, follow reading, AI analysis and saving of complete recipes, or see an error with no results saved after complete extraction failure and retry by selecting the file again. The original PDF stays on the device.
- **Change ID:** import-complete-recipes
- **PRD refs:** FR-001, FR-002, FR-003, FR-004, US-01; Non-Functional Requirements — import, privacy and temporary-data release
- **Prerequisites:** F-01, S-01
- **Parallel with:** —
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Repeated processing must not create duplicates or partial writes; correct completion includes confirmed persistence and release of application-held temporary data without deleting the user's original file.
- **Status:** done

The accepted S-02 flow: local text reading with layout and page numbers → backend sends text to AI → backend code validates and saves. The AI key stays server-side; the model does not determine data ownership. The user keeps the tab open until completion. The four summer dishes must each keep at least one complete, correctly quantified ingredient variant (never mixing quantities across variants) and shared instructions; preserving all three labelled variants is optional (user amendment 2026-10-05). Automatic saving requires all fields specified in the PRD, exactly one category, and the filename and page number. Detected incomplete results stay outside the collection and are marked as requiring a decision; S-03 completes their handling. The message does not guarantee that every recipe was found. Verification covers the accepted representative ebooks (successful import within limits; rejection of the 113-page book), input limits, complete failure, retry, user isolation and the required processing time. S-02 alone does not complete US-01.

S-02 rollout applies the product-import migration before the application code. The code is deployed with `PDF_IMPORT_ENABLED` disabled, owner-scoped status and F-01 are verified, and the flag is enabled only in production. Rollback disables new import creation while preserving already saved recipes, cost-ledger records and the ability to finish or cancel imports that were already created.

### S-08: Design system and UI consistency

- **Outcome:** The user can use the existing dashboard with consistent colours, typography, spacing, layout and shared controls on desktop and mobile, with clear interactive and feedback states.
- **Change ID:** unify-dashboard-design-system
- **PRD refs:** FR-006, US-02; Non-Functional Requirements — responsiveness
- **Prerequisites:** S-02
- **Parallel with:** S-03, provided shared-component changes do not conflict
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Global tokens and shared components can affect other screens; check for regressions without expanding into a full redesign or changing PDF-import business logic.
- **Status:** done

Working title: **UI-01 — Design system i ujednolicenie UI**, requested on 2026-10-12. S-08 preserves the S-NN convention and existing identifiers; placement follows dependencies rather than numbering. S-02 is done, so work can start now. Complete the design-system contract before implementing the new S-04 views; S-03 is independent provided shared-component changes do not conflict.

Scope follows 10xDevs Week 2 Lesson 5 and `/10x-ui`: audit current tokens, styles and shared components in both directions (source → dashboard and dashboard → source), recording 3–5 findings with file/line evidence and user impact. Establish a coherent palette, typography, spacing and layout; organise semantic Tailwind/shadcn tokens and standardise the base components used by the existing dashboard. Extend the current design system and adapt one existing view, `/dashboard`, including its import-outcome banner.

UI baseline checked on 2026-10-12: `components.json` points to `src/styles/global.css` and `src/components/ui`. The CSS defines `:root` / `.dark` tokens mapped through `@theme inline`, but also a literal-colour `bg-cosmic` gradient. `src/components/ui/button.tsx` provides a shared Button, while `src/pages/dashboard.astro` uses palette classes and custom controls and containers. `src/components/auth/SubmitButton.tsx` overrides Button colours; check shared-change effects there without redesigning authentication screens.

Completion requires desktop and one mobile-width verification, plus evidence for default, hover, focus-visible, disabled, error, empty and loading states (or N/A with a reason). Check keyboard access, accessible names and contrast, including both themes where supported. Gate completion on dashboard screenshots using a kitchen sink or an existing screenshot-testing tool, and recheck hardcoded values. Record token/component locations, reuse rules, no literal colours or arbitrary values in views, and the visual-verification location in the existing `AGENTS.md`, outside the CLI-managed block. Where available, use the existing lint/check mechanism to guard the cleaned view against drift.

Out of scope: new functionality; recipe listing, filtering and details; changes to PDF-import business logic; a full redesign of all existing screens. Mobile layout checks do not claim mobile PDF-import support or reopen parked real-phone/Firefox import verification. Verify shared behaviour after integration with S-03.

### S-03: Decide on incomplete recipes

- **Outcome:** The user sees missing elements in detected incomplete recipes and can keep or discard each during import; saved results and pending decisions are counted separately.
- **Change ID:** resolve-incomplete-recipes
- **PRD refs:** FR-005, FR-003, US-01; Business Logic
- **Prerequisites:** S-02
- **Parallel with:** S-08 (provided shared-component changes do not conflict), S-04, S-06, S-07
- **Blockers:** —
- **Unknowns:** —
- **Risk:** An incomplete result must not enter the collection before an explicit keep decision; a mixed import result must be presented with a warning.
- **Status:** done

Decisions do not require retaining the source PDF: unresolved candidate content remains only in the active tab, while the database stores owner/import/source-scoped decision metadata and counters. Keep re-submits the canonical candidate for verification with a decision-domain digest separate from the unchanged batch digest used by legacy finalization and F-01; discard sends no recipe content. Decisions are product-only, idempotent and recoverable from owner-scoped status, and conflicting reconciliations are not keepable.

Saved incomplete recipes keep strict filename, page and source-anchor provenance plus immutable import-time omission codes and a separately maintainable current-omission state. Nullable title/category and empty ingredient/instruction structures must exactly match their structural current codes; semantic continuation/ingredient/variant omissions may remain with nonempty content. A null category is a deliberate exception to the exactly-one-category rule only for a recipe created by an explicit keep decision. Its origin decision remains immutable: a later reimport may deduplicate to the existing owner/source recipe without changing the recipe's original import, origin link or owner edits.

Keeping an incomplete recipe does not add editing during import or returning to pending decisions in a later session. Legacy `finalize_pdf_validation_import`, evaluation behavior, and the benchmark recipe reader retain their existing contracts. Rollout is migration-before-code with creation disabled; rollback disables new creation first and preserves recipes and content-free decisions. S-02 and S-03 together fulfill US-01.

### S-04: Browse and read owned recipes

- **Outcome:** The user can browse their own saved recipes and open their titles, ingredients, instructions and available source metadata: PDF filename and page number.
- **Change ID:** browse-and-read-recipes
- **PRD refs:** FR-001, FR-006, FR-007, US-02; Non-Functional Requirements — privacy and responsiveness
- **Prerequisites:** S-02, S-08
- **Parallel with:** S-03
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Every read must enforce ownership, including direct recipe access; hiding other users' entries from a list is insufficient.
- **Status:** done

The view preserves separately labelled ingredient variants and shared instructions, without mixing quantities or adding a calorie calculator. It also supports kept incomplete recipes from S-03, marking missing fields. Reading works on mobile and desktop; the app does not provide a PDF library.

### S-05: Find a meal by category and ingredient

- **Outcome:** After import, the user can find a meal by category, one ingredient or both together and open a matching recipe to cook from.
- **Change ID:** find-meal-from-pdf
- **PRD refs:** FR-006, FR-007, US-02; Non-Functional Requirements — filtering and responsiveness
- **Prerequisites:** S-03, S-04
- **Parallel with:** S-06, S-07
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Matching Polish inflected ingredient names must not broaden results to substitutions or related products.
- **Status:** done

US-02 verification goes from registration/login through local PDF selection, text reading, AI analysis and saving to filtering and opening a recipe. “Pomidor” matches “pomidory”, “pomidora” and “pomidorów” regardless of capitalization, but not “passata” or “ketchup”. Both filters apply together. Check the PRD response-time limit on a collection of 1000 recipes and the main flow in Chrome and Firefox on mobile and desktop, as specified in shape-notes.

### S-06: Correct a saved recipe

- **Outcome:** The user can correct the title, ingredients and instructions of their own saved recipe, including one kept despite incompleteness, and read the saved corrections.
- **Change ID:** edit-saved-recipe
- **PRD refs:** FR-008, US-03; Access Control
- **Prerequisites:** S-04
- **Parallel with:** S-03, S-05, S-07
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Ingredient changes must be reflected in filtering results after integration with S-05; editing must not allow category changes or modifications to another user's data.
- **Status:** done

Controlled data is sufficient to test incomplete content; after S-03 is complete, also verify the actual keep flow and subsequent editing. Editing during import remains out of scope.

S-06 verifies owner-only JSON persistence and read-back through the built Worker. After S-05 integration, real DB and built-Worker smoke also prove that a corrected ingredient stops matching the old filter and immediately matches the new filter through the generated search column.

### S-07: Delete a saved recipe

- **Outcome:** The user can delete their own saved recipe; it disappears from the collection, read access and filtering results.
- **Change ID:** delete-saved-recipe
- **PRD refs:** FR-009, US-04; Access Control
- **Prerequisites:** S-04
- **Parallel with:** S-03, S-05, S-06
- **Blockers:** —
- **Unknowns:** —
- **Risk:** Deletion must be persistent and restricted to the owner; verification also covers attempts to delete another user's recipe.
- **Status:** done

This deletes an already saved recipe, independently of discarding a result in S-03. After integration with S-05, verify that the deleted entry is absent from filtering results.

## Backlog Handoff

| Roadmap ID | Change ID                     | Suggested issue title                  | Ready for `/10x-plan` | Notes                                                             |
| ---------- | ----------------------------- | -------------------------------------- | --------------------- | ----------------------------------------------------------------- |
| F-01       | validate-pdf-processing       | Verify real import feasibility         | no                    | Done; archived.                                                   |
| S-01       | private-recipe-collection     | Access a private collection            | no                    | Done; archived.                                                   |
| S-02       | import-complete-recipes       | Import complete recipes from a PDF     | no                    | Done; archived.                                                   |
| S-08       | unify-dashboard-design-system | Design system and UI consistency       | no                    | Done; archived.                                                   |
| S-03       | resolve-incomplete-recipes    | Decide on incomplete recipes           | no                    | Implemented and implementation-reviewed; awaiting `/10x-archive`. |
| S-04       | browse-and-read-recipes       | Browse and read owned recipes          | yes                   | S-02 and S-08 are done; ready for planning.                       |
| S-05       | find-meal-from-pdf            | Find a meal by category and ingredient | no                    | After completing: S-03, S-04.                                     |
| S-06       | edit-saved-recipe             | Correct a saved recipe                 | no                    | After completing: S-04.                                           |
| S-07       | delete-saved-recipe           | Delete a saved recipe                  | no                    | After completing: S-04.                                           |

`blocked` means an unresolved question blocks planning; `proposed` means work has not entered planning and may still await prerequisites. Handoff readiness is recorded separately. F-01, S-01, S-02 and S-08 are `done`. S-03 is implemented and implementation-reviewed; its formal roadmap status remains `in-progress` until `/10x-archive`. S-04 is ready for planning.

Main sequence: F-01 and S-01 → S-02 → S-08 → S-04. S-03 implementation and integration with S-08 are complete; archive S-03 after closing implementation review. S-03 and S-04 → S-05 → S-06 and S-07. S-06 and S-07 can be planned after S-04, but completing S-05 takes priority for a solo contributor. Parallelism means no product dependency, not a guarantee of conflict-free code changes. Shared behavior must be verified after integration. A separate Streams table is unnecessary: the work converges into one user flow.

## Open Roadmap Questions

Q1–Q2 are copied verbatim from the PRD; Q4 corresponds to question 3, resolved in PRD v4; Q3 is retained as a resolved decision to preserve identifiers. The estimate mentioned in Q2 comes from the source and is not a roadmap schedule.

1. Should a later iteration allow editing incomplete recipes directly during import? — Owner: user; tentative future idea, not committed scope.
   - **Q1 — impact:** outside this milestone; does not block any item.
2. Does the revised three-week estimate provide enough time for the full MVP after adding basic saved-recipe editing and deletion? — Owner: user; validate during implementation planning. Consequence: implementation planning may still require a smaller delivery slice if the estimate proves too tight.
   - **Q2 — impact:** review scope during planning; it does not alter accepted FRs or block starting on its own. Reducing scope requires an explicit PRD change.
3. **Q3 — resolved 2026-09-23:** an unauthenticated user opening a protected screen is redirected to login. — Owner: user. Block: none.
   - **Q3 — impact:** decision recorded in PRD v2; S-01 is ready for planning.
4. **Q4 — resolved 2026-09-28: AI provider, budget and text-processing terms.** — Owner: user. Block: none.
   - **Accepted:** Google Gemini Developer API Paid, model `gemini-2.5-flash`; USD 5 total for F-01 validation, then USD 10 per month for AI and USD 0.50 per import. Prompts and responses are not used to improve Google products; the accepted abuse-monitoring retention is 55 days, subject to provider policy and legal obligations. This is not zero data retention. The local reading → backend → AI flow remains accepted. F-01 still requires measured extraction quality, cost and performance; Workers Free suitability remains unverified.

**Next move:** Archive S-03 (`resolve-incomplete-recipes`) after its implementation review is closed. S-04 (`browse-and-read-recipes`) is ready for `/10x-plan` because S-02 and S-08 are done. S-05 remains gated on archived S-03 and completed S-04.

## Parked

- **Firefox and real-phone import verification** — deferred by the user on 2026-10-08. The first iteration targets desktop web, and F-01 measures the import path in desktop Chrome only. Revisit after the first iteration, including a mobile layout check; S-02 must not claim mobile/Firefox import support until then.
- **Workers Paid hosting** — deferred by the user on 2026-10-08. The MVP stays on Workers Free. Import requests measured 9–73 ms CPU against the 10 ms Free limit, so far without failure. Revisit on any `exceededCpu`/1102 outcome, or before broader use.

- **Ebook library and PDF storage** — Outside the PRD scope; files remain temporary extraction input only.
- **Scanned PDFs** — Outside the PRD scope; the first version supports selectable text.
- **Approval of complete recipes** — Outside the PRD scope; complete results save automatically.
- **Editing during import** — Outside the PRD scope and covered by Q1; editing after saving will be available.
- **Manual and automatic meal planning** — Outside the PRD scope; the goal is choosing today's meal.
- **Calories, nutrition and dietary filters** — Outside the PRD scope; category and ingredient filtering remain.
- **Title search and manual category changes** — Outside the PRD scope; keeps the first version smaller.
- **Sharing and public collections** — Outside the PRD scope; recipes are private.

## Milestone History

## Done

- **S-01: The user can use the existing registration and login, enter their own empty collection and see the no-recipes state; another user's collection remains inaccessible.** — Archived 2026-09-27 → `context/archive/2026-09-26-private-recipe-collection/`. Lesson: —.
- **F-01: (foundation) The AI provider, budget and text-processing terms have been agreed, and the accepted local-reading and AI recipe-recognition flow has been verified.** — Archived 2026-10-08 → `context/archive/2026-09-28-validate-pdf-processing/`. Lesson: —.
- **S-02: The user can select a local PDF, follow reading, AI analysis and saving of complete recipes, or see an error with no results saved after complete extraction failure and retry by selecting the file again. The original PDF stays on the device.** — Archived 2026-10-12 → `context/archive/2026-10-09-import-complete-recipes/`. Lesson: —.
- **S-08: The user can use the existing dashboard with consistent colours, typography, spacing, layout and shared controls on desktop and mobile, with clear interactive and feedback states.** — Archived 2026-10-13 → `context/archive/2026-10-12-unify-dashboard-design-system/`. Lesson: —.
- **S-03: The user sees missing elements in detected incomplete recipes and can keep or discard each during import; saved results and pending decisions are counted separately.** — Archived 2026-10-15 → `context/archive/2026-10-14-resolve-incomplete-recipes/`. Lesson: —.
- **S-04: The user can browse their own saved recipes and open their titles, ingredients, instructions and available source metadata: PDF filename and page number.** — Archived 2026-10-27 → `context/archive/2026-10-14-browse-and-read-recipes/`. Lesson: —.
- **S-05: After import, the user can find a meal by category, one ingredient or both together and open a matching recipe to cook from.** — Archived 2026-11-26 → `context/archive/2026-11-23-find-meal-from-pdf/`. Lesson: —.
- **S-06: The user can correct the title, ingredients and instructions of their own saved recipe, including one kept despite incompleteness, and read the saved corrections.** — Archived 2026-11-26 → `context/archive/2026-11-23-edit-saved-recipe/`. Lesson: —.
- **S-07: The user can delete their own saved recipe; it disappears from the collection, read access and filtering results.** — Archived 2026-11-30 → `context/archive/2026-11-30-delete-saved-recipe/`. Lesson: —.
