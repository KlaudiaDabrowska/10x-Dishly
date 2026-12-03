---
starter_id: 10x-astro-starter
package_manager: npm
project_name: dishly
hints:
  language_family: js
  team_size: solo
  deployment_target: cloudflare-workers
  ci_provider: github-actions
  ci_default_flow: manual-production-deploy
  bootstrapper_confidence: first-class
  path_taken: standard
  quality_override: false
  self_check_answers: null
  has_auth: true
  has_payments: false
  has_realtime: false
  has_ai: true
  has_background_jobs: true
---

## Why this stack

Dishly uses TypeScript across Astro/React UI and backend, Supabase for accounts and private recipe persistence, and the existing Cloudflare Workers deployment. GitHub Actions validates changes; production publication uses the existing manual deployment workflow.

## Accepted import architecture — 2026-09-23

Browser-local PDF text reading → authenticated backend → AI recipe extraction from text/layout/page context → backend validation → private recipe persistence. The original PDF is not uploaded to the backend, object storage, or AI provider. The browser keeps page/column context so ingredient variants and instructions are not flattened together. The local reader uses PDF.js (`pdfjs-dist`), pinned in the root package manifest.

The backend owns credentials, request/import limits, provider calls, validation, ownership and idempotent saves. AI interprets recipes but does not write to the database. Complete recipes save automatically; detected incomplete ones require keep/discard. AI is used during import, not routine browsing or filtering.

Users keep the tab open until import completes. App-held temporary data is released after completion/failure/cancellation; the user's original file stays untouched. Already submitted provider work and confirmed writes require explicit reconciliation on interruption.

For the summer ebook, preserve four cards with three labelled ingredient-quantity variants per dish and shared instructions. The current limits are 20 MB and 115 pages. The backend uses the OpenAI Responses API with `gpt-5.4-mini` under the [accepted provider decision](../archive/2026-09-28-validate-pdf-processing/provider-decision.md). OpenRouter is used separately by the [code reviewer](../../tools/code-reviewer/README.md).

## Deployed architecture and verification

The background-job hint describes the existing diagnostic Queue consumer, not a requirement to parse user PDFs in it. R2/Queues and the marker diagnostic remain installed infrastructure; this decision neither removes them nor makes them the user-import path. The web Worker implements authenticated extraction and recipe persistence. PDF import availability is environment-gated. The [test plan](test-plan.md#64-test-krytycznego-przepływu) tracks release acceptance.

This supersedes the starter assumptions of Pages, automatic production deployment on merge, no AI, and mandatory server-side PDF parsing in a queued worker. See [PRD](prd.md), [processing requirements](../deployment/pdf-processing-requirements.md) and [deployment record](../deployment/deploy-plan.md).
