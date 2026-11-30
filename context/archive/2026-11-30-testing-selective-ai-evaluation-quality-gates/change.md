---
change_id: testing-selective-ai-evaluation-quality-gates
title: Selektywna ocena AI i bramki jakości
status: archived
created: 2026-11-30
updated: 2026-11-30
archived_at: 2026-11-30T11:55:22Z
---

## Zakres

Retrospektywny zapis etapu 4, zrealizowanego w PR #21 i scalonego do `main`
w `a82e102`. Etap prowadzono bez odrębnego planu i raportu przeglądu implementacji.
Commit `c554f08` dodał [test bramki PDF](../../../scripts/pdf-product-acceptance.test.mjs)
i procedurę selektywnej oceny w [planie testów](../../foundation/test-plan.md).

## Weryfikacja

- Test sprawdza blokadę wydania przy błędnej ilości, zamienionych grupach składników, zmienionej instrukcji i braku kontynuacji mimo udanego zapisu i rozliczenia. Różnica w formatowaniu przechodzi.
- Lokalnie przeszły pakiety testów z `validate`, lint, kontrola typów i autotesty obu bramek PDF. Test regresji zgłosił błąd po tymczasowym wyłączeniu kontroli semantycznej i przeszedł po jej przywróceniu.
- GitHub Actions zaraportował sukces zadań `validate`, `smoke` i `preview` dla commita `c554f08`. [Przebieg CI dla PR #21](https://github.com/KlaudiaDabrowska/10x-Dishly/actions/runs/46407471996)

Płatnej akceptacji z modelem nie uruchamiano w ramach etapu. Dla konkretnego
wydania obowiązuje procedura z §6.4 planu testów.
