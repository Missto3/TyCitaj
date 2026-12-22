# TyCitaj

Súkromná knižnica na sledovanie papierových kníh a e-kníh pre web a Android. Aplikácia je v slovenčine a angličtine, ponúka pomocné vyhľadávanie v Google Books a Open Library a vie načítať údaje priamo z odkazu na knihu v Martinuse.

## Spustenie cez Docker

Skopírujte `.env.example` do `.env` a doplňte údaje Google OAuth podľa časti **Prihlásenie cez Google**. Bez nich aplikácia zobrazí prihlasovaciu obrazovku a API knižnice zostane uzamknuté.

```sh
docker compose up -d --build
```

Otvorte `http://IP_ADRESA_SERVERA:3000`. Aplikácia nepoužíva SQL databázu; každá schválená e-mailová adresa má vlastný JSON súbor v `./data/users/<hash-email>/library.json`, vrátane čítacích záznamov a pokroku. Docker zachová súbory cez mapovanie `./data:/app/data`.

Pri prvej návšteve sa existujúci spoločný `./data/library.json` skopíruje do knižnice prvého e-mailu v `GOOGLE_ALLOWED_EMAIL`; pôvodný súbor zostane nedotknutý. Ostatné účty začnú s prázdnou knižnicou. Pred každou ďalšou zmenou vlastného súboru server vytvorí časovú zálohu vedľa neho.

## Lokálny vývoj

Vyžaduje Node.js 24 alebo novší (Docker beží na Node.js 24).

```sh
npm install
npm start
```

Testy spustíš príkazom `npm test`. Ak chýbajú balíky `@capacitor`, spusti `npm ci`. Klikacie testy rozhrania (Playwright, v nainštalovanom Chrome, nad ukážkou bez prihlásenia) spustíš príkazom `npm run test:ui`.

Premenné prostredia: `PORT` (predvolene `3000`), `DATA_FILE` (predvolene `./data/library.json`, používa sa aj ako zdroj pri migrácii starej knižnice) a nastavenia Google OAuth uvedené nižšie.

## Prihlásenie cez Google

1. V Google Cloud Console vytvor OAuth klienta typu **Web application** a nakonfiguruj obrazovku súhlasu.
2. Pridaj presnú hodnotu `APP_BASE_URL` medzi autorizované originy, napríklad `http://localhost:3000`.
3. Pridaj callback adresu `${APP_BASE_URL}/auth/google/callback` medzi autorizované redirect URI, napríklad `http://localhost:3000/auth/google/callback`.
4. V `.env` nastav `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_BASE_URL` a `GOOGLE_ALLOWED_EMAIL` na Gmail účty, ktorým povoľuješ prístup. Viac adries oddeľ čiarkou, napríklad `prvy@gmail.com,druhy@gmail.com`.
5. Reštartuj aplikáciu (`docker compose up -d --build`).

Na lokálnom počítači funguje OAuth cez `http://localhost`. Pri prístupe z telefónu alebo cez internet použi HTTPS adresu (napríklad Cloudflare Tunnel) a tú istú adresu nastav ako `APP_BASE_URL` aj v Google Cloud Console. Nepoužívaj HTTP LAN IP pre Google callback. Súbor `.env` obsahuje tajný kľúč a nesmie sa zdieľať ani commitovať.

Prihlásenie povoľuje iba overené e-mailové adresy uvedené v `GOOGLE_ALLOWED_EMAIL`; viac adries oddeľ čiarkou. Po zmene `.env` reštartuj aplikáciu. Knihu smie na Martinuse a Databáze knih vyhľadať každý prihlásený účet (bežný účet do denného limitu; obálku potom dáva náš server). Názov zdroja, odkaz naň, jeho hodnotenie, Goodreads a načítanie z ľubovoľného odkazu mimo Google Books a Martinusu vidia a môžu používať len účty v `BRAND_SOURCES_EMAIL` (čiarkou oddelené; bez nastavenia iba prvý účet z `GOOGLE_ALLOWED_EMAIL`). Google Books bez kľúča zdieľa denný limit so všetkými aplikáciami a často vracia HTTP 429; nastav preto `GOOGLE_BOOKS_API_KEY` (Google Cloud Console → zapnúť „Books API“ → Credentials → API key, odporúčané obmedziť len na Books API). Vyhľadávanie v Google Books ide cez server, kľúč sa do prehliadača nedostane.

Hľadanie podľa ISBN ide v poradí: vlastná knižnica (kniha, ktorú už máš, sa rovno otvorí), spoločný katalóg TyCitaj na serveri, až potom Google Books a Open Library. Katalóg je súbor `catalog.json` vedľa knižníc v dátovom priečinku. Pri štarte servera sa doplní z kníh s ISBN, ktoré už sú v knižniciach, a potom z každej uloženej knihy a z odpovedí Google Books. Obsahuje len názov, autora, ISBN, počet strán, obálku (iba odkaz https) a žánre; stav čítania, poznámky, hodnotenia ani výpožičky do neho nejdú.

Stránky `/privacy` a `/terms` (SK aj EN, šablóny v priečinku `legal/`) potrebujú pre Google overenie OAuth meno prevádzkovateľa a kontakt: nastav `TYCITAJ_OPERATOR` (napr. meno a priezvisko) a `TYCITAJ_CONTACT_EMAIL`. Neprihlásený návštevník vidí na `/` úvodnú stránku s popisom aplikácie a tlačidlom „Vyskúšať bez prihlásenia“: ukážka beží celá v prehliadači s vymyslenou knižnicou, nič neukladá na server ani do offline úložiska a po zatvorení zmizne. Relácie platia najviac 7 dní a prežijú reštart servera: sú v súbore `data/sessions.json`, v ktorom je len odtlačok identifikátora relácie, takže sa ním nedá prihlásiť.

Server posiela bezpečnostné hlavičky (`nosniff`, zákaz vkladania do rámca, HSTS pri HTTPS) a pravidlá obsahu stránok (CSP). Premenná `CSP_MODE` určuje, čo CSP robí: `report` (predvolené) nič neblokuje a porušenia zapisuje do logu servera ako riadky `CSP: …`, `enforce` blokuje, `off` pravidlá neposiela. Po nasadení otestuj web aj Android appku; ak v logu (`docker logs tycitaj | grep CSP`) nie sú riadky z bežného používania, nastav v `.env` `CSP_MODE=enforce` a nasaď znova.

## Funkcie

- Polička aj zoznam s vyhľadávaním a filtrami stavu, žánru, vlastníctva a formátu; priebeh čítania zobrazuje strany aj percentá.
- Ručné pridanie a úprava, obálka knihy, ISBN, poznámky a vlastný odkaz na Martinus.sk.
- Skener EAN‑13 pri ISBN doplní kód do formulára a vyhľadá údaje v katalógoch; skener pri hľadaní na poličke iba vyhľadá knihu v tvojej knižnici a nič nepridáva.
- Po vložení odkazu na produktovú stránku Martinusu aplikácia načíta názov, autora, ISBN, počet strán, formát a obálku. Načítanie závisí od dostupnosti stránky a jej štruktúrovaných údajov.
- Google Books a Open Library sú len pomôcky; pri chýbajúcich údajoch možno použiť Martinus odkaz alebo všetko vyplniť ručne.
- Stav „V očakávaní“ zobrazuje dátum vydania a odpočet dní.
- Odložené knihy môžu byť „Pozastavené“ alebo nedočítané s dôvodom, poslednou stranou a poznámkou.
- Evidencia požičaných kníh: od koho alebo komu, termín vrátenia, pripomienka v aplikácii a história požičaní.
- Vlastné hodnotenie hviezdičkami a hodnotenie z Martinusu, Goodreads alebo Databáze knih, ak je dostupné.
- Kliknutie na knihu otvorí jej podrobnosti vrátane uloženého času, strán, čítacích záznamov, poznámok a odkazu na Martinus.
- Stopky zobrazujú aktuálnu stranu z celkového počtu strán a ukladajú celé minúty, dátum aj rozsah strán. Knihu možno vybrať priamo v paneli stopiek; pri ich spustení sa jej stav automaticky nastaví na „Čítam“. Stav stopiek sa synchronizuje medzi zariadeniami. Čítanie sa ukladá s koncovou stranou alebo ako dočítaná kniha.
- Cieľ čítania (15, 30, 60 alebo vlastný počet minút) upozorní zvukom, vibráciou a oknom. V Android aplikácii upozorní aj mimo nej; na webe sa pri zamknutom telefóne nemusí ozvať.
- Zabudnuté čítanie možno doplniť alebo upraviť ručne. Štatistiky majú samostatnú stránku s mesačným, ročným a celkovým prehľadom, aktuálnou a najdlhšou čitateľskou sériou a nastaviteľným ročným cieľom (predvolene 24 kníh), kalendárom čítania, žánrami, autormi a rekordmi.
- Svetlý a tmavý režim a farebné témy.
- V profile možno exportovať zálohu TyCitaj (JSON), tabuľku CSV alebo archív ZIP vo formáte Bookmory a importovať JSON zálohu, súbor `.bookmory` alebo ZIP z Bookmory. Import nahradí celú knižnicu a pred potvrdením zobrazí upozornenie; server pred zápisom vytvorí záložnú kópiu. Pri prenose z Bookmory sa zachovajú knihy, obálky, štítky, kolekcie, stav, pokrok a dostupné čítacie záznamy.

## Offline používanie

Po prvom online prihlásení sa knižnica uloží v prehliadači cez IndexedDB. Knihy možno prezerať, pridávať, upravovať, mazať a zapisovať čítanie aj bez spojenia; zmeny sa odošlú po návrate internetu alebo pri ďalšom otvorení appky. Neodoslané úpravy zostanú uložené aj po zatvorení karty. Ak sa tá istá kniha medzitým zmení na inom zariadení, TyCitaj zachová obe verzie a ponúkne výber. Import zálohy vyžaduje internet a nedá sa spustiť, kým čakajú neodoslané zmeny.

Na inštaláciu ako aplikácie otvor HTTPS adresu v Chrome a v menu zvoľ **Inštalovať aplikáciu**; v Safari na iPhone použi **Zdieľať → Pridať na plochu**. Aplikácia sa potom otvorí bez panela s adresou prehliadača. Ak už máš vytvorenú staršiu ikonu, odstráň ju a nainštaluj aplikáciu znova.

Pre inštaláciu a opätovné otvorenie appky bez internetu je potrebný HTTPS alebo `localhost`, pretože prehliadače povoľujú Service Worker iba v zabezpečenom kontexte. Cez HTTP adresu domácej siete môže už otvorená stránka ďalej používať lokálne uloženú knižnicu, ale appku po zatvorení bez internetu znovu nenačítaš. Prvé prihlásenie a načítanie knižnice musí prebehnúť online.

## Android aplikácia

Android aplikácia sa otvorí ako samostatné APK, ale zobrazí existujúcu TyCitaj stránku na celej obrazovke cez Capacitor. Web a APK preto používajú to isté nasadené používateľské rozhranie a aplikačnú logiku: bežné zmeny na webe sa prejavia aj v APK bez druhej kópie rozhrania. APK potrebuje internet pri prvom načítaní; offline správanie závisí od Service Workera a predchádzajúceho načítania stránky. Zmeny natívnych Android funkcií si vyžadujú novú verziu APK.

### Stav

Fáza 1 (APK, prihlásenie, časovač a cieľ čítania) je hotová. Verzia 1.0.3 bola 1. 12. 2026 otestovaná na telefóne Pixel s Androidom 17. Najnižšia podporovaná verzia je Android 8; staršie verzie než Android 17 zatiaľ neboli otestované na zariadení.

- **Časovač:** priebežná notifikácia v lište a na zamknutej obrazovke. Na podporovaných verziách Androidu je to Live Update s časom v lište, výraznejším miestom na zamknutej obrazovke a podľa telefónu aj na always-on displeji. Na Androide 17 a novšom je čas hlavnou hodnotou notifikácie, na starších sa zobrazí menším písmom. Pauza a uloženie notifikáciu zrušia.
- **Cieľ čítania:** natívny budík upozorní zvukom a vibráciou aj pri zamknutom telefóne alebo zavretej aplikácii. Zvuk vypína zvonček v aplikácii, tichý režim a režim Nerušiť notifikáciu stlmia. Po vynútenom zastavení aplikácie sa budík neozve.
- **Reštart telefónu a aktualizácia aplikácie:** časovač aj budík sa obnovia.
- **Prihlásenie:** Google prihlásenie prebehne v systémovom prehliadači a vráti sa do aplikácie. Ak návrat zlyhá, prihlasovacia obrazovka zobrazí diagnostickú správu.

Aplikácia načítava živú adresu `https://tycitaj.tyvymysli.eu`. Pri zmene, ktorá sa týka webu aj natívnej časti, treba nasadiť web a nainštalovať nové APK. Povolenie oznámení si Android vypýta pri prvom spustení časovača; Live Updates a always-on displej sa zapínajú v nastaveniach telefónu.

Prihlasovacia obrazovka obsahuje odkaz na `/android.html`. Stránka ponúka najnovšie APK z GitHub Releases; odkaz sa pri novej verzii nemení. Pôvodný debug build z 1. 12. 2026 treba pred prvou inštaláciou podpísanej verzie odinštalovať.

Novú verziu nainštaluj cez pôvodnú. Odinštalovanie zmaže neodoslané offline zmeny. Ikona je súčasť APK, takže jej zmena vyžaduje nové zostavenie a inštaláciu.

### Postup realizácie

1. **APK a natívna notifikácia s časovačom (hotové).** Pôvodné zadanie: otvoriť existujúcu HTTPS stránku v Capacitor WebView, zachovať súčasné API a prihlásenie a pridať bezpečný návrat z Google OAuth cez systémový prehliadač. Natívna Android notifikácia má zobrazovať bežiaci čas aj v notifikačnej lište a na zamknutej obrazovke podľa nastavení telefónu. V tejto fáze ponechať súčasné serverové ukladanie knižníc, aby sa vývoj notifikácie nekombinoval s migráciou dát. Otestovať spustenie, pauzu, obnovenie aplikácie, zamknutú obrazovku a správanie po strate spojenia.
2. **Lokálna databáza a Google Drive (naprogramované 7. 12. 2026, čaká na test).** Presunúť osobnú knižnicu a čítacie záznamy do úložiska používateľa. Aplikácia najprv uloží zmenu lokálne a následne automaticky synchronizuje dáta s Google Drive používateľa pri otvorení alebo návrate do aplikácie a po zmenách. Pri výpadku siete sa zmeny bezpečne podržia a odošlú neskôr. Pred migráciou vytvoriť zálohy existujúcich serverových knižníc, migrovať knihy aj čítacie záznamy, overiť výsledok a pôvodné serverové dáta neodstrániť, kým migrácia nebude potvrdená.
3. **Widget na plochu.** Až po dokončení lokálnej databázy a synchronizácie pridať natívny Android widget, ktorý zobrazuje stav čítania a otvorí príslušnú časť aplikácie. Widget má čítať stav z tej istej lokálnej databázy, nie udržiavať druhú kópiu logiky knižnice.

Používateľské knižnice sa po migrácii nebudú ukladať na serveri TyCitaj. Server zostane potrebný pre web a API aplikácie, napríklad prihlásenie a vyhľadávanie v katalógoch. Synchronizácia s Drive nebude okamžitá, keď je druhé zariadenie vypnuté alebo aplikácia zatvorená; zariadenie načíta najnovšie dáta pri ďalšom otvorení alebo obnovení aplikácie.

**Ako funguje knižnica na Drive:** knižnica je v zariadení (IndexedDB) a synchronizuje sa so súborom `TyCitaj/library.json` na Drive používateľa priamo z appky cez Drive REST API. Pri každej knihe vyhrá novšia úprava, vymazané knihy sa pamätajú s časom vymazania; poličky a stopky sú súčasťou súboru. Server pri prihlásení získa refresh token (oprávnenie `drive.file`), uloží ho zašifrovaný (AES-256-GCM, kľúč `TOKEN_ENCRYPTION_KEY`) v `data/users/<hash>/google-drive.json` a appke vydáva krátkodobý access token cez `GET /api/drive/token`. Pri prvom otvorení appka prevezme starú serverovú knižnicu (`/api/legacy-library`), nahrá ju na Drive a potom ju server premenuje na zálohu `library-pred-drive-<dátum>.json` (nemaže ju); staré API knižnice potom vracia 410. Martinus a export CSV/ZIP dostanú knihy v požiadavke a nič neukladajú.

**Pred nasadením:** v Google Cloud konzole zapnúť Google Drive API a na OAuth obrazovke súhlasu pridať rozsah `https://www.googleapis.com/auth/drive.file`; do `.env` na serveri doplniť `TOKEN_ENCRYPTION_KEY` (dlhý náhodný reťazec). Existujúci používatelia sa musia raz odhlásiť a prihlásiť, prípadne v appke stlačiť „Povoliť Google Drive“.

**Umiestnenie súboru v Drive je rozhodnuté (3. 12. 2026):** používateľovi viditeľný súbor v priečinku `TyCitaj` na jeho Drive (oprávnenie `drive.file`), aby si ho mohol stiahnuť a ponechať aj po odinštalovaní aplikácie.

### APK bez Google Play

APK zostavuje a podpisuje GitHub Actions (`.github/workflows/android.yml`) po pushi do `main`, ak sa zmenil priečinok `android`, konfigurácia Capacitora, npm závislosti alebo samotný workflow. Build možno spustiť aj ručne cez **Actions → Android APK → Run workflow**. Pred buildom sa spustia testy. Výsledok sa zverejní v GitHub Releases dvakrát: ako `tycitaj-<verzia>.apk` (ten ponúka stránka `/android.html` aj appka pri novej verzii, aby sa stiahnuté súbory dali rozlíšiť) a ako `tycitaj.apk` pod stálou adresou `https://github.com/Missto3/TyCitaj/releases/latest/download/tycitaj.apk`. Číslo verzie sa zvýši automaticky. Appka po spustení porovná svoju verziu s najnovším vydaním a ponúkne stiahnutie; nainštalovaná verzia je na prihlasovacej stránke aj v profile. Web sa nasadzuje samostatne a ručne.

Jednorazové nastavenie podpisu (PowerShell na počítači s JDK; heslo dlhé aspoň 6 znakov zadaj po výzve):

```powershell
keytool -genkeypair -storetype PKCS12 -keystore "$HOME\tycitaj.p12" -alias tycitaj -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=TyCitaj"
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\tycitaj.p12")) | Set-Clipboard
```

V repozitári otvor **Settings → Secrets and variables → Actions** a vytvor:

- `ANDROID_KEYSTORE_BASE64` – obsah schránky,
- `ANDROID_KEYSTORE_PASSWORD` – zadané heslo.

Súbor `tycitaj.p12` aj heslo bezpečne zálohuj mimo repozitára. Bez nich sa nové verzie nedajú nainštalovať cez pôvodné. Súbor sa nesmie commitovať.

Číslo verzie je `1.0.<číslo behu workflow>`, takže neúspešný build jedno číslo preskočí. Knižnice Gradlu sa ukladajú do cache a pri výpadku sťahovania sa build zopakuje; príčinu zlyhania ukáže beh v záložke **Actions**. Release build bez premenných `TYCITAJ_KEYSTORE_FILE` a `TYCITAJ_KEYSTORE_PASSWORD` ostane nepodpísaný.

### Orientačný odhad

Pri práci jedného vývojára a testovaní na reálnom Android zariadení:

- APK a natívna notifikácia s časovačom: **hotové**.
- Lokálna databáza, Google Drive synchronizácia a bezpečný presun existujúcich dát: približne **2–3 týždne**.
- Widget a jeho testovanie: približne **3–6 pracovných dní**.

Zvyšok je orientačne **3–4 týždne**. Odhad nezahŕňa prípadné čakanie na schválenie OAuth aplikácie ani publikovanie v obchode. Pred migráciou sa musí navrhnúť a otestovať obnova dát a riešenie súbežných zmien na viacerých zariadeniach.

## Nasadenie a prístup

Web sa nasadzuje ručne na serveri. Na Proxmoxe otvor konzolu virtuálky alebo kontajnera, kde beží Docker (`docker ps` musí ukázať `tycitaj`). Aplikácia je v priečinku `/opt/apps/TyCitaj`:

```sh
cd /opt/apps/TyCitaj
git pull --ff-only
docker compose up -d --build
```

Nasadenie reštartuje server; prihlásenia ostanú zachované. Android APK sa zostavuje samostatne cez GitHub Actions.

Mapovanie portu je určené na domácu sieť. Pred vystavením cez Cloudflare Tunnel nastav HTTPS `APP_BASE_URL` a zodpovedajúce autorizované Google OAuth URL. Mobilný skener kamery vyžaduje HTTPS a povolený prístup ku kamere; cez obyčajnú HTTP adresu lokálnej siete nemusí byť dostupný. Gemini API integrácia zatiaľ nie je súčasťou projektu.
