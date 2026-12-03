# Code Reviewer · 10xDevs M5L2

Z katalogu głównego Dishly, z Node.js 24 i istniejącym `OPENROUTER_API_KEY` w `.env`:

```sh
npm ci --prefix tools/code-reviewer
node --env-file=.env tools/code-reviewer/review.ts < tools/code-reviewer/sample.diff
```

Wynik JSON zawiera faktycznie wybrany model, koszt raportowany przez OpenRouter, werdykt i krótką recenzję w Markdown. Przykładowy diff wprowadza błąd graniczny dla wieku 18 lat. CLI wysyła diff do `openrouter/free`, więc podawaj wyłącznie dane syntetyczne lub niesensytywne.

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
