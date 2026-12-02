# Code Reviewer · 10xDevs M5L2

Z katalogu głównego Dishly, z Node.js 24 i istniejącym `OPENROUTER_API_KEY` w `.env`:

```sh
npm ci --prefix tools/code-reviewer
node --env-file=.env tools/code-reviewer/review.ts < tools/code-reviewer/sample.diff
```

Wynik JSON zawiera faktycznie wybrany model, koszt raportowany przez OpenRouter, werdykt i krótką recenzję w Markdown. Przykładowy diff wprowadza błąd graniczny dla wieku 18 lat. CLI wysyła diff do `openrouter/free`, więc podawaj wyłącznie dane syntetyczne lub niesensytywne.

Wzorzec agenta pochodzi z [przykładu AI SDK z lekcji](https://github.com/przeprogramowani/agent-sdk-examples/blob/e97c856cec4568fea56435006b67e3bcfd48ac41/ai-sdk/review.ts).
