---
date: 2026-12-03T12:14:44+01:00
researcher: Codex
git_commit: 1f279d08a1a3d999de6024370b075b0be701c9a4
branch: test/ai-code-review
repository: 10xdevs
topic: "Ewaluacja agenta Dishly w promptfoo"
tags: [research, codebase, code-reviewer, promptfoo, openrouter]
status: complete
last_updated: 2026-12-03
last_updated_by: Codex
---

# Ewaluacja agenta Dishly w promptfoo

## Pytanie badawcze

Czy w zadaniu 10xDevs M5L3 promptfoo może uruchamiać istniejącego reviewera Dishly z jego promptem, kryteriami i walidacją Zod? Które konkretne darmowe modele deklarują obsługę structured output?

## Podsumowanie

Najprostsza ścieżka to własny provider TypeScript w promptfoo, który wywołuje wspólną funkcję reviewera z parametrami diffu i modelu. Obecny CLI wiąże generowanie z obsługą stdin i wpisuje na stałe `openrouter/free`. Zachowanie promptu i walidacji pozwoli porównać dwa konkretne modele na rzeczywistym przepływie reviewera. [CLI](../../../tools/code-reviewer/review.ts#L95), [Custom API Provider](https://promptfoo.dev/docs/providers/custom-api/).

## Ustalenia

### Kontrakt Dishly

- System prompt można wykorzystać w całości. Definiuje sześć kryteriów oceny diffu: `accessControl`, `contractCorrectness`, `testAdequacy`, `designSystem`, `migrationSafety` i `maintainability`. Zawiera progi blokowania i reguły braku kontekstu. Schemat wymaga tych samych kluczy. [Instrukcje](../../../tools/code-reviewer/review.ts#L43), [schemat](../../../tools/code-reviewer/review.ts#L13).
- Agent przekazuje `outputSchema` do `Output.object`, a wynik sprawdza przez `reviewSchema.parse`. Walidacja lokalna wiąże status z oceną, dopuszcza bloker przy statusie `assessed`, wymaga `fail` przy blokerze lub `insufficient_context` i ustawia `requiresHumanReview` dokładnie wtedy, gdy wystąpi `insufficient_context`. Warto współdzielić obie warstwy. Asercja promptfoo `is-json` waliduje strukturę według przekazanego JSON Schema. Do wykonania istniejącego `.refine()` nadal potrzebny jest Zod. [Reguły walidacji](../../../tools/code-reviewer/review.ts#L27), [wywołanie](../../../tools/code-reviewer/review.ts#L110), [deterministyczne asercje](https://promptfoo.dev/docs/configuration/expected-outputs/deterministic/).
- Zainstalowany adapter `@openrouter/ai-sdk-provider` mapuje format JSON ze schematem na `response_format.type = "json_schema"` z domyślnym `strict: true` (lokalny `tools/code-reviewer/node_modules/@openrouter/ai-sdk-provider/dist/index.js:4299–4306`). OpenRouter opisuje obsługę i egzekwowanie schematu na poziomie endpointu. [Structured Outputs](https://openrouter.ai/docs/guides/features/structured-outputs).

### Uruchomienie przez promptfoo

- Context7 zwrócił dokumentację z `/promptfoo/promptfoo` dla własnego providera, providera skryptowego i asercji. Provider TypeScript ładowany przez `file://` może przyjąć model w konfiguracji i użyć `callApi(prompt, context)` do przekazania surowego diffu do wspólnej funkcji. Może zwrócić recenzję jako `output`, zgłoszony koszt jako `cost` i faktyczny model jako `metadata`. Każdy model powinien mieć własny identyfikator providera. [Custom API Provider](https://promptfoo.dev/docs/providers/custom-api/).
- Import wykonawczy obecnego `review.ts` uruchamia `main()`. Wydzielenie wspólnej funkcji pozwoli zachować sposób składania promptu użytkownika i walidację, a CLI nadal może wystawiać używany w CI kontrakt stdin → JSON na stdout. Provider `exec:` jest możliwy z wrapperem, ponieważ promptfoo przekazuje prompt, opcje i kontekst jako argumenty, a CLI oczekuje diffu na stdin. Wrapper nadal wymaga sposobu ustawienia konkretnego modelu. [CLI](../../../tools/code-reviewer/review.ts#L95), [akcja CI](../../../.github/actions/ai-reviewer/action.yml#L43), [renderer](../../../tools/code-reviewer/render-comment.ts#L20), [Script Provider](https://promptfoo.dev/docs/providers/custom-script/).
- Asercje JavaScript mogą sprawdzać werdykt, flagę ręcznej weryfikacji i bloker wskazanego kryterium według oczekiwań poszczególnych przypadków. `sample.diff` zmienia `>= 18` na `> 18`, więc nadaje się do sprawdzenia blokera `contractCorrectness` i werdyktu `fail`. Asercje deterministyczne pozwalają przeprowadzić porównanie bez dodatkowego modelu oceniającego. Błąd wywołania lub walidacji to inny wynik ewaluacji niż błędny werdykt w prawidłowej odpowiedzi. [Diff](../../../tools/code-reviewer/sample.diff#L5), [reguła kontraktu](../../../tools/code-reviewer/review.ts#L52), [JavaScript Assertions](https://promptfoo.dev/docs/configuration/expected-outputs/javascript/).

### Modele OpenRouter

Publiczne metadane odczytane 3 grudnia 2026 r. pokazują dla obu poniższych wariantów `pricing.prompt = "0"`, `pricing.completion = "0"` oraz parametry `response_format` i `structured_outputs` na endpointach konkretnych dostawców.

| Model do porównania | Dostawca | Źródło |
| --- | --- | --- |
| `nvidia/nemotron-3.5-super-vl:free` | Nvidia | [Metadane endpointu](https://openrouter.ai/api/v1/models/nvidia/nemotron-3.5-super-vl:free/endpoints) |
| `baidu/ernie-5.5-flash-preview:free` | Baidu | [Metadane endpointu](https://openrouter.ai/api/v1/models/baidu/ernie-5.5-flash-preview:free/endpoints) |

Dla porównania należy wysyłać te same syntetyczne diffy i ten sam kontrakt do jawnie wybranego wariantu `:free`. Obecny `require_parameters: true` i zera w `max_price` dla wejścia, wyjścia i żądania można zachować. Konfiguracja ewaluacji powinna pomijać płatne modele i listy zapasowych modeli. `openrouter/free` dobiera model w czasie obsługi żądania. Darmowe warianty podlegają limitom zapytań. [Konfiguracja reviewera](../../../tools/code-reviewer/review.ts#L110), [Free Models Router](https://openrouter.ai/openrouter/free), [limity](https://openrouter.ai/docs/api/reference/limits).

## Kontekst projektu

Badany reviewer pochodzi z zadania M5L2 i ma udokumentowane uruchomienie lokalne z Node.js 24. Akcja CI korzysta z tego samego CLI. [README reviewera](../../../tools/code-reviewer/README.md), [akcja CI](../../../.github/actions/ai-reviewer/action.yml#L43).

## Granice weryfikacji

Research obejmował kod, zainstalowany adapter, dokumentację Context7 i publiczne metadane OpenRouter. Nie wysyłano żądań inferencji. Przed ewaluacją do potwierdzenia pozostają dostępność na używanym kluczu, akceptacja konkretnego schematu Dishly przez oba endpointy i zachowanie modeli w granicach limitu czasu oraz tokenów obecnego agenta.
