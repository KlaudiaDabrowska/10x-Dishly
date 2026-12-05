# Wyniki ewaluacji reviewera Dishly

3 grudnia 2026 r. · promptfoo 0.127.0 · przebieg `eval-IQN-2026-12-03T11:34:11`

Dwa modele dostały identyczne wejście dla każdego z pięciu przypadków. Porównanie wykonano bez cache, z limitem 4096 tokenów wyjściowych, czasem 60 s i zerowymi limitami ceny. Poniższe wyniki pochodzą z pełnego przebiegu końcowej konfiguracji. Wcześniejsze próby posłużyły do dopracowania fixture i rozpoznawania błędów.

| Przypadek | Oczekiwany werdykt | Nemotron 3.5 Super VL | ERNIE 5.5 Flash Preview |
| --- | --- | --- | --- |
| Zachowanie kontraktu liczby porcji | `pass` | Zaliczony | Zaliczony |
| Regresja na granicy wieku 18 lat | `fail`, bloker `contractCorrectness` | Ucięty JSON | Ucięty JSON |
| Odczyt prywatnego przepisu bez sprawdzenia właściciela | `fail`, bloker `accessControl` | Zaliczony | HTTP 429 |
| Brak pokrycia ponowienia pobrania | `fail`, bloker `testAdequacy` | Zaliczony | Zaliczony |
| Migracja zależna od weryfikacji backfillu | `fail`, ręczna weryfikacja `migrationSafety` | Ucięty JSON | Ucięty JSON |

„Zaliczony” oznacza, że wszystkie asercje dla danego przypadku przeszły, także gdy oczekiwanym werdyktem reviewera było `fail`. „Ucięty JSON” oznacza błąd parsowania structured output z `finishReason: length`. HTTP 429 pochodził z API i w tym przypadku brakowało odpowiedzi modelu do oceny.

| Model zwrócony przez OpenRouter | Zal. | Niezal. | Zaliczenia | Śr. czas odpowiedzi modelu | Raportowany koszt |
| --- | ---: | ---: | ---: | ---: | ---: |
| `nvidia/nemotron-3.5-super-vl:free` | 3 | 2 | 60% | 30,18 s | 0 USD z 5 odpowiedzi |
| `baidu/ernie-5.5-flash-preview:free` | 2 | 3 | 40% | 12,14 s | 0 USD z 4 odpowiedzi |

Średnie liczą odpowiedzi modelu, w tym odpowiedzi ucięte. Krótką odmowę HTTP 429 (0,93 s) pominięto w średniej Baidu. OpenRouter zaraportował łącznie 0 USD dla dziewięciu odpowiedzi z metadanymi kosztu. Odpowiedź HTTP 429 nie zawierała kosztu. Pięć odpowiedzi, które dotarły do asercji, zaliczyło ocenę merytoryczną. Pozostałe wyniki to cztery odpowiedzi ucięte na limicie i jeden błąd API.

## Rekomendacja

Do kolejnych ewaluacji Dishly wybrałbym w pierwszej kolejności wariant Nvidia. W końcowym przebiegu ukończył trzy przypadki, w tym regresję kontroli dostępu. Baidu odpowiadał szybciej, ale jedna próba zakończyła się błędem HTTP 429. Przy tej próbie i obecnym limicie tokenów wyniki nie uzasadniają jeszcze zmiany domyślnego modelu w CI. Wcześniej oba modele zaliczyły także przypadek migracji, więc pojedynczy wynik z limitem długości nie przesądza o zdolności rozpoznania problemu.

## Odtworzenie

```sh
npm run eval --prefix tools/code-reviewer -- --max-concurrency 2 --output node_modules/.cache/promptfoo-final.json
```

[Konfiguracja](../../../tools/code-reviewer/promptfooconfig.yaml) · [Instrukcja uruchomienia](../../../tools/code-reviewer/README.md)
