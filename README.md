# Land Finder — działki i domy w okolicy

Osobista aplikacja, która zbiera oferty sprzedaży **działek i domów** z OLX i Otodom w zadanym promieniu
(domyślnie Wieliczka, 15 km), **usuwa duplikaty**, pokazuje je **na mapie** z filtrami, pozwala **ukrywać**
nieinteresujące oferty i **powiadamia na Telegramie** o nowych. Każde ogłoszenie ma zapisany link do źródła —
przycisk „Otwórz ofertę” jest na liście, w popupie na mapie i w powiadomieniu.

Stack: Vite + React 19 + Tailwind 4 + Leaflet (statyczny SPA) · Vercel Functions (Hono) · Postgres (Neon lub
Supabase) przez Drizzle ORM · PGlite do lokalnego startu i testów. Kod po angielsku, UI po polsku.

## Szybki start (lokalnie, bez żadnych kont)

```bash
pnpm install
pnpm db:migrate            # tworzy lokalną bazę PGlite w .data/dev (DATABASE_URL domyślnie pglite://.data/dev)
pnpm dev                   # http://localhost:5173 — Vite, a /api/* obsługuje ta sama aplikacja Hono co na produkcji
```

W aplikacji: **Pobieranie → „Pobierz nowe oferty”**. Pierwsze pełne zasilenie lepiej zrobić z terminala
(bez limitów czasu, z domowego IP):

```bash
pnpm worker --mode backfill
```

> PGlite jest bazą jednoprocesową: nie uruchamiaj `pnpm worker` równolegle z `pnpm dev` na tej samej bazie
> plikowej. Z Supabase (poniżej) ten problem nie występuje.

## Produkcja: Postgres + Vercel

1. **Baza** — Postgres z poolerem połączeń.
   - Neon: adres z włączonym *Connection pooling* (host z `-pooler`) → `DATABASE_URL`; adres migracji jest z niego
     wyliczany (host bez `-pooler`), więc `DATABASE_URL_MIGRATIONS` można pominąć.
   - Supabase: *Project settings → Database → Connection string* → *Transaction pooler* (port **6543**) →
     `DATABASE_URL`, *Session pooler* (port **5432**) → `DATABASE_URL_MIGRATIONS`. Bezpośredni host
     `db.<ref>.supabase.co` jest tylko IPv6 — z funkcji Vercela trzeba używać poolera.
2. Lokalnie: `cp .env.example .env`, wklej oba adresy, `pnpm db:migrate`, `pnpm worker --mode backfill`.
3. **Telegram** — u [@BotFather](https://t.me/BotFather) `/newbot` → token. Napisz coś do bota, potem otwórz
   `https://api.telegram.org/bot<TOKEN>/getUpdates` i odczytaj `message.chat.id`. Ustaw `TELEGRAM_BOT_TOKEN`
   i `TELEGRAM_CHAT_ID`. W aplikacji *Ustawienia → Wyślij test*.
4. **Vercel** (plan Hobby, 0 zł) — konfiguracja hostingu jest w `vercel.json`; to, co trzeba wyklikać ręcznie,
   opisuje sekcja [Vercel setup](#vercel-setup) poniżej.
5. Po pierwszym deployu sprawdź `GET /api/health` i w logach funkcji, czy OLX odpowiada 200 z IP Vercela.
   Jeśli 403: ustaw `OLX_PROXY_URL` **albo** `WORKER_SOURCES=otodom` na Vercelu i pobieraj OLX lokalnie
   (`WORKER_SOURCES=olx pnpm worker --mode incremental`) na tę samą bazę.
6. Harmonogram: `GET /api/tick` wywołuje co 10 min zewnętrzny pinger (cron-job.org), bo cron Vercela na planie
   Hobby działa najwyżej raz dziennie (jest ustawiony w `vercel.json` jako zabezpieczenie). Faktyczne pobieranie
   włączasz w *Ustawienia → Automatyczne pobieranie* (interwał, godziny aktywne). Przy wyłączonym automacie tick
   nic nie robi — zakolejkowane zadania dokańcza kolejne kliknięcie w aplikacji albo `pnpm worker`. Lokalnie
   odpowiednikiem ticku jest `pnpm worker --mode incremental`.

## Vercel setup

Jednorazowa konfiguracja po stronie właściciela (konta i sekrety). Reszta — build, funkcje, nagłówki, przepisania
ścieżek, region `iad1`, limit 300 s, dzienny cron — jest w `vercel.json`.

1. **Import repozytorium**: vercel.com → *Add New… → Project* → wskaż repozytorium z GitHuba. Preset *Vite*,
   komenda builda (`pnpm db:migrate && pnpm build`) i katalog `dist` wczytają się z `vercel.json`, Node 22 z
   `package.json` — niczego nie nadpisuj. Zmienne z punktu 2 wpisz **przed** kliknięciem *Deploy*: import od razu
   buduje gałąź główną jako produkcję, a build uruchamia migracje na `DATABASE_URL_MIGRATIONS`.
2. **Zmienne środowiskowe** (*Settings → Environment Variables*, środowiska Production i Preview):

   | Zmienna | Wartość |
   |---|---|
   | `DATABASE_URL` | adres bazy przez pooler (funkcje) |
   | `DATABASE_URL_MIGRATIONS` | adres bezpośredni do migracji w trakcie builda (Neon/Supabase: można pominąć, jest wyliczany) |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | jak lokalnie |
   | `APP_SECRET` | hasło do operacji zapisu w aplikacji |
   | `CRON_SECRET` | losowy ciąg, same litery i cyfry, np. `openssl rand -hex 32` |
   | `SCRAPE_TICK_BUDGET_MS` | `240000` |

   Opcjonalnie `OLX_PROXY_URL` i `WORKER_SOURCES`. Na tej samej stronie zostaw zaznaczone *Enable access to System
   Environment Variables*: aplikacja rozpoznaje po nich Vercela (`VERCEL`), a linki w powiadomieniach biorą z nich
   domenę produkcyjną, więc `APP_BASE_URL` nie jest potrzebny. Deploy preview bez `DATABASE_URL` się nie zbuduje
   (migracje nie mają bazy), a z nim pracuje na tej samej bazie co produkcja i jego build też ją migruje.
3. **Logowanie Vercela (Deployment Protection)** — domena projektu może być za logowaniem Vercela także na
   produkcji: zapytanie bez sesji dostaje wtedy `302` na `vercel.com/sso-api`, również `/api/health` i `/api/tick`.
   Sprawdź: `curl -i https://<domena>/api/health`. Przy `302` zewnętrzny pinger nie dotrze do ticka, więc wybierz
   jedno:
   - **zostaw ochronę** (oferty widzisz tylko Ty, po zalogowaniu do Vercela) i utwórz sekret w *Settings →
     Deployment Protection → Protection Bypass for Automation*. Każde zautomatyzowane wywołanie dostaje wtedy
     dodatkowy nagłówek `x-vercel-protection-bypass: <sekret>` (albo parametr URL o tej samej nazwie). Jeśli po
     utworzeniu albo zmianie sekretu nadal wraca `302`, zrób nowy deploy;
   - **albo wyłącz** *Vercel Authentication* w tym samym miejscu — wtedy każdy, kto zna adres, zobaczy oferty
     (operacje zapisu nadal chroni `APP_SECRET`).
4. **Sprawdzenie** (podstaw domenę projektu; przy włączonej ochronie dodaj do każdego wywołania
   `-H "x-vercel-protection-bypass: <sekret>"`):

   ```bash
   curl https://<domena>/api/health
   curl -i https://<domena>/api/tick                                          # 401
   curl -i -H "Authorization: Bearer <CRON_SECRET>" https://<domena>/api/tick  # 202
   ```

   Po odpowiedzi 202 tick pracuje dalej w tle do `SCRAPE_TICK_BUDGET_MS`; przy włączonym automatycznym pobieraniu
   przebieg pojawia się w zakładce „Pobieranie”.
5. **cron-job.org** — nowe zadanie: URL `https://<domena>/api/tick`, co 10 minut, metoda GET, w *Advanced →
   Headers* nagłówek `Authorization: Bearer <CRON_SECRET>`, a przy włączonej ochronie z punktu 3 także
   `x-vercel-protection-bypass: <sekret>`. Endpoint odpowiada od razu, więc limit 30 s pingera nie przeszkadza;
   w historii zadania powinno być `202` (`302` oznacza, że pinger trafił na logowanie Vercela). Deploye preview są
   zawsze za logowaniem Vercela — otwieraj je w przeglądarce zalogowanej do Vercela.
6. **Cron Vercela** (`vercel.json`, raz dziennie ok. 10:00 UTC) sam wysyła ten sam `CRON_SECRET` i działa tylko
   na produkcji. Po zmianie `CRON_SECRET` zrób nowy deploy i popraw nagłówek w cron-job.org.
7. Gdy wszystko działa, wyłącz stronę na Netlify.

Funkcje: `api/index.mjs` i `api/tick.mjs` to tylko wejścia dla Vercela; właściwy kod
(`server/functions/*.ts`) pakuje `pnpm build:functions` (esbuild → `api/_build/`), które Vercel uruchamia sam
jako skrypt `vercel-build` przed zbudowaniem każdej funkcji. Deploy — także produkcyjny — nic nie kosztuje, ale
uruchamia migracje, więc zmiany schematu sprawdzaj najpierw lokalnie.

## Jak to działa

- **Kolejka zadań w Postgresie + worker z budżetem czasu** (`server/jobs`). Każde wywołanie (porcja z UI, tick
  harmonogramu, lokalny CLI) przetwarza zadania przez ≤ `SCRAPE_STEP_BUDGET_MS` i zapisuje kursor, więc praca
  jest wznawialna i mieści się w limicie czasu funkcji. Tick harmonogramu ma własny, dłuższy budżet
  `SCRAPE_TICK_BUDGET_MS` (na Vercelu 240 s z limitu 300 s). Jedna blokada (`worker_lease`) — jeden worker naraz.
- **Źródła** (`server/sources`): OLX przez publiczne JSON API (kategorie 24 = działki, 18 = domy; ≥2 s odstępu,
  ≤20 żądań/10 min, backoff po 403). Żądania do OLX idą przez klienta z odciskiem przeglądarki (`got-scraping`,
  nagłówki i TLS jak Chrome), bo CloudFront OLX po serii żądań odrzuca zwykły `fetch` z Node z danego IP, a taki
  klient nadal przechodzi; `OLX_CLIENT=fetch` przywraca zwykły `fetch`. Otodom przez JSON osadzony w stronach
  (`__NEXT_DATA__` / `_next/data`), współrzędne z strony oferty (1 żądanie na nową ofertę, cache w bazie).
- **Obszar poszukiwań** to prostokąt rysowany na mapie w ustawieniach (`settings.area`). Z niego wynika wszystko inne:
  portale z promieniem (OLX, Otodom, Nieruchomosci-online, Domiporta) dostają okrąg obejmujący prostokąt (środek +
  półprzekątna), portale bez promienia (Gratka, Morizon, Adresowo) listę gmin, które prostokąt obejmuje (granice gmin
  z OpenStreetMap w `public/data/gminy.json`, `pnpm gminy:fetch`; slugi generowane z nazw: `gmina-wieliczka`,
  `wielicki/gmina-wieliczka`, `krakow`), a ogłoszenia ze współrzędnymi spoza prostokąta są odrzucane przy pobieraniu
  (z marginesem 1 km / promieniem przybliżenia) lub usuwane po enrich; przycisk „Usuń N ogłoszeń spoza obszaru”
  czyści dane pobrane przed zmianą obszaru. Ustawienia zapytań portali są w całości pochodne i przeliczane przy
  zapisie (`deriveSettingsFromArea`): miasto OLX (id rozwiązywane z nazwy gminy w środku obszaru), ścieżka Otodom
  `malopolskie/<powiat>/<gmina>`, miejscowość Nieruchomosci-online i Domiporty, listy gmin pozostałych; w ustawieniach
  portale tylko się włącza i wyłącza. Pierwsza strona każdego zapytania zapisuje liczbę wyników portalu
  (`source_state.meta.totals`), a zakładka „Pobieranie” pokazuje pokrycie „mamy X z Y” per portal i rodzaj.
  Przebiegi przyrostowe kończą się dopiero po dwóch kolejnych stronach bez nowych ogłoszeń (promowane i odświeżane
  oferty psują kolejność).
- **Pozostałe portale** (`server/sources/<portal>`, ustawienia w zakładce „Ustawienia”, każdy z przełącznikiem):
  - **Nieruchomosci-online** — wyszukiwanie `szukaj.html?3,<dzialka|dom>,sprzedaz,,<Miejscowość:id>,,,<promień>`;
    dane z osadzonego `tilesData` (współrzędne z flagą dokładności) i JSON-LD (powierzchnia); bez kroku enrich.
    Promień liczony od miejscowości, więc część ofert leży dalej niż zadany promień.
  - **Gratka** i **Morizon** — ten sam system (Grupa Morizon-Gratka, wspólne wewnętrzne id ofert), dane z
    `__NUXT_DATA__` (format devalue, dekoder w `server/sources/nuxt.ts`); portal nie obsługuje promienia — lokalizacja
    to powiat/gmina/miasto z adresu (`powiat-wielicki`, `wielicki/gmina-wieliczka`, kilka po przecinku); współrzędne
    (przybliżone, geokodowanie miejscowości) ze strony oferty. Morizon jest domyślnie wyłączony, bo dubluje Gratkę.
  - **Domiporta** — HTML + JSON-LD listy (`?Distance=<km>` działa dla dowolnej liczby), dokładne współrzędne ze
    strony oferty (`itemOffered.geo`).
  - **Adresowo** — oferty prywatne i agencyjne, czysty HTML (karty `[data-offer-card]`), stronicowanie przez
    `<link rel="next">`; lokalizacja to slug z adresu (`powiat-wielicki`, `wieliczka-1` — bez przyrostka portal
    zwraca pusty widok), promień `g<km>` tylko dla miejscowości; współrzędne (przybliżone, ~1 km) i data dodania
    (względna) ze strony oferty.
  Wszystkie korzystają ze zwykłego `fetch` z nagłówkami przeglądarki, limitów ≤ 2 s między żądaniami i tych samych
  kursorów co OLX/Otodom. `pnpm fixtures:record [portale]` nagrywa i przycina prawdziwe odpowiedzi do
  `tests/fixtures/<portal>` (`scripts/lib/trim-fixtures.ts`).
- **Deduplikacja** (`server/dedup`): ogłoszenia → nieruchomości; reguły na współrzędnych (dokładne/przybliżone),
  powierzchni, cenie, podobieństwie tytułu i sprzedawcy. Między portalami dodatkowo: klucze tożsamości ogłoszenia
  (`attributes.dedupKeys`: wspólne id Gratka/Morizon, numery referencyjne agencji z Otodom i Domiporty), nazwa agencji
  porównywana po słowach kluczowych („Bracia Sadurscy – Oddział I” = „Bracia Sadurscy Nieruchomości”), ten sam punkt
  z identyczną ceną i powierzchnią (portale generują własne tytuły), dwie „dokładne” pinezki do 1 km z mocnym
  dowodem oraz luźniejsza tolerancja powierzchni domów (użytkowa vs całkowita) przy tym samym sprzedawcy/tytule.
  `pnpm dedup:report` pokazuje statystyki scaleń i pary nie scalone mimo podobieństwa; `pnpm dedup:reassign`
  przelicza przypisania po zmianie reguł (lokalnie przy zatrzymanym `pnpm dev`; produkcja: `--database-url`).
  Ręcznie: „To nie ta sama oferta” (trwałe wykluczenie) oraz „Scal”.
- **Powiadomienia** (`server/notify`): po zakończeniu przebiegu, paczki po 10, tylko oferty spełniające kryteria
  alertu; pełne zasilenie (`backfill`) nie wysyła powiadomień.
- **Zakładka „Oferty”**: surowa tabela wszystkich ogłoszeń z bazy (`GET /api/listings`) z wyszukiwaniem, filtrami
  źródła/rodzaju/statusu/ignorowania, sortowaniem po kolumnach, stronicowaniem, linkiem do ogłoszenia i do nieruchomości
  na mapie oraz eksportem bieżącej strony do CSV.
- **Ignorowanie ogłoszeń**: kolumna `listings.ignored` (`POST /api/listings/:id/ignore`), przełączana w tabeli ofert
  i w szczegółach nieruchomości. Ignorowane ogłoszenie nie liczy się do danych nieruchomości; gdy wszystkie jej
  ogłoszenia są ignorowane, nieruchomość ma `ignored = true` i znika z mapy oraz powiadomień — pokazuje ją dopiero
  przełącznik „Pokaż ignorowane ogłoszenia” (domyślnie wyłączony). To uzupełnienie „Ukryj”, które działa na całą
  nieruchomość. Z popupu markera i ze szczegółów można zignorować wszystkie ogłoszenia nieruchomości naraz
  (`POST /api/properties/:id/ignore`).
- **Ulubione**: kolumna `properties.favorite` (`POST /api/properties/:id/favorite`), gwiazdka w popupie markera, na
  karcie i w szczegółach; markery ulubionych mają złotą obwódkę. Przełącznik „Tylko ulubione” (domyślnie wyłączony,
  parametr `favorites=only`) zawęża mapę i listę do ulubionych. Przy scalaniu nieruchomości flaga jest zachowywana.
- **Planowana S7 Kraków–Myślenice**: nakładka na mapie z sześcioma wariantami trasy (A–F) ze Studium
  techniczno-ekonomiczno-środowiskowego GDDKiA (2025). Dane to statyczne pliki `public/data/s7/<wariant>.geojson`
  pobrane skryptem `pnpm s7:fetch` z oficjalnych map wariantów (`https://wariant-w<x>.s7-krakow-myslenice-stes.pl/`,
  warstwy qgis2web: oś S7 i odcinki w tunelu, oś BDI, estakady/mosty, tunele, węzły z nazwami, zakres robót,
  kilometraż). Linie mają kolory wariantów jak na mapach GDDKiA; po zbliżeniu (zoom ≥ 13) pojawiają się estakady,
  tunele, węzły i zakres robót. Węzły to klikalne kółka na trasie — kliknięcie pokazuje lub chowa nazwę węzła.
  Przyciski A–F w panelu filtrów włączają warianty
  (parametr `s7=A,C` albo `s7=none`), a filtr „S7” (`s7f=near:500` / `s7f=far:1000`) zawęża oferty do położonych
  blisko lub z dala od osi najbliższego włączonego wariantu. Odległość do osi każdego wariantu liczona jest w
  przeglądarce (`shared/s7.ts`); karta pokazuje najbliższy wariant (plakietka do 150 m = „na trasie”, do 500 m =
  „w pobliżu”), popup i szczegóły — wszystkie warianty.

## Okazje

Po każdym zakończonym przebiegu każda działka dostaje **ocenę okazji 0–100**: cena za m² wobec mediany podobnych ofert
w okolicy (ten sam rodzaj działki, powierzchnia od połowy do dwukrotności, promień 3 → 6 → 10 km, min. 8 ofert).
50 = mediana, każdy procent poniżej to punkt więcej (przy medianie z promienia 6 i 10 km różnica liczy się słabiej:
×0,75 i ×0,5); kilka punktów dodają obniżka ceny, oferta prywatna, media, MPZP/WZ,
a odejmują czerwone flagi z opisu (udział, służebność, teren zalewowy, brak dojazdu…). Cena poniżej 30 % mediany jest
oznaczana jako podejrzana zamiast wygrywać ranking.

- **Ceny transakcyjne (RCN):** jeśli w okolicy jest co najmniej 5 sprzedaży działek pod zabudowę jednorodzinną z ostatnich
  24 miesięcy, ocena pokazuje też porównanie z medianą cen z aktów notarialnych.
- **Alerty na Telegramie:** osobna wiadomość 🔥 dla nowej działki budowlanej z oceną powyżej progu z ustawień (i ponownie po
  kolejnej obniżce) oraz 📉 dla każdej obniżki ceny ulubionej oferty. Zbiorczą wiadomość „nowe oferty” można wyłączyć.
- **W aplikacji:** odznaka na karcie, sortowanie „Najlepsze okazje”, filtr minimalnej oceny i uzasadnienie w szczegółach.

## Skrypty

| Komenda | Opis |
|---|---|
| `pnpm dev` | Vite + API (Hono) w tym samym procesie |
| `pnpm build` / `pnpm typecheck` / `pnpm test` | build SPA, TypeScript, vitest (PGlite w pamięci) |
| `pnpm build:functions` | pakuje funkcje Vercela (`server/functions/*.ts`) do `api/_build/`; na Vercelu uruchamiane jako `vercel-build` |
| `pnpm db:generate` / `pnpm db:migrate [--database-url …]` / `pnpm db:studio` | migracje Drizzle (bez flagi: `DATABASE_URL_MIGRATIONS`, potem `DATABASE_URL`) |
| `pnpm worker [--mode incremental\|backfill\|sweep] [--sources olx,otodom] [--database-url …]` | lokalny worker; bez `--mode` tylko dokańcza zakolejkowane zadania; `--sources` wybiera portale, które dostają nowe zadania (przy trwającym przebiegu tego samego trybu dołącza je do niego), a kolejka jest zawsze opróżniana w całości |
| `pnpm fixtures:record [olx,otodom,domiporta,adresowo,gratka,morizon,nieruchomosci_online]` | nagrywa i przycina prawdziwe odpowiedzi portali jako fixture'y testów |
| `pnpm s7:fetch` | pobiera warianty planowanej S7 z map GDDKiA do `public/data/s7/*.geojson` |
| `pnpm gminy:fetch` | pobiera granice gmin wokół Wieliczki z OpenStreetMap do `shared/data/gminy.json` |
| `pnpm rcn:fetch [--database-url …]` | pobiera ceny transakcyjne działek z Rejestru Cen Nieruchomości (geoportal.gov.pl) dla obszaru z ustawień i przelicza oceny okazji; tick robi to sam raz w tygodniu |
| `pnpm dedup:report` / `pnpm dedup:reassign [--database-url …]` | statystyki duplikatów między portalami / ponowne scalanie po zmianie reguł |

## Zmienne środowiskowe

Patrz `.env.example`. Najważniejsze: `DATABASE_URL`, `DATABASE_URL_MIGRATIONS`, `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_CHAT_ID`, `APP_BASE_URL`, opcjonalnie `OLX_PROXY_URL`, `WORKER_SOURCES`, `APP_SECRET`
(nagłówek `X-App-Secret` wymagany dla operacji zapisu; aplikacja pyta o nie przy pierwszym zapisie i zapamiętuje w
przeglądarce), `CRON_SECRET` (sekret wywołań `GET /api/tick`; bez niego endpoint odrzuca wszystko),
`SCRAPE_STEP_BUDGET_MS` (8000; budżet jednej porcji z UI) i `SCRAPE_TICK_BUDGET_MS` (budżet ticku harmonogramu,
domyślnie tyle samo co krok; na Vercelu 240000).
