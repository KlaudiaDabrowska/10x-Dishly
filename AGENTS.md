## Repository-wide commit rules

Use Conventional Commits for every commit: `<type>(<optional-scope>): <description>`. Allowed types are `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `build`, `ci`, `perf`, and `style`. Write the description in English, lowercase and imperative mood. Commit each completed logical change before starting the next. If present locally, read `.agents/AGENTS.md` before creating or amending a commit.

## Dishly UI contract

- Treat `src/styles/global.css` as the applied token source. The original tweakcn `cagops` values are preserved in
  [theme-source.json](context/archive/2026-10-12-unify-dashboard-design-system/theme-source.json). Mappings and accessibility corrections live in the [theme contract](context/archive/2026-10-12-unify-dashboard-design-system/theme-contract.md).
- Reuse primitives from `src/components/ui` and existing feature components before creating another component. Add a
  missing primitive through the existing shadcn setup in `components.json`, then review the generated diff.
- In product views, use semantic roles such as `background`, `foreground`, `primary`, `muted`, `card`, `border`, and
  `ring`. Do not add literal colours, palette colour utilities, inline styles, or arbitrary Tailwind values there.
- Keep controls on the shared Button scale (`min-h-11`, `rounded-lg`) and surfaces on the shared Card/Alert scale
  (`rounded-xl`, `shadow-surface`). Use the documented spacing scale instead of one-off dimensions.
- Exercise shared states in `tools/ui-preview`. Store change-specific visual evidence and its viewport/state matrix
  under `context/changes/<change-id>/`; do not create a public product route for fixtures.

## Dishly code reviewer

Use the [reviewer guide](tools/code-reviewer/README.md) for the implemented command, six criteria, workflow and evaluation status. The following managed toolkit block describes the lesson starter.

<!-- BEGIN @przeprogramowani/10x-cli -->

## 10xDevs AI Toolkit - Module 5, Lesson 2 (Team Agent with SDKs)

Build a minimal code-review agent: diff in, structured JSON verdict out. The schema and system prompt are the contract everything later (CI gate, evals) depends on.

```
review schema + system prompt -> review.ts (ready-made agent SDK or AI SDK ToolLoopAgent) -> git diff | npx tsx review.ts
```

### Task Router - Where to start

| Skill / prompt / template | Use it when |
| --- | --- |
| `m5l2-review-schema.ts.template` (config templates) | Starting the reviewer. Copy it into your reviewer package: six scored criteria (1-10), verdict and summary as a zod schema plus the system prompt. |
| `m5l2-agent` (prompts) | Setting up the AI SDK entry point and then planning a modular `ToolLoopAgent` reviewer with `/10x-plan`. |
| `/10x-plan` -> `/10x-implement` | Turning the single-file reviewer into reusable modules. |

### Hard rules

- **The schema is the contract.** Change criteria, verdict values or field names in the schema first, then in prompts, gates and evals.
- **Pin major versions.** The lesson code targets AI SDK 7 (`ai@7`, `@openrouter/ai-sdk-provider@3`) and Node 22+.
- **Track cost per run.** Log usage from every review and set a hard budget cap before the agent runs unattended.

<!-- END @przeprogramowani/10x-cli -->
