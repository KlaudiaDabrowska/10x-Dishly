# Spójność widoków Dishly

Przegląd objął stronę główną, logowanie, rejestrację, potwierdzenie konta, kolekcję, import PDF, walidację PDF oraz szczegóły i edycję przepisu. Potwierdzenie konta i walidacja PDF korzystały ze stylów szablonu. Import miał osobny układ nagłówka i inne odstępy. Edycja przepisu nie miała ścieżki nawigacji widocznej w szczegółach.

## Zrzuty z lokalnej aplikacji

| Widok | Desktop 1440 × 900 | Telefon 390 × 844 |
| --- | --- | --- |
| Potwierdzenie konta | [Zrzut](confirm-email-desktop.png) | [Zrzut](confirm-email-mobile.png) |
| Import PDF | [Zrzut](import-desktop.png) | [Zrzut](import-mobile.png) |
| Walidacja PDF | [Zrzut](validation-desktop.png) | [Zrzut](validation-mobile.png) |
| Niedostępna walidacja PDF | [Zrzut](validation-unavailable-desktop.png) | [Zrzut](validation-unavailable-mobile.png) |

## Sprawdzone stany

| Stan | Weryfikacja |
| --- | --- |
| Domyślny | Wszystkie zrzuty, widoczne nagłówki i brak poziomego przewijania. |
| Hover | Kontrolki używają współdzielonego Button. |
| Fokus | Wejście Tabem na wybór PDF w panelu walidacji daje widoczne obramowanie na obu szerokościach. |
| Niedostępny | Komunikat o wyłączonej walidacji wyświetla się przy obu szerokościach. |
| Błąd | Panel walidacji renderuje wspólny Alert dla błędu. |
| Pusty | Pustą kolekcję obsługuje istniejąca lista przepisów. |
| Ładowanie | Panel zachowuje status postępu i blokadę wyboru kolejnego pliku. |

Testy Chromium przeszły dla logowania, filtrowania, edycji i usuwania. Zrzuty panelu walidacji obejmują stan początkowy i niedostępność. Proces rozpoznawania PDF nie był uruchamiany.
