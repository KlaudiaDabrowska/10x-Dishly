---
type: observability-audit
date: 2026-11-30 15:47
mode: audit
commit: 381762c
branch: main
dirty_tree: true
areas: [import-pdf, logowanie-i-sesja, przepisy]
area_source: user
runtime_proof: not-run
error_tracker: Cloudflare Workers Logs
previous_report: null
findings: { critical: 4, high: 5, medium: 1, low: 0 }
---

# Audyt obserwowalności Dishly — 30 listopada 2026

## 1. Podsumowanie

- Awaria Supabase Auth może wyglądać jak brak sesji albo błędne dane logowania, bez zdarzenia wskazującego na awarię zależności.
- Import może zwrócić 409 po awarii rezerwacji albo 200 po nieudanej weryfikacji zapisu. Oba przypadki omijają log błędu.
- Awaria czytnika PDF przed pierwszym żądaniem pozostaje w przeglądarce. Logi 5xx importu i zapisu przepisów często tracą przyczynę potrzebną do diagnozy.

## 2. Model przechwytywania

| Status | Ścieżka sygnału | Dowód |
| --- | --- | --- |
| W repozytorium | Astro SSR obsługuje żądania w Workerze HTTP. Middleware tworzy klienta Supabase przed obsługą tras, z wyjątkiem sondy wdrożeniowej. | astro.config.mjs:11–17, wrangler.jsonc:3–15, src/middleware.ts:11–17 |
| W repozytorium | Zainstalowany adapter deleguje do renderowania Astro. Astro loguje stos lub komunikat wyjątku z middleware i tras przed renderowaniem 500. Jawna odpowiedź 5xx wraca zwykłą ścieżką i zależy od diagnostyki aplikacji. Asynchroniczny SSR może przekazać błąd do strumienia po utworzeniu odpowiedzi. | node_modules/@astrojs/cloudflare/dist/utils/handler.js:61–87, node_modules/astro/dist/core/routing/handler.js:59–141, node_modules/astro/dist/core/logger/manifest-logger.js:4–20, node_modules/astro/dist/runtime/server/render/astro/render.js:37–73 |
| W repozytorium | Logi Workerów są włączone w obu konfiguracjach. Konsument kolejki obsługuje sondę wdrożeniową, a produkt wysyła partie i finalizację przez HTTP. | wrangler.jsonc:12–15, workers/pdf-consumer/wrangler.jsonc:3–9, workers/pdf-consumer/index.ts:1–7, src/lib/pdf-processing/client-import.ts:474–520 |
| W repozytorium | Ręczne zdarzenia idą do konsoli. Zapis przepisu loguje operację, status i kod. Import dodaje kanał, trasę i dozwolony kod bazy. Rozliczenie tokenów ma osobne prywatne zdarzenie. | src/lib/recipes/api.ts:25–43, src/lib/pdf-validation.ts:72–99, src/lib/pdf-security.ts:82–98, src/lib/deployment-probe.ts:36–39 |
| W repozytorium | Produkcja i preview mają osobne nazwy i wartości środowiska. Wdrożenie zapisuje commit i identyfikatory wersji Workerów w podsumowaniu. | wrangler.jsonc:3–15,25–32, .github/workflows/deploy.yml:27–36,59–64, scripts/publish-workers.mjs:20–23 |
| Poza repozytorium | Użytkownik potwierdził dostępność Cloudflare Workers Logs na produkcji. Alerty, forwarding, mapy źródeł, widoczność późnych błędów SSR i ewentualny zewnętrzny tracker pozostają niepotwierdzone. W kodzie nie odnaleziono inicjalizacji SDK trackera. | Informacja od użytkownika i przegląd src/, workers/, konfiguracji oraz manifestu |

## 3. Co dociera do monitoringu

Wyniki statyczne. Kolumna sygnału opisuje to, co przekazuje kod aplikacji.

| Awaria | Odpowiedź lub stan UI | Sygnał dla Workers Logs | Ustalenie |
| --- | --- | --- | --- |
| Awaria dostawcy przy sprawdzaniu sesji | Przekierowanie lub 401 | Brak zdarzenia z przyczyną | A1 |
| Awaria dostawcy przy logowaniu | Przekierowanie z `auth_failed` | Brak rozróżnienia od odrzucenia danych | A2 |
| Błąd RPC rezerwacji partii | 409 `reservation-failed` | Warunek logowania pomija 409 | I1 |
| Awaria czytnika przed wysłaniem żądania | Błąd w UI importu | Brak wywołania Workera | I2 |
| Błąd zapytania sprawdzającego zapis | 200 z `readBack: false` | Brak zdarzenia diagnostycznego | I3 |
| Błąd listy albo szczegółów przepisu | Widok błędu z HTTP 500 | Status bez zdarzenia z przyczyną | R1 |
| Nieoczekiwany błąd zapisu przepisu albo 5xx importu | Bezpieczna odpowiedź błędu | Strukturalny log o ograniczonej diagnostyce | P1 |

## 4. Mechanizmy wspólne

1. Błędy zależności dzielą ścieżkę z oczekiwanymi wynikami, takimi jak brak sesji, konflikt czy niepotwierdzony odczyt. A1–A3, I1, I3. `src/middleware.ts:33–44`, `src/lib/pdf-import-access.ts:75`, `src/lib/pdf-validation.ts:159–166`.
2. Adapter i granica odpowiedzi redukują wyjątek do ogólnej kategorii. Chroni to dane użytkownika, ale utrudnia ustalenie źródła awarii. R1, P1. `src/lib/recipes/supabase-read.ts:16–25`, `src/lib/recipes/api.ts:25–43`, `src/lib/pdf-validation.ts:74–99`.
3. Obsługa błędu w przeglądarce aktualizuje stan interfejsu bez przekazania sygnału do Workera. I2. `src/lib/pdf-processing/client-import.ts:718–784`, `src/components/recipes/RecipeEditForm.tsx:112–133`.
4. Ścieżki odzyskiwania gubią błąd wtórny lub etap nieudanego ponowienia. I4, P2. `src/lib/pdf-processing/service.ts:178–181,227–229`, `src/lib/deployment-probe.ts:171–182`.

## 5. Ustalenia

### Logowanie i sesja

| ID | Miejsce | Kategoria | Waga | Skutek produkcyjny | Kierunek naprawy |
| --- | --- | --- | --- | --- | --- |
| A1 | `src/middleware.ts:33–44`, `src/lib/recipes/api.ts:46–48`, `src/lib/pdf-validation.ts:117–118` | missing-throw | critical | Middleware odrzuca pole `error` z `getUser()`. Awaria Auth może wysłać użytkownika do logowania albo dać 401, bez zdarzenia z przyczyną. | Rozróżnić brak lub nieważność sesji i awarię zależności. Nadal odmawiać dostępu, a przy awarii sygnalizować niedostępność i zarejestrować bezpieczny kod oraz etap. |
| A2 | `src/pages/api/auth/signin.ts:14–18`, `src/pages/api/auth/signup.ts:14–18`, `src/lib/auth-errors.ts:4–14` | flattened-response | critical | Awaria dostawcy oraz odrzucenie danych kończą się przekierowaniem `auth_failed`. Użytkownik ma sprawdzić dane, a operator nie ma zdarzenia pozwalającego odróżnić te przypadki. | Współdzielić klasyfikację z middleware. Emitować sygnał infrastrukturalny bez e-maili, tokenów i surowych komunikatów. |
| A3 | `src/pages/api/auth/signout.ts:4–9`, `node_modules/@supabase/auth-js/src/GoTrueClient.ts:4067–4108` | missing-throw | high | Przekierowanie na stronę główną następuje również po błędzie globalnego unieważnienia sesji. Lokalna sesja może zostać usunięta mimo błędu zdalnego. Operator nie dostaje wyniku unieważnienia. | Obsłużyć wynik `signOut()` i raportować nieoczekiwany błąd z kodem i etapem. |

### Import PDF i decyzje o niepełnych przepisach

| ID | Miejsce | Kategoria | Waga | Skutek produkcyjny | Kierunek naprawy |
| --- | --- | --- | --- | --- | --- |
| I1 | `src/lib/pdf-processing/import-state.ts:75–82`, `src/lib/pdf-import-access.ts:75`, `src/lib/pdf-validation.ts:96–99` | flattened-response | critical | Awaria RPC lub brak oczekiwanego wyniku blokuje import. Kod zwraca 409 i omija logowanie ograniczone do 5xx. | Osobno obsłużyć oczekiwany konflikt. Nieoczekiwany błąd zwrócić jako 5xx i zapisać skorelowane zdarzenie. |
| I2 | `src/components/pdf-processing/RecipeImportPanel.tsx:47–62`, `src/lib/pdf-processing/client-import.ts:718–784`, `src/lib/pdf-processing/reader-core.ts:191–196` | coverage-gap | critical | Nieudane ładowanie czytnika lub awaria odczytu może zatrzymać import przed pierwszym żądaniem. Użytkownik widzi błąd, a Worker nie ma wywołania do znalezienia. Powiązana luka występuje przy utracie odpowiedzi podczas edycji lub usuwania, kiedy użytkownik widzi błąd mimo możliwego zapisu (`src/components/recipes/RecipeEditForm.tsx:112–133`, `src/components/recipes/RecipeDeleteAction.astro:32–45`). | Raportować ograniczony zestaw nieoczekiwanych awarii przeglądarki według etapu. Pomijać anulowanie, błędne dokumenty i dane wejściowe. Korelować próby mutacji z żądaniem. |
| I3 | `src/lib/pdf-validation.ts:152–166`, `src/lib/pdf-import-api.ts:50–53,63–68,95–105` | flattened-response | high | Błąd zapytania weryfikującego zapis daje 200 z `readBack: false`. UI pokazuje brak potwierdzenia, a log nie odróżnia awarii od faktycznego braku rekordów. | Zachować wynik wykonanej operacji. Raportować błąd weryfikacji osobno od rozbieżności odczytu. |
| I4 | `src/lib/pdf-processing/service.ts:178–181,227–229`, `src/lib/pdf-processing/persistence.ts:213` | swallowed | high | Po pierwotnym błędzie może też zawieść oznaczenie importu jako nieudanego. UI zgłasza błąd, operator widzi co najwyżej pierwotną przyczynę, a stan może pozostać nieterminalny do odzyskania lub wygaśnięcia. | Raportować błąd przejścia stanu osobno i korelować go z pierwotnym błędem. |

### Odczyt, edycja i usuwanie przepisów

| ID | Miejsce | Kategoria | Waga | Skutek produkcyjny | Kierunek naprawy |
| --- | --- | --- | --- | --- | --- |
| R1 | `src/lib/recipes/supabase-read.ts:16–25`, `src/lib/recipes/read.ts:288–300,315–318`, `src/pages/dashboard.astro:37–39`, `src/pages/dashboard/recipes/[id].astro:20–21`, `src/pages/dashboard/recipes/[id]/edit.astro:20–21` | flattened-response | high | Lista, szczegóły i formularz edycji renderują ogólny błąd 500. Status pozwala znaleźć żądanie, ale aplikacja nie emituje zdarzenia wskazującego błąd zapytania lub nieoczekiwany format danych. | Przenieść bezpieczny kod zależności i powód do miejsca obsługi błędu SSR. Emitować jedno zdarzenie na nieoczekiwany błąd. |

### Wspólna diagnostyka i infrastruktura

| ID | Miejsce | Kategoria | Waga | Skutek produkcyjny | Kierunek naprawy |
| --- | --- | --- | --- | --- | --- |
| P1 | `src/lib/recipes/supabase-write.ts:13–26,49–62`, `src/lib/recipes/api.ts:25–43`, `src/lib/pdf-processing/openai.ts:206–222`, `src/lib/pdf-security.ts:82–98` | identity-lost | high | Użytkownik dostaje ogólny błąd importu, edycji albo usunięcia. Status 5xx i zdarzenie są dostępne, ale awaria bazy, nieprawidłowa odpowiedź i wyjątek programistyczny mogą wyglądać tak samo. Część błędów AI traci status lub przyczynę przed logowaniem. | Przenosić przyczynę do miejsca raportowania. Emitować dozwoloną klasę i kod, status zależności, etap, korelację i bezpieczne ramki stosu. Wykluczyć surowe komunikaty, treści PDF i dane przepisu. |
| P2 | `src/lib/deployment-probe.ts:36–39,97–127,154–182` | identity-lost | medium | Sonda może zwrócić 503 albo ponowić dostawę. Zdarzenie zawiera identyfikator zadania i ogólny wynik, ale nie ujawnia, czy zawiódł zapis R2, wysłanie do kolejki, odczyt czy sprzątanie. Ponowienia emitują zwykły log. | Zachować obecne ponowienia, dodać bezpieczny etap i kod oraz poziom odpowiadający faktycznemu błędowi. |

## 6. Kolejność napraw

1. Rozróżnić błędy Supabase Auth w middleware i trasach konta. Sprawdzić przekierowanie przy braku sesji oraz sygnał infrastrukturalny przy awarii dostawcy. A1–A3.
2. Rozdzielić konflikt od awarii rezerwacji i dodać osobne sygnały nieudanej weryfikacji zapisu i zmiany stanu. I1, I3, I4.
3. Zachować bezpieczne przyczyny w adapterach przepisów i importu oraz rejestrować je raz przy obsłudze awarii. Uzupełnić etap sondy. R1, P1, P2.
4. Dodać ograniczoną diagnostykę awarii przeglądarki i korelację niejednoznacznych wyników zapisu. I2.

## 8. Metoda i ograniczenia

- Zakres wynika z `context/foundation/prd.md:49–109`, `context/foundation/roadmap.md:42–54` i `context/foundation/shape-notes.md:128–179`. Użytkownik potwierdził trzy obszary i dostęp do Workers Logs. Audyt nie dotyczył konkretnego incydentu.
- Trzech audytorów obszarowych przeszło przez UI, API i dostęp do danych. Audytor przekrojowy sprawdził granicę Astro i kolejkę. Ponownie sprawdzono ścieżki sesji, rezerwacji 409, weryfikacji zapisu 200 oraz mapowanie błędów SSR i mutacji. Zachowanie wyników Auth zweryfikowano również w zainstalowanym SDK.
- Przeszukanie aplikacji i workerów z pominięciem testów i deklaracji wykazało 17 instrukcji `catch` bez parametru, 0 pustych bloków bez parametru, 8 wywołań `.catch(`, 10 konstrukcji `throw new Error(` i 3 bezpośrednie wywołania `console.error`. Liczby obejmują także uzasadnioną obsługę błędów.
- Przed audytem w drzewie roboczym była zmiana w `AGENTS.md`. To pierwszy raport. Wszystkie ustalenia są statyczne. Nie wykonywano prób z wstrzyknięciem awarii ani sprawdzenia alertów w panelu produkcyjnym.
