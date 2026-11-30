---
change_id: delete-saved-recipe
title: Delete saved recipe
status: archived
created: 2026-11-30
updated: 2026-11-30
archived_at: 2026-11-30T10:36:23Z
---

## Scope

S-07 covers FR-009 and US-04. The owner can remove a saved recipe, including a recipe kept during import. It disappears from the collection, search and detail, and other accounts cannot remove it.

The database records the deletion timestamp and hides the recipe from authenticated reads. The source key and links to import decisions remain in the database, so retrying an import cannot restore the deleted entry. A service-role RPC applies the owner predicate in the same statement as the mutation.

## Verification

- `npm run test:recipes` (28 passed) and `npm run test:security` (7 passed) cover session and origin guards, a neutral 404 and a successful 204 with an empty body.
- `npm run test:pdf:db` (41 passed) exercises deletion permissions, ownership, a repeated delete, collection and filter read-back, and kept-decision history on an isolated Supabase project.
- `npm run lint`, `npm run astro -- check` and `npm run build` passed.
- The [browser state matrix](evidence/matrix.md) covers the interaction in the isolated UI preview.
