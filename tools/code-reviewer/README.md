# Code Reviewer · Dishly

## Uruchomienie lokalne

Z katalogu głównego Dishly użyj Node.js 24 i ustaw `OPENROUTER_API_KEY` w ignorowanym pliku `.env` lub w środowisku. Próbka zawiera syntetyczny błąd graniczny dla wieku 18 lat.

```sh
npm ci --prefix tools/code-reviewer
node --env-file-if-exists=.env tools/code-reviewer/review.ts < tools/code-reviewer/sample.diff
```

CLI czyta diff ze standardowego wejścia i wysyła go do OpenRouter. Używaj diffów syntetycznych lub dopuszczonych do przekazania zewnętrznemu dostawcy. Wyklucz sekrety, prywatne dane i treść przepisów użytkowników.

## Werdykt i sześć kryteriów

[Implementacja](review.ts) używa AI SDK 7 `ToolLoopAgent` i `Output.object` ze schematem Zod. Końcowa walidacja Zod sprawdza również zgodność ocen, blokerów i werdyktu.

| Pole | Zakres |
| --- | --- |
| `accessControl` | Sesje, RLS, własność i prywatność danych |
| `contractCorrectness` | Zachowanie produktu i kontrakty API/UI |
| `testAdequacy` | Pokrycie istotnych zmian i trybów awarii |
| `designSystem` | Wspólne komponenty, tokeny, responsywność i dostępność |
| `migrationSafety` | Zgodność z istniejącymi danymi, kolejność i odtwarzanie |
| `maintainability` | Granice odpowiedzialności, ponowne użycie i prostota |

Każde kryterium ma status, uzasadnienie i flagę blokera. `assessed` wymaga całkowitej oceny 1–10. `not_applicable` i `insufficient_context` wymagają `score: null` i `blocking: false`. Werdykt to `fail`, jeśli wystąpi bloker albo istotny brak kontekstu. Brak kontekstu ustawia również `requiresHumanReview: true`. JSON na stdout zawiera też `summaryMarkdown`, faktyczny `model` i `costUsd` z końcowej odpowiedzi (lub `null`). Błąd wykonania daje kod wyjścia 1 i krótką informację na stderr. Poprawny werdykt `fail` nadal daje JSON i kod wyjścia 0.

## GitHub Actions

[Workflow](../../.github/workflows/ai-code-review.yml) reaguje na otwarcie, aktualizację i ponowne otwarcie PR do `main` z tego samego repozytorium. `pull_request_target` uruchamia kod i zależności z zaufanego commita bazowego. [Composite Action](../../.github/actions/ai-reviewer/action.yml) pobiera i sprawdza SHA głowy PR, odczytuje diff bez uruchamiania kodu z PR i zastępuje zawartość lockfile reviewera statystyką zmian. Klucz OpenRouter trafia do kroku review. Token GitHub umożliwia odczyt zawartości i zapis komentarza.

[Renderer](render-comment.ts) wstawia do komentarza werdykt, model, koszt i oczyszczone uzasadnienia poszczególnych kryteriów. Komentarz jest informacyjny. Brak poprawnej odpowiedzi modelu kończy zadanie błędem przed publikacją. Osobny workflow [CI](../../.github/workflows/ci.yml) instaluje zależności reviewera podczas walidacji. [Przebieg review](https://github.com/KlaudiaDabrowska/10x-Dishly/actions/runs/47102838738) i [komentarz w PR #29](https://github.com/KlaudiaDabrowska/10x-Dishly/pull/29#issuecomment-7377749209) potwierdzają publikację wyniku na GitHubie.

## Limity i dostępność

OpenRouter dobiera model przez `openrouter/free`, z wymaganym wsparciem parametrów i zerową maksymalną ceną promptu, odpowiedzi i żądania. Pierwsza próba ma limit 4096 tokenów wyjściowych i 60 s. Brak obiektu lub odpowiedzi uruchamia jedną próbę z 8192 tokenami i 90 s. Błędy HTTP, timeout i końcowy błąd kontroli spójności Zod nie są ponawiane tym mechanizmem. Workflow ma limit pięciu minut.

Raport pokazuje koszt końcowej odpowiedzi, a logi pokazują identyfikator modelu i powód zakończenia ukończonego kroku. Dostępność modeli i limity API mogą prowadzić do błędów, w tym HTTP 429. CLI wczytuje cały diff i nie narzuca limitu wejściowych tokenów. Instrukcja traktowania diffu jako danych stanowi ograniczenie zachowania modelu. Treść diffu nadal opuszcza repozytorium.

## Ewaluacja promptfoo

Harness promptfoo 0.127.0 i skrypt `eval` znajdują się w otwartym [PR #29](https://github.com/KlaudiaDabrowska/10x-Dishly/pull/29). Na rewizji `3e4a0a0` tego PR użyj Node.js 24.15+ z linii 24 i tego samego klucza OpenRouter. Poniższe polecenia uruchom na tej rewizji z katalogu głównego.

```sh
npm ci --prefix tools/code-reviewer
npm run eval --prefix tools/code-reviewer -- --max-concurrency 2 --output node_modules/.cache/promptfoo-final.json
```

Pięć syntetycznych przypadków obejmuje poprawny kontrakt, regresję kontraktu, izolację właściciela, lukę w testach i migrację wymagającą ręcznej weryfikacji. Asercje sprawdzają oba schematy Zod, werdykt, flagę ręcznej weryfikacji i oczekiwany sygnał w kryterium.

W zapisanym przebiegu z 3 grudnia 2026 r. przy limicie 4096 tokenów, 60 s i wyłączonym cache Nemotron zaliczył 3/5 przypadków, a ERNIE 2/5. Cztery odpowiedzi zakończyły się ucięciem JSON, jedna błędem HTTP 429. Dziewięć odpowiedzi z danymi o koszcie miało raportowane łącznie 0 USD. Spośród odpowiedzi, które dotarły do asercji, wszystkie pięć spełniło kryteria. Wynik wymaga ponownego pomiaru dla konfiguracji CI z retry i nie uzasadnia zmiany routingu. [Wyniki i konfiguracja PR #29](https://github.com/KlaudiaDabrowska/10x-Dishly/blob/3e4a0a0c776c677efb063f48f57876d91da739cb/context/changes/code-review-evals/results.md)

Wzorzec agenta pochodzi z [przykładu AI SDK z lekcji](https://github.com/przeprogramowani/agent-sdk-examples/blob/e97c856cec4568fea56435006b67e3bcfd48ac41/ai-sdk/review.ts).

## Regresja reviewera w promptfoo · 10xDevs M5L3

Z katalogu głównego użyj Node.js 24.15 lub nowszego wydania z linii 24.
Klucz `OPENROUTER_API_KEY` jest odczytywany ze środowiska lub z głównego
pliku `.env`.

```sh
npm ci --prefix tools/code-reviewer
npm run eval --prefix tools/code-reviewer
```

Aby zapisać wyniki w JSON, dodaj `-- --output node_modules/dishly-eval.json`.
Konfiguracja uruchamia pięć syntetycznych diffów na dwóch jawnie wskazanych
wariantach `:free` z wyłączonym cache. Własny provider wywołuje wspólny reviewer
z zerowym limitem ceny. Asercje JavaScript sprawdzają oba schematy Zod, werdykt,
flagę ręcznej weryfikacji i oczekiwane wykrycie problemu. Błąd API jest
raportowany osobno od niezaliczonej asercji. Aby ponowić błędy z ostatniego
przebiegu w lokalnej bazie promptfoo, użyj
`npm run eval --prefix tools/code-reviewer -- --retry-errors`.
