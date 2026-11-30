# Weryfikacja zmian UI Dishly

Zrzuty wykonano w Chromium przy szerokości 1440 px (desktop) oraz 390 px (telefon). Strona startowa pochodzi z lokalnie uruchomionej aplikacji. Menu, filtry i modal używają komponentów produkcyjnych w `tools/ui-preview` z przykładowymi danymi.

| Widok | Desktop | Telefon |
| --- | --- | --- |
| Strona startowa | [Zrzut](landing-desktop.png) | [Zrzut](landing-mobile.png) |
| Rozwinięte menu konta | [Zrzut](account-desktop.png) | [Zrzut](account-mobile.png) |
| Rozwinięte filtry | [Zrzut](filters-desktop.png) | [Zrzut](filters-mobile.png) |
| Ładowanie wyników | [Zrzut](loading-desktop.png) | [Zrzut](loading-mobile.png) |
| Potwierdzenie usunięcia | [Zrzut](delete-desktop.png) | [Zrzut](delete-mobile.png) |

| Stan | Sprawdzenie przy obu szerokościach |
| --- | --- |
| Domyślny | Formularz filtrów zwinięty. Menu konta i modal otwierają się na żądanie. |
| Hover | Przycisk Filtry zmienia tło po najechaniu kursorem w Chromium. |
| Fokus | Menu otwiera się klawiszem Enter. Escape zamyka menu i modal oraz pozostawia fokus na przycisku otwierającym. |
| Nieaktywna akcja | Przycisk Filtruj jest nieaktywny podczas ładowania. |
| Błąd | Po symulowanej odpowiedzi HTTP 500 modal pokazuje komunikat. |
| Pusty wynik | Lista bez wyników oferuje wyczyszczenie filtrów. |
| Ładowanie | Komunikat „Wczytywanie przepisów…” jest widoczny przed nawigacją. Podgląd zatrzymuje przejście, żeby uchwycić stan. |

Testy end-to-end z lokalnym Supabase sprawdzają filtrowanie według kategorii i składnika, edycję, anulowanie i potwierdzanie usunięcia oraz automatyczne znikanie powiadomienia.
