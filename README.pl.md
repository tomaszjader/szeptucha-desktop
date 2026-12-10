# Szeptucha Desktop

[English version (Wersja angielska)](README.md) | [Deutsche Version (Wersja niemiecka)](README.de.md)

Szeptucha to aplikacja desktopowa dla Windows, która zamienia nagrania z mikrofonu w notatki i poprawia zaznaczony tekst z pomocą AI. Może transkrybować dźwięk lokalnie, bez klucza API, albo korzystać z OpenAI lub Google Gemini. Działa w tle, udostępnia globalne skróty klawiaturowe i zapisuje każdą transkrypcję na dysku.

Aktualna wersja: **0.1.0**.

## Funkcje

- nagrywanie dźwięku z poziomu aplikacji, zasobnika systemowego lub globalnego skrótu,
- lokalna transkrypcja przez Whisper Tiny (`onnx-community/whisper-tiny`),
- transkrypcja w chmurze przez OpenAI lub Google Gemini,
- automatyczny fallback do lokalnego Whispera, gdy nie podano klucza API,
- automatyczny zapis notatek jako Markdown (`.md`), zwykły tekst (`.txt`) lub JSON (`.json`),
- wklejanie gotowej transkrypcji do aktywnej aplikacji, jeśli nagrywanie rozpoczęto globalnym skrótem,
- korekta zaznaczonego tekstu w dowolnej aplikacji przez OpenAI lub Gemini,
- pływający wskaźnik aktywnego nagrywania, wyświetlany na monitorze z kursorem,
- jasny i ciemny motyw, dobierany początkowo do ustawień systemu,
- praca w tle przez ikonę w zasobniku systemowym,
- opcjonalne uruchamianie razem z systemem Windows.
- lokalny OCR zaznaczonego fragmentu ekranu przez Tesseract.js (polski i angielski), z kopiowaniem wyniku do schowka, historią oraz obsługą wielu monitorów.

### Historia notatek i kosz

Usuwanie notatki z historii przenosi jej plik do kosza systemowego. Aby ją odzyskać, otwórz Kosz w Windows i wybierz „Przywróć”. Jeśli przeniesienie do kosza się nie powiedzie, aplikacja zgłosi błąd bez próby trwałego usunięcia pliku.

## Jak korzystać

### Nagrywanie i transkrypcja

1. Kliknij mikrofon w aplikacji albo użyj skrótu `Ctrl+Shift+R`.
2. Nagraj notatkę. Podczas nagrywania u dołu ekranu pojawi się pływający wskaźnik.
3. Kliknij ponownie mikrofon albo ponownie użyj skrótu, aby zakończyć nagrywanie.
4. Transkrypcja zostanie zapisana w wybranym folderze.

Szeptucha automatycznie wkleja transkrypcję z globalnego skrótu, gdy przy wklejaniu aktywne jest okno, w którym rozpoczęto nagranie. Jeśli aktywne jest inne okno, Szeptucha pokazuje wynik z przyciskiem „Kopiuj tekst”. Ta sama kontrola okna działa przy korekcie tekstu. Nagranie uruchomione przyciskiem w aplikacji lub z menu zasobnika jest tylko zapisywane do pliku.

Domyślny skrót nagrywania: `Ctrl+Shift+R`.

### Korekta zaznaczonego tekstu

1. Wybierz OpenAI albo Gemini i zapisz właściwy klucz API.
2. Zaznacz tekst w dowolnej aplikacji.
3. Naciśnij `Ctrl+Q` albo kliknij „Popraw zaznaczony tekst”.

Szeptucha kopiuje zaznaczenie, poprawia literówki, ortografię, interpunkcję i oczywiste błędy gramatyczne, a następnie wkleja wynik. Ta funkcja nie jest dostępna w pełni lokalnie i wymaga klucza API.

Domyślny skrót korekty: `Ctrl+Q`.

### Praca w tle

Zamknięcie głównego okna ukrywa aplikację zamiast ją wyłączać. Z menu ikony w zasobniku można otworzyć okno, rozpocząć lub zakończyć nagrywanie oraz całkowicie zamknąć Szeptuchę. Dwukrotne kliknięcie ikony ponownie otwiera okno.

### Tekst z ekranu (OCR)

Kliknij **Tekst z ekranu (OCR)** w nawigacji Szeptuchy albo wybierz **Otwórz OCR** z menu zasobnika. Naciśnij `Win+Shift+Q` lub kliknij przycisk zaznaczania w oknie OCR, a następnie przeciągnij myszą po tekście na jednym monitorze. Wynik zostanie skopiowany do schowka, jeśli włączono automatyczne kopiowanie. `Esc`, prawy przycisk myszy lub ponowne użycie skrótu anuluje zaznaczanie.

OCR działa lokalnie na urządzeniu i rozpoznaje polski oraz angielski. W oknie OCR można włączyć historię odczytów, jej zapis między uruchomieniami, porządkowanie tekstu i automatyczne kopiowanie. Ustawienia OCR są niezależne od ustawień transkrypcji.

## Silniki transkrypcji

| Silnik | Model domyślny | Klucz API | Przetwarzanie |
| --- | --- | --- | --- |
| Lokalny Whisper | `onnx-community/whisper-tiny` | nie | na komputerze użytkownika |
| OpenAI | `gpt-4o-mini-transcribe` | tak | w API OpenAI |
| Google Gemini | `gemini-3.6-flash` | tak | w API Google |

Model lokalny jest pobierany przy pierwszym użyciu, dlatego pierwsza transkrypcja może potrwać dłużej. Jeśli dla OpenAI lub Gemini nie zapisano klucza API, nagranie zostanie automatycznie przetworzone lokalnie.

Korekta tekstu korzysta z `gpt-4o-mini` dla OpenAI albo z wybranego modelu Gemini.

## Ustawienia

W aplikacji można skonfigurować:

- silnik transkrypcji: lokalny Whisper, OpenAI albo Gemini,
- klucz API dla usług chmurowych,
- format zapisywanych notatek,
- źródła automatycznego zapisu: interfejs graficzny i skrót klawiszowy (domyślnie oba),
- folder docelowy,
- skrót nagrywania,
- skrót korekty tekstu,
- uruchamianie wraz z systemem Windows,
- jasny lub ciemny motyw.

Domyślnym miejscem zapisu jest folder `Szeptucha` w katalogu Dokumenty użytkownika. Pliki otrzymują nazwę `notatka-<data-i-czas>.<format>`.

Ustawienia są przechowywane w pliku `settings.json` w katalogu danych aplikacji Electron. Wybrany motyw jest zapisywany osobno w lokalnej pamięci interfejsu.

## Wymagania

- Windows,
- dostęp do mikrofonu,
- Node.js i npm — tylko do uruchamiania projektu ze źródeł,
- klucz API OpenAI albo Google Gemini — tylko do transkrypcji chmurowej i korekty tekstu.
- dostęp do ekranu dla OCR; modele językowe Tesseracta są dołączone do aplikacji.

## Instalacja i rozwój

Zainstaluj zależności:

```powershell
npm install
```

Uruchom aplikację w trybie developerskim:

```powershell
npm run dev
```

Polecenie uruchamia serwer Vite pod adresem `http://localhost:5173` i aplikację Electron.

Uruchom wcześniej zbudowaną aplikację bez serwera developerskiego:

```powershell
npm start
```

Testy OCR: `npm test` uruchamia testy jednostkowe, a `npm run test:e2e:ocr` sprawdza aplikację na widocznym, odblokowanym pulpicie (skrót globalny, zaznaczanie i schowek).

## Budowanie

Pełny build aplikacji i instalatora Windows:

```powershell
npm run build
```

Skrypt wykonuje kontrolę TypeScript, buduje frontend do `dist` i tworzy instalator NSIS w folderze `release`. Plik instalatora ma nazwę `Szeptucha-Setup-<wersja>.exe` i pozwala wybrać katalog instalacji; tworzy też skróty na pulpicie i w menu Start.

Build samego frontendu:

```powershell
npm run build:web
```

## Struktura projektu

```text
.
|-- assets/             # ikony aplikacji i instalatora
|-- electron/
|   |-- main.cjs        # okna, tray, skróty, API, schowek i zapis plików
|   |-- ocr/            # lokalny OCR, przechwytywanie ekranu i okno wyników
|   `-- preload.cjs     # nagrywanie, lokalny Whisper i bezpieczny most IPC
|-- src/
|   |-- main.tsx        # interfejs React i ustawienia
|   |-- styles.css      # style oraz jasny i ciemny motyw
|   `-- vite-env.d.ts   # typy API udostępnianego przez preload
|-- index.html          # punkt wejścia Vite
|-- package.json        # skrypty, zależności i konfiguracja electron-builder
|-- tsconfig.json       # konfiguracja TypeScript
`-- vite.config.ts      # konfiguracja Vite
```

## Prywatność

- klucz API i ustawienia są przechowywane lokalnie na komputerze,
- lokalny Whisper nie wysyła nagrania do zewnętrznego API,
- przy korzystaniu z OpenAI lub Gemini nagranie albo tekst trafia do wybranego dostawcy w celu przetworzenia,
- transkrypcje są zapisywane lokalnie w skonfigurowanym folderze.
- obrazy ekranu są przetwarzane lokalnie w pamięci; nie są zapisywane ani wysyłane do API. Historia OCR jest domyślnie tylko w pamięci, z opcją lokalnego zapisu.

## Licencja

Ten projekt jest udostępniany na licencji MIT. Szczegółowe warunki znajdują się w pliku [LICENSE](LICENSE).

## Odzyskiwanie nagrań

Szeptucha zapisuje lokalną kopię roboczą w trakcie nagrywania i przed transkrypcją. Po nieoczekiwanym zamknięciu aplikacja przy następnym uruchomieniu proponuje przepisanie, eksport lub odrzucenie ostatnio zapisanego audio. Nie wysyła odzyskanego nagrania automatycznie do API. Kopia jest usuwana po zakończeniu operacji lub potwierdzonym odrzuceniu. Błąd dysku wyświetla ostrzeżenie, by wyeksportować audio przed zamknięciem. Awaria może spowodować utratę ostatniego, jeszcze niezapisanego fragmentu.

## Utrzymanie zależności

Dependabot co tydzień sprawdza paczki npm i GitHub Actions oraz tworzy PR-y z aktualizacjami. Wersje minor i patch są grupowane, a major pozostają osobno do przeglądu. Workflow Dependency security audytuje zapisany lockfile przy PR-ach, zmianach na `main`, co tydzień i na ręczne żądanie. Podatności wysokie i krytyczne kończą audyt błędem; pozostałe są widoczne w raporcie. Aktualizacje należy przejrzeć i scalić po przejściu CI.
