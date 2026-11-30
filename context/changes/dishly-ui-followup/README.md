# Weryfikacja logowania i nawigacji Dishly

Zrzuty z Chromium przy szerokościach 1440 px i 390 px. Formularze sprawdzono na lokalnym buildzie, a widok importu w lokalnej aplikacji. Pasek akcji sprawdzono w `tools/ui-preview`, gdzie oba przyciski są widoczne niezależnie od konfiguracji importu.

| Widok | Desktop | Telefon |
| --- | --- | --- |
| Logowanie | [Zrzut](signin-desktop.png) | [Zrzut](signin-mobile.png) |
| Rejestracja | [Zrzut](signup-desktop.png) | [Zrzut](signup-mobile.png) |
| Błąd potwierdzenia hasła | [Zrzut](signup-error-desktop.png) | [Zrzut](signup-error-mobile.png) |
| Import PDF i aktywne filtry | [Zrzut](filters-active-desktop.png) | [Zrzut](filters-active-mobile.png) |
| Ścieżka nawigacji importu | [Zrzut](import-desktop.png) | [Zrzut](import-mobile.png) |

| Stan | Sprawdzenie |
| --- | --- |
| Domyślny | Formularze, ikona importu, położenie obu przycisków i strzałka powrotu przy obu szerokościach. |
| Hover | Tło przycisku Filtry zmienia się pod kursorem. |
| Fokus | Enter na przycisku Filtry rozwija panel. |
| Nieaktywna akcja | Zmiana nie wprowadza nowych stanów wyłączenia kontrolek. |
| Błąd | Brak adresu e-mail podczas logowania i różne hasła podczas rejestracji. |
| Pusty | Brak wyników po filtrowaniu oraz komunikat o niedostępności importu w lokalnej konfiguracji. |
| Ładowanie | Zmiana zachowuje wcześniejszą obsługę ładowania filtrów i wysyłania formularzy. |

Testy end-to-end z lokalnym Supabase obejmują logowanie, filtrowanie, edycję i usuwanie przepisu. W przeglądarce sprawdzono też przełączanie widoczności hasła i powrót z importu strzałką.
