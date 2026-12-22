# TyCitaj – požiadavky a stav úprav

Pracovné poznámky k úpravám aplikácie. Zdroj požiadaviek: dokument `upravy tycitaj.docx`, screenshoty z aplikácie Bookmory a správy z 28. 11. 2026.

Stav k 1. 12. 2026: doterajšie zmeny aplikácie sú v commitoch; aktuálny plán Android APK, natívnej notifikácie, lokálnej databázy, migrácie dát, Google Drive synchronizácie a widgetu je v `README.md`.

## Pravidlá práce

- Necommitovať a nepushovať, kým o to autor výslovne nepožiada. Úpravy testuje sám.
- Dizajn musí byť vlastný. Bookmory je inšpirácia pre funkcie, nie predloha na kopírovanie 1:1. Cieľ: lepšie, zaujímavejšie, interaktívnejšie.
- Vždy riešiť web aj mobilné zobrazenie.
- Potvrdenia a hlášky sú okná v dizajne aplikácie, nie systémové okná prehliadača.

## Požiadavky z dokumentu (prepis)

1. **Pridať knihu je maličké.** Má byť výrazné, podľa screenshotov ako hlavná akcia.
2. **Rozčítané knihy** majú byť na domovskej obrazovke výrazné (ako na fotke 2 z Bookmory).
3. **Časovač nedáva spätnú väzbu.** Po spustení sa nezmení farba ani nič iné, používateľ nevie, že stopky bežia alebo že sa niečo načítava.
4. **Úprava nameraného času pred uložením.** Príklad: stopky bežia 30 minút, dám pauzu, zabudnem ich zapnúť a zistím to až pri ukladaní. Treba vedieť čas pridať alebo ubrať.
5. **Formát Bookmory.** Vedieť načítať zálohu Bookmory do aplikácie a pri exporte ponúknuť výber formátu (JSON aj Bookmory). Toto bola prvá priorita.
6. **Widget, notifikačná lišta, zamknutá obrazovka.** Otázka, či vieme pri bežiacom čase ukázať stopky v lište a na lockscreene, prípadne spraviť widget.
7. **Poradie kníh pri výbere pre časovač.** Od najnovšej aktivity po najstaršiu: kniha čítaná včera je pred knihou čítanou pred tromi dňami, práve pridaná kniha je pred rozčítanou. Rozhoduje posledný záznam o knihe.
8. **Reset časovača.** Chýba tlačidlo na vynulovanie, keď sa stopky spustia omylom.
9. **Štatistiky sa nedajú rozkliknúť.** Po kliknutí napr. na „Čas s knihou“ sa má ukázať podrobnejšia štatistika.
10. **Prečítané knihy ukazujú 0** pre mesiac aj rok, hoci po importe z Bookmory tam prečítané knihy sú.

## Ďalšie požiadavky (správy z 28. 11. 2026)

11. Vynulovanie stopiek má potvrdiť okno v dizajne aplikácie, nie chybová hláška prehliadača.
12. Čítanie má byť výraznejšie: pri čítaní sa má otvoriť celá stránka s časovačom, nie popup.
13. „Zapísať čítanie spätne“: pri poli „Po stranu“ ukázať, koľko strán kniha má.
14. Na kartách kníh sa „Prečítané“ zobrazovalo viackrát. Opraviť.
15. Pri pridávaní knihy podľa ISBN vyhľadať knihu na Martinuse a spárovať ju. Zistiť, ako to robí Bookmory (slovenské knihy aj obálky tam fungujú).
16. Vo výbere knihy pre časovač pridať skener čiarového kódu, zoznam nechať.
17. APK pre Android (widgety, notifikácia, lockscreen).
18. V profile pri „Záloha a prenos“ pridať hromadné doplnenie údajov z Martinusu pre knihy bez odkazu, postupne na pozadí.
19. „Nedávne čítanie“ v profile: posledných 5 záznamov.
20. Dizajn nesmie byť kópiou Bookmory. Prejsť súčasné pravidlá UI/UX a upraviť web aj mobil.

## Stav

| # | Požiadavka | Stav |
|---|---|---|
| 1 | Pridať knihu výraznejšie | Hotové: väčšie tlačidlo na webe, plávajúce tlačidlo „Pridať knihu“ na mobile |
| 2 | Rozčítané knihy výrazne | Hotové: sekcia „Práve čítam“ s hlavnou knihou, pokrokom, odhadom do konca a týždenným prehľadom |
| 3 | Spätná väzba časovača | Hotové: farba, pulzujúci stav, čas v titulku karty |
| 4 | Úprava času pred uložením | Hotové: „Upraviť čas“ s ±5 minút |
| 5 | Formát Bookmory | Už bol v repozitári (import aj export s výberom formátu); doplnený dátum dočítania |
| 6 | Notifikácia pri čítaní | Čiastočne: webová notifikácia na Androide (aj lockscreen), čas v nej netiká |
| 7 | Poradie kníh pre časovač | Hotové |
| 8 | Reset časovača | Hotové: „Vynulovať“ s potvrdením |
| 9 | Detail štatistík | Hotové: každá karta sa dá rozkliknúť |
| 10 | Prečítané knihy 0 | Opravené; treba znova importovať zálohu Bookmory |
| 11 | Potvrdenie v dizajne appky | Hotové (aj pri odstránení knihy) |
| 12 | Režim čítania na celú stránku | Hotové, vlastný dizajn |
| 13 | Počet strán pri zápise čítania | Hotové |
| 14 | Duplicitné „Prečítané“ | Opravené |
| 15 | Martinus podľa ISBN | Hotové; vzorka 10 kníh: 10 nájdených |
| 16 | Skener vo výbere knihy | Hotové |
| 17 | APK | Hotové okrem widgetu (pozri `README.md`) |
| 18 | Hromadné doplnenie z Martinusu | Hotové: Profil → Doplniť údaje z Martinusu |
| 19 | Nedávne čítanie: 5 | Hotové |
| 20 | Vlastný dizajn | Prerobené; čaká na ručnú kontrolu vzhľadu |

## Tretie kolo (28. 11. 2026, večer)

| # | Požiadavka | Stav |
|---|---|---|
| 21 | Hodnotenie knihy z Martinusu | Hotové: v podrobnostiach knihy hviezdičky, počet hodnotení, anotácia a vydavateľ; načíta sa pri otvorení a týždeň sa pamätá v prehliadači |
| 22 | „Čas na čítanie“ sa bije s „Práve čítam“ | Hotové: karta stopiek je skrytá, všetko ovláda „Práve čítam“ a režim čítania; inú knihu vyberie tlačidlo „Iná kniha“ |
| 23 | „Čítať teraz“ v náhľade knihy | Hotové: hlavné tlačidlo v podrobnostiach knihy |
| 24 | Podrobnosti knihy podľa pravidiel UI/UX | Prerobené: úvodný blok s pokrokom, akcie prilepené dole, väčšie písmo, záznamy po 5 |
| 25 | Profil podľa pravidiel UI/UX | Prerobené: súhrn, panely s riadkami, väčšie tlačidlá, priebeh dopĺňania z Martinusu |
| 26 | Prejsť ostatné stránky a navrhnúť úpravy | Návrhy nižšie, čakajú na rozhodnutie |

### Návrhy pre ostatné stránky (zatiaľ nerobené)

- **Polička:** tlačidlá úpravy na obálke sú malé; filtre presunúť do jedného riadku čipov s počtami; pridať triedenie (posledná aktivita, názov, autor).
- **Všetky knihy:** zlúčiť s poličkou ako prepínač mriežka/zoznam, dve takmer rovnaké stránky mätú.
- **Štatistiky:** pridať ročný prehľad čítania po dňoch (mriežka ako kalendár) a nastaviteľný ročný cieľ namiesto pevných 24 kníh.
- **Pridanie knihy:** rozdeliť na kroky (1. nájsť podľa ISBN, skenera alebo odkazu, 2. skontrolovať údaje, 3. stav a strany); dnes je to jeden dlhý formulár.
- **Všeobecne:** drobné texty 9–11 px zväčšiť aspoň na 12 px, zjednotiť výšku tlačidiel na 44 px a viac.

## Štvrté kolo (28. 11. 2026, noc)

| # | Požiadavka | Stav |
|---|---|---|
| 27 | Stav „Pozastavené“ pre odložené knihy | Hotové: nový stav, kniha zmizne z „Práve čítam“; v podrobnostiach tlačidlo „Odložiť“ a „Vrátiť sa ku knihe“; import z Bookmory mapuje PAUSE aj GIVE_UP na „Pozastavené“ |
| 28 | Úprava knihy – UI/UX | Prerobené: sekcie, väčšie polia, uloženie prilepené dole |
| 29 | Pridať knihu len „+“ a výber spôsobu | Hotové: ISBN/skener, názov alebo autor (výber z výsledkov Martinusu), odkaz z Martinusu, prípadne ručne |
| 30 | Žánre a triedenie podľa žánrov | Hotové: žánre z Martinusu (omrvinková navigácia produktu), pole vo formulári, filter vo „Všetky knihy“; hromadné doplnenie v profile |
| 31 | „Všetky knihy“ – filtre podľa všetkého | Hotové: hľadanie, stav, žáner, vlastníctvo, formát, zoradenie |
| 32 | „Moja polička“ – len všetky a stav | Hotové: riadok čipov s počtami |
| 33 | Skener na poličke | Hotové: nájdená kniha otvorí podrobnosti, nenájdená ponúkne pridanie |
| 34 | Kontrola importu – vlastníctvo | Záloha Bookmory nemá vlastníctvo vyplnené pri žiadnej z 211 kníh (owned aj not_owned sú false), import je správny |
| 35 | „Iná kniha“ z hlavnej karty preč | Hotové |
| 36 | Bežiace stopky na hlavnej karte výraznejšie | Hotové: farebný panel s veľkým časom, pauzou a „Otvoriť čítanie“ |
| 37 | Zjednotiť dizajn a farby | Hotové: jednotné tlačidlá, okná, formuláre a potvrdzovacie okno; fialová pri stave „Čítam“ nahradená jantárovou |

Návrhy z tretieho kola: body „Pridanie knihy“ a filtre sú týmto vyriešené; ostáva zlúčenie poličky so zoznamom a kalendárový prehľad v štatistikách.

## Piate kolo (29. 11. 2026)

| # | Požiadavka | Stav |
|---|---|---|
| 38 | Skener ISBN vo „Všetky knihy“ | Hotové: tlačidlo vedľa hľadania; nájdená kniha otvorí podrobnosti, nenájdená ponúkne pridanie |
| 39 | Lepšie štatistiky | Hotové: kalendár čítania za rok, dočítané knihy po mesiacoch (alebo rokoch), žánre, autori, rekordy a zaujímavosti, nastaviteľný ročný cieľ |
| 40 | Ikony prehrať/pauza | Hotové: kreslené ikony namiesto textových znakov na hlavnej karte a v podrobnostiach knihy |
| 41 | Výber formátu exportu v profile | Hotové: prepínač TyCitaj / Bookmory namiesto systémového zoznamu; výbery vo filtroch majú vlastný vzhľad |
| 42 | Import ZIP z Bookmory | Hotové: .zip s databázou v podpriečinku alebo s vloženým súborom .bookmory |

Štatistiky vychádzajú z toho, čo čitatelia v podobných aplikáciách chcú najčastejšie: dni do dočítania, najdlhšia a najkratšia kniha, top autori a žánre, prehľad po mesiacoch a kalendár pravidelnosti.

## Šieste kolo (29. 11. 2026)

| # | Požiadavka | Stav |
|---|---|---|
| 43 | Formát: pevná väzba, mäkká väzba, e-kniha | Hotové; staré „Papierová“ sa zobrazí ako „Mäkká väzba“, import z Bookmory rozlišuje paperBook / hardCover / eBook |
| 44 | Hľadanie podľa názvu alebo autora všade | Hotové: jeden zoznam výsledkov, Martinus prvý, potom Google Books a Open Library; výsledok z katalógu sa podľa ISBN doplní z Martinusu |
| 45 | „Odkaz“ namiesto „Odkaz z Martinusu“ | Hotové: načíta údaje z ľubovoľnej verejnej stránky knihy (schema.org alebo Open Graph), len https a len verejné adresy |
| 46 | „Vyplniť údaje manuálne“ | Hotové |
| 47 | Polička zoradená podľa poslednej aktivity | Hotové |
| 48 | Hodnotenie na kartách poličky | Hotové: vlastné hodnotenie, inak hodnotenie z Martinusu |
| 49 | Vlastné hodnotenie knihy | Hotové: hviezdičky v podrobnostiach, aj polovičné; importuje sa z Bookmory |
| 50 | Poznámky nie sú anotácia | Hotové: anotácia je „O knihe“, „Moje poznámky“ sú len texty používateľa; import z Bookmory ich rozdeľuje |
| 51 | Ikony v režime čítania | Hotové: kreslená šípka a mesiac |
| 52 | Oznámenia (toast) | Prerobené: tmavozelená zaoblená bublina |
| 53 | Kalendár čítania: dni v týždni vľavo | Hotové |
| 54 | Štatistiky: zjednotený dizajn | Hotové: rovnaké karty, farby a písmo, prepínač obdobia |
| 55 | Ikony navigácie a období | Hotové: jedna sada kreslených ikon aj pre stavy, formát a vlastníctvo |

## Siedme kolo (29. 11. 2026)

| # | Požiadavka | Stav |
|---|---|---|
| 56 | Kalendár: prekrývajúce sa mesiace, zobraziť aktuálne obdobie | Opravené: mesiac sa označí len v týždni, kde sa začína; kalendár sa posunie na dnešok |
| 57 | Nesprávna väzba (pevná vs. mäkká) | Dopĺňanie z Martinusu teraz opraví aj väzbu podľa ISBN; treba ho spustiť znova |
| 58 | Úprava knihy vyzerá inak než podrobnosti | Prerobené: rovnaká hlavička, úvodný blok s obálkou, po uložení alebo zrušení návrat do podrobností |
| 59 | Mesiac v režime čítania | Nová ikona, pri zapnutom nočnom režime slnko a zvýraznenie |
| 60 | „Doplniť čítanie“ zjednotiť s režimom čítania | Prerobené: obálka knihy, rýchly výber minút, strana „/ celkom“, rovnaký podklad a tlačidlá |
| 61 | Hľadanie bez diakritiky | Hotové na poličke, vo všetkých knihách aj vo výbere knihy |
| 62 | Podrobnosti knihy s veľa údajmi | Prerobené: žánre a hodnotenia na celú šírku, moje hodnotenie a Martinus vedľa seba |
| 63 | Štatistiky na širokom displeji | Kalendár a dočítané knihy sú vedľa seba |
| 64 | Nadpisy inou sadou písma | Príčina: písma Playfair Display a DM Sans sa nenačítavali; teraz sú v `public/fonts` a fungujú aj offline |
| 65 | Text „moje“ pri hodnotení na karte | Odstránené: vlastné hodnotenie je jantárové, hodnotenie z Martinusu tlmené s popisom |

## Ôsme kolo (29. 11. 2026)

| # | Požiadavka | Stav |
|---|---|---|
| 66 | Obálka sa mení kliknutím na obálku, nie dole | Hotové: výber súboru aj „Odstrániť obálku“ sú pri obálke v úvode úpravy |
| 67 | Úprava drží poradie podrobností | Hotové: úvod, stav, formát, žánre, strany, moje poznámky; ISBN a odkaz sú na konci |
| 68 | Podrobnosti sa otvárajú vždy hore | Opravené |
| 69 | Rozbité podrobnosti na malom telefóne | Opravené: staré pravidlo pre úzke displeje kolidovalo s novým rozložením |

## Deviate kolo (29. 11. 2026)

| # | Požiadavka | Stav |
|---|---|---|
| 70 | Import oboch výstupov Bookmory (`.bookmory` aj `bookmory.zip <dátum>`) | Hotové: typ súboru sa určuje podľa obsahu, nie podľa prípony; oba súbory dajú 211 kníh |
| 71 | Export: názvy formátov namiesto „Bookmory“ | Hotové: JSON, CSV, ZIP s krátkym vysvetlením |
| 72 | Export CSV | Hotové: stĺpce kompatibilné s Goodreads a StoryGraph plus údaje TyCitaj, kódovanie UTF‑8 s BOM pre Excel |

## Čo sa zmenilo v kóde

- `public/index.html`: sekcia „Práve čítam“, režim čítania, potvrdzovacie okno, detail štatistík, úprava a vynulovanie času, skener pre stopky, hromadné doplnenie z Martinusu, notifikácia.
- `server.js`: `POST /api/lookup/martinus-isbn` – vyhľadá knihu na Martinuse podľa ISBN a vráti ju len pri presnej zhode ISBN.
- `bookmory.js`: import aj export dátumu dočítania (`completedAt`).
- `public/service-worker.js`: kliknutie na notifikáciu vráti do aplikácie.
- `test/bookmory.test.js`: test zachovania dátumu dočítania.

## Postrehy z 28. 11. 2026 (21 bodov)

| # | Postreh | Stav | Ako |
|---|---------|------|-----|
| 1 | Stavy kníh | hotové | Čítam, Chcem čítať, Pozastavené (možno sa vrátim), Nedočítané (už sa nevrátim), Čaká na vydanie (namiesto „V očakávaní“), Prečítané. Staré „V očakávaní“ sa prevedie samo. Bookmory `GIVE_UP` sa importuje ako Nedočítané. |
| 2 | 100 % = prečítané | hotové | Keď stopky alebo záznam čítania skončí na poslednej strane, kniha sa prepne na Prečítané s dátumom dočítania. |
| 3 | Filtre vo „Všetky knihy“ | hotové | Vlastný rozbaľovací zoznam v štýle aplikácie (klávesnica: šípky, Esc). |
| 4 | ISBN alebo skener | hotové | Klik na dlaždicu otvorí rovno kameru, ak ju zariadenie podporuje; inak ostane pole na ISBN. |
| 5 | Oznámenia | hotové | Svetlá kartička dole nad navigáciou, zelená fajka pri potvrdení, oranžový výkričník pri chybe. |
| 6 | Tmavý a svetlý motív | hotové | Profil → Vzhľad a jazyk: Automaticky (podľa zariadenia), Svetlý, Tmavý. |
| 7 | Jazyk SK/EN | hotové, prvá verzia | Prepínač na prihlasovacej obrazovke a v profile. Anglické texty sú v `public/i18n-en.js`. |
| 8 | Doplniť čítanie: „Od“ | hotové | Začiatočná strana sa berie z posledného záznamu a nedá sa meniť; zadáva sa len „Dočítané po stranu“. |
| 9 | Posuvník strán | hotové | V zápise čítania je posuvník od začiatočnej strany po koniec knihy. |
| 10 | Klávesnica zakrýva okno | hotové | Okno sa posunie nad klávesnicu (`interactive-widget` + `visualViewport`). |
| 11 | Hodiny a minúty | hotové | Čas sa zadáva ako hodiny + minúty, rýchle voľby 15 min až 2 h. Sekundy sa nezadávajú, záznamy sa ukladajú na celé minúty. |
| 12 | Texty oznámení | hotové | „Záznam bol pridaný.“, „Záznam bol upravený.“, ostatné texty prejdené. |
| 13 | Hodnotenie na kartičke | hotové | Pri tlačidle M je číslo a jedna hviezda z Martinusu; hviezdičky dole sú vždy hodnotenie čitateľa (prázdne, kým nehodnotil). |
| 14 | Konkrétny mesiac a rok | hotové | Pod prepínačom obdobia sú šípky na posun po mesiacoch alebo rokoch. |
| 15 | Kalendár po mesiacoch | hotové | Jeden mesiac s veľkými políčkami a číslami dní, šípky na listovanie. |
| 16 | Martinus na pozadí | hotové | Dopĺňanie beží na serveri (`/api/martinus-sync`), pokračuje aj pri zamknutom telefóne alebo zavretej appke. |
| 17 | Klik na žáner a autora | hotové | Otvorí zoznam kníh v období a tlačidlo na všetky knihy v knižnici; žáner v detaile knihy filtruje knižnicu. |
| 18 | „V zvolenom období“ | hotové | Všade sa píše konkrétne obdobie, napr. „november 2026“. |
| 19 | Záznamy v profile | hotové | Zbalené; po otvorení 5 záznamov a „Načítať ďalšie“ po 10. |
| 20 | Farebné témy | hotové | Les, Oceán, Ruža, Levanduľa, Terakota; fungujú vo svetlom aj tmavom režime. |
| 21 | DNF v čitateľských appkách | preverené | Pozri nižšie. |

### Doplnky z toho istého dňa

- **Údaje o knihách** (predtým „Údaje z Martinusu“): tlačidlo „Načítať údaje“ hľadá na Martinuse (odkaz, ISBN, názov s kontrolou autora) a chýbajúce údaje doberie z Google Books a Open Library. Dopĺňa obálku, anotáciu, žánre, počet strán a hodnotenia. Každá kniha sa hľadá raz (`dataChecked`).
- **Zdroj hodnotenia**: v profile sa volí Martinus, Google Books alebo Open Library. Tlačidlo na kartičke je pri každej knihe, ukazuje hodnotenie zo zvoleného zdroja a vedie na stránku knihy (alebo na vyhľadávanie, ak odkaz nie je).
- **Výber obdobia**: ťuknutie na názov mesiaca alebo roka v štatistikách aj v kalendári otvorí výber, netreba listovať šípkami.

- **Stránka s hodnoteniami podľa krajiny**: výber v profile obsahuje Martinus, Databáze knih, Goodreads, The StoryGraph, Amazon, Lubimyczytać, LovelyBooks, Babelio, Google Books a Open Library. Predvolená sa určí z jazyka zariadenia. Číslo hodnotenia sa dá ukázať len pri Martinuse, Google Books a Open Library; ostatné stránky nemajú verejné API, tlačidlo na nich knihu vyhľadá.
- **Slovník angličtiny** je v `public/js/i18n/en.js`. Verzie súborov dopĺňa server sám (pozri `docs/ARCHITECTURE.md`), ručne sa už nič nezvyšuje.
- **Skripty sú ES moduly** (2026-12-22): každý súbor v `public/js/core`, `features` a `app` importuje, čo používa, a exportuje, čo používajú iné. Premenné menené z iných súborov majú setter. Kód spúšťaný pri štarte je v `setup` funkciách volaných z `app/main.js`, takže na poradí načítania modulov nezáleží. Pribudli klikacie testy (`npm run test:ui`) a lint v `npm test`. Pravidlá sú v `docs/ARCHITECTURE.md`.
- **Polička, čítanie, menu** (2026-12-22): drevo má farbu a štýl dosiek, figúrky sú kreslené obrázky s motívmi z kníh, poradie aj podľa výšky, cesta čitateľa ukazuje všetky úrovne a posúva sa vo vlastnom okne, režim čítania má väčšiu knihu a ovládanie v plávajúcej bubline dole, zelená bublina v spodnom menu prelieta medzi položkami, strana pri ukladaní čítania nejde pod začiatočnú.
- **Polička, čítanie, menu** (2026-12-22): drevo má farbu a štýl dosiek, figúrky sú kreslené obrázky s motívmi z kníh, poradie aj podľa výšky, cesta čitateľa ukazuje všetky úrovne a posúva sa vo vlastnom okne, režim čítania má väčšiu knihu a ovládanie v plávajúcej bubline dole, zelená bublina v spodnom menu prelieta medzi položkami, strana pri ukladaní čítania nejde pod začiatočnú.
- **Hľadanie a vzhľad** (2026-12-22): hľadanie na Poličke hľadá v celej knižnici; knihy na 3D poličke sa v pokoji kreslia plocho (942 grafických vrstiev → 12); okná otvorené z režimu čítania majú jeho farby; spodné menu má na 3D poličke farby miestnosti; ťuknutie už neukazuje modrý obdĺžnik; testy importu a exportu idú cez skutočný server.
- **Jednotný vzhľad a odmeny** (2026-12-22): všetky tlačidlá, polia, dlaždice, karty a okná majú jeden tvar podľa spodného menu (`css/shape.css`), aj prihlásenie a statické stránky; prepínač obdobia v štatistikách má lietajúcu bublinu a predvolený je mesiac; záložka Čítanie je jedna veľká kniha (bez „Ďalej na čítanie“); cieľ čítania sa dá nastaviť aj časom na hodinách („do 13:00“); úrovne majú každá vlastný názov a pribudlo 23 odznakov; svetielka sú girlanda; widget a pozastavená notifikácia v Androide sú prerobené (nový APK).
- **Rýchlosť a batéria** (2026-12-22): prekresľuje sa len otvorená záložka, stopky každú sekundu menia len čas, po 20 s bez dotyku sa zastavia všetky nekonečné animácie (pulzovanie, svetielka), krúžok v režime čítania sa hýbe po krokoch, synchronizácia v pokoji raz za 2 minúty.

- **Hodnotenie zo zvolenej stránky**: „Načítať údaje“ dotiahne hodnotenie a odkaz aj zo stránky zvolenej v profile, ak ju vieme čítať: Goodreads (len knihy s ISBN) a Databáze knih (ISBN alebo názov s kontrolou autora). Babelio, LovelyBooks, The StoryGraph a Amazon automatické čítanie blokujú, Lubimyczytać nevracia výsledky hľadania v stránke; pri nich tlačidlo knihu len vyhľadá.
- **Poradie hľadania údajov** nezávisí od jazyka knihy: vždy najprv Martinus (uložený odkaz, ISBN, potom názov s kontrolou autora), chýbajúce údaje z Google Books a Open Library.

### DNF: čo ľudia chcú

- Goodreads pridal predvolenú poličku „Did Not Finish“ ako jednu z najžiadanejších funkcií; presun medzi poličkami nesmie zmazať hodnotenie ani históriu.
- Na StoryGraph je najžiadanejšie oddeliť „pozastavené“ od „nedočítané“: DNF pôsobí ako „nepáčilo sa mi“, pauza ako „teraz nemám náladu“.
- Do ročnej výzvy sa nedočítaná kniha nemá počítať sama od seba.

V TyCitaj preto: dva samostatné stavy, pri Nedočítané ostáva pokrok, záznamy aj hodnotenie, kniha sa nepočíta medzi prečítané a dá sa k nej vrátiť tlačidlom „Vrátiť sa ku knihe“. Námety na neskôr: dôvod nedočítania a strana, na ktorej čítanie skončilo, ako samostatný údaj.

### Technické poznámky

- **Farby**: každá farba v CSS je premenná s rolou v názve (`--b-*` pozadie, `--t-*` text, `--l-*` linka, `--s-*` tieň, za pomlčkou pôvodná hex hodnota). Tmavý režim a témy sa z nich počítajú v `applyAppearance()`. Nové CSS má používať tieto premenné, nie priame hex hodnoty, inak sa farba v tmavom režime nezmení.
- **Preklad**: aplikácia je písaná po slovensky a pri angličtine sa vykreslený text prekladá podľa slovníka. Nový text treba doplniť aj do `public/js/i18n/en.js`, inak ostane slovenský. Údaje (názvy kníh, žánre z Martinusu) sa neprekladajú.
- **Overenie**: logika prešla testom v simulovanom prehliadači (jsdom) v oboch jazykoch a v tmavom režime bez chýb; vzhľad v skutočnom prehliadači overený nebol.

## Postrehy z 30. 11. 2026 (body 21–28)

| # | Požiadavka | Stav | Poznámka |
|---|---|---|---|
| 21 | DNF: čo ľudia hľadajú | hotové | Tlačidlo „Nedočítam“ otvorí formulár: dôvody (viac naraz), strana, na ktorej čítanie skončilo, poznámka na neskôr. Detail knihy ukazuje blok „Prečo ostala nedočítaná“, dôvod sa dá upraviť. Štatistiky: najčastejší dôvod a priemerný pokrok pri odložení. |
| 22 | Požičaná kniha: dátum vrátenia | hotové | Pri vlastníctve „Požičané“ polia Od koho, Požičané dňa, Vrátiť do. Termín je na kartičke, v zozname aj v detaile. |
| 23 | Vlastníctvo a záznamy o požičaní | hotové | Vlastná kniha môže byť „požičaná niekomu“ (komu, kedy, vrátiť do). „Označiť ako vrátenú“ uloží záznam do histórie požičaní; požičaná kniha prejde na „Nevlastním“. Pripomienka: pás „Termíny vrátenia“ na poličke (3 dni pred termínom a po termíne) a raz denne oznámenie po otvorení aplikácie. |
| 24 | Oznámenie hore a výraznejšie | hotové | Vyskakuje zhora, väčšie písmo, farebný pruh a plná ikona. |
| 25 | Rok v štatistikách: kalendár po mesiacoch | hotové | 12 dlaždíc mesiacov vybraného roka, odtieň podľa času čítania; ťuknutie otvorí daný mesiac. |
| 26 | Celé obdobie bez kalendára | hotové | Kalendár aj jeho šípka sú pri celom období skryté. |
| 27 | Načítanie údajov: ktoré knihy sa nenašli | hotové | V profile rozbaľovací zoznam „Nenájdené knihy“ s názvom a autorom; ťuknutie otvorí knihu. |
| 28 | Uloženie čítania bez koncovej strany | hotové | Ak strana chýba alebo je rovnaká ako začiatočná, aplikácia sa opýta na stranu. Voľby upravené v bode 32. |
| 29 | Režim čítania vo farbe témy | hotové | Nočný režim čítania (v tmavom vzhľade zapnutý vždy) mal farby napevno zelené, teraz sa počítajú z témy. Pozastavené stopky ostávajú zlaté. |
| 30 | Výrazná prvá voľba pri ukladaní čítania | hotové | Výrazné tlačidlo je „Uložiť stranu“; ukladanie bez strán už v dialógu nie je (bod 32). |
| 31 | Názov knihy v režime čítania v strede | hotové | Názov je v strede aj vtedy, keď je ikona mesiaca vpravo skrytá (tmavý vzhľad). |
| 32 | Uloženie čítania: strana alebo celá kniha | hotové | Dialóg má pole s predvyplnenou začiatočnou stranou, posuvník (od začiatočnej po poslednú stranu), „Uložiť stranu“ a „Kniha je dočítaná“ (posledná strana a stav „Prečítané“). Platí pre stopky aj ručný zápis. |
| 33 | Slovenské texty v angličtine | hotové | Doplnené preklady: titulok okna, počet rozčítaných kníh, popis výberu knihy, hlásenia servera, importu a offline úložiska, názvy žánrov (prekladá sa len zobrazenie, v údajoch ostávajú slovenské). |
| 34 | Cieľ čítania sa ozve | hotové | Cieľ sa kontroluje na každej obrazovke. Po splnení zaznie zvuk (dá sa vypnúť zvončekom), telefón zavibruje a okno ostane otvorené: „Uložiť čítanie“, „Ešte 10 minút“, „Čítať ďalej“. Na pozadí príde oznámenie, ak je povolené a appka nie je uspaná; po návrate okno povie, pred koľkými minútami bol cieľ splnený. Pribudol vlastný počet minút (1 – 600). Pri zamknutom telefóne sa web nemusí ozvať; Android appka má na to natívny budík s notifikáciou. |

Doplnené ten istý deň:

- **Smer požičania na kartičke**: „Vrátiť o 2 dni“ vraciam ja; „Jana vráti o 4 dni“ alebo „Vráti sa o 4 dni“ vracajú mne; po termíne „Jana mešká 3 dni“. Pás na poličke má skupiny „Mám vrátiť“ a „Majú mi vrátiť“.
- **„Mám požičanú“**: tak sa zobrazuje vlastníctvo „Požičané“; v údajoch ostáva pôvodná hodnota. Filter vlastníctva v zozname má voľbu „Požičaná niekomu“.
- **Stopky na viacerých zariadeniach**: stav stopiek (kniha, čas spustenia, nazbierané sekundy, začiatočná strana) sa ukladá aj na server (`GET`/`PUT /api/timer`, súbor `timer.json` pri knižnici účtu). Platí posledná zmena. Aplikácia sa pýta na stav pri otvorení, pri návrate do nej, po pripojení a každých 5 sekúnd. Bez internetu stopky bežia lokálne a stav sa odošle po pripojení. Pred uložením čítania sa stav overí, aby záznam nevznikol na dvoch zariadeniach. Rozpísaná strana sa medzi zariadeniami neprenáša, kým sa čítanie neuloží.

- **Údaje knihy**: `loanFrom`, `loanDate`, `loanDue` (požičané od niekoho), `lentOut`, `lentTo`, `lentDate`, `lentDue` (požičané niekomu), `loanHistory`, `dnfReasons`, `dnfNote`, `dnfPage`. Server ich čistí v `normalizeBook`.
- **Pripomienka mimo aplikácie** (notifikácia pri zatvorenej appke) nie je: vyžadovala by push správy zo servera.
- **Zoznam nenájdených** drží server v pamäti úlohy a prehliadač v `localStorage`; po reštarte servera ostane len v prehliadači, kde sa načítanie spustilo.

## Chyby z Trella (3. 12. 2026)

| Karta | Stav | Riešenie |
|---|---|---|
| Ručný čitateľský záznam nemení stav knihy | hotové, čaká na test | Zapísaná časť knihy prepne „Chcem čítať“ a „Čaká na vydanie“ na „Čítam“; nový záznam to urobí aj pri „Pozastavené“ a „Nedočítané“ (úprava starého záznamu ich nechá). Všetky strany ako doteraz znamenajú „Prečítané“. Uloženie knihy v stave „Čítam“ s aktuálnou stranou rovnou poslednej ju prepne na „Prečítané“. |
| Skenovanie ISBN: chyba povolenia kamery v appke | hotové, treba nové APK | Manifest nežiadal povolenie `CAMERA`, takže WebView kameru zamietol bez opýtania. Teraz sa Android opýta systémovým dialógom. Ak je prístup zamietnutý, skener namiesto červenej chyby vysvetlí, čo treba povoliť, a ponúkne „Otvoriť nastavenia“ (len v appke) a „Skúsiť znova“. Po návrate z nastavení sa kamera spustí sama. |
| Import: hláška o duplicitných ID | hotové, čaká na test | Server import s rovnakým ID viac kníh už neodmietne: tú istú knihu zlúči (ostane novšia verzia, záznamy čítania sa spoja), inej knihe dá nové ID. Hláška po importe uvedie, koľko duplicít sa vyriešilo. Tlačidlo importu sa po prvom ťuknutí hneď zablokuje, aby sa import nespustil dvakrát. |

Druhé kolo z Trella (3. 12. 2026):

| Karta | Stav | Riešenie |
|---|---|---|
| Skener ISBN: ikona prehrávania namiesto kamery | hotové, čaká na test | Kým kamera nebeží, video je skryté a má priehľadný plagát (WebView inak kreslí sivú ikonu prehrávania). Namiesto neho je ikona fotoaparátu, ktorá pri spúšťaní pulzuje a pri zamietnutej alebo chýbajúcej kamere je prečiarknutá. |
| Android appka: upozorniť na novšiu verziu | hotové, čaká na test | Appka po spustení zistí svoju verziu (`App.getInfo`) a najnovšie vydanie na GitHube. Pri novšej verzii ponúkne „Stiahnuť“ alebo „Neskôr“ (znova o 3 dni). Verzia appky a prípadné tlačidlo „Stiahnuť verziu X“ sú na prihlasovacej stránke aj v profile. Funguje aj v APK 1.0.4, je to zmena webu. |
| APK: verzia v názve súboru | hotové, prejaví sa pri ďalšom builde | Release obsahuje `tycitaj-<verzia>.apk` aj `tycitaj.apk` (stála adresa). Stránka `/android.html` aj appka ponúkajú súbor s verziou. |

Tretie kolo z Trella (3. 12. 2026):

| Karta | Stav | Riešenie |
|---|---|---|
| Okná sa nedajú zatvoriť gestom späť | hotové, čaká na test | Kým je otvorený dialóg alebo režim čítania, appka pridá do histórie jeden záznam. Gesto alebo tlačidlo späť (v appke aj v mobilnom prehliadači) zatvorí najvrchnejšie okno; okno, ktoré čaká na odpoveď, ostane otvorené. Bez otvoreného okna sa späť správa ako doteraz. |
| APK súbor nemá ikonu | čiastočne, treba overiť na telefóne | Z APK sa odstránili zvyšné ikony Capacitoru (modrý symbol v `mipmap-*/ic_launcher_foreground.png`), appka používa iba ikonu TyCitaj. Stránka `/android.html` ukazuje verziu, veľkosť a dátum vydania a vysvetľuje, že prehliadač pri súbore APK ukazuje všeobecnú ikonu; tú web ovplyvniť nevie. |
| Martinus a značkové zdroje len pre povolené účty | hotové, treba doplniť `.env` | Nová premenná `BRAND_SOURCES_EMAIL`. Ostatné účty majú len Google Books (predvolený) a Open Library: v profile nevidia Martinus, Goodreads ani Databázi knih, nemajú „Odkaz na knihu“ a hľadanie ani dopĺňanie údajov sa Martinusu nepýta. Server im tieto zdroje odmietne (403). Uložené údaje kníh ostávajú. |
| Nová záložka Čítanie, polička zvlášť, lepší filter | hotové, čaká na test | Navigácia: Čítanie · Polička · Všetky knihy · Štatistiky, appka sa otvára na Čítaní. Na nej je Práve čítam (väčšie obálky ďalších rozčítaných kníh), séria dní čítania, dnešný čas s cieľom a „Ďalej na čítanie“ s knihami „Chcem čítať“. Polička je vo vlastnej záložke; na nej sú len Všetky, Čítam, Chcem čítať a Prečítané, ostatné stavy, vlastníctvo a formát sú pod tromi bodkami (odznak ukazuje počet aktívnych filtrov). |
| Odkaz z Google Books: divné znaky, chýbajú strany a žánre | hotové, čaká na test | Príčina: stránka Google Books prichádza v kódovaní ISO-8859-2 a appka ju čítala ako UTF-8. Odkaz z Google Books sa teraz načíta cez verejné Google Books API (JSON v UTF-8); keď API obmedzí požiadavky (HTTP 429), načíta sa stránka so správnym kódovaním. Ostatné stránky sa dekódujú podľa svojej znakovej sady a HTML entity (`&#269;`, `&ccaron;`) sa prevedú na písmená. Chýbajúce strany, žánre, anotáciu a obálku appka doplní z Google Books a Open Library pri odkaze aj pri výbere výsledku hľadania alebo ISBN (`/api/lookup/complete`). Odkaz z Google Books môžu použiť všetky účty. |

## Dizajn: z čoho vychádza

Použité pravidlá zo súčasnej praxe UI/UX:

- Hlavné akcie v dolnej časti obrazovky v dosahu palca (pauza a uloženie v režime čítania, plávajúce „Pridať knihu“).
- Dotykové ciele aspoň 44–48 px.
- Mikrointerakcie ako potvrdenie akcie: pulzujúci stav, kruh cieľa, jemný pohyb obálky, vibrácia pri splnení cieľa.
- Postupné odkrývanie: základ je viditeľný hneď, detaily (štatistiky, úprava času) až po kliknutí.
- Rešpektovanie nastavenia „obmedziť pohyb“ a čitateľný kontrast aj v nočnom režime.

Vlastné prvky, ktoré Bookmory nemá:

- Kruh okolo obálky ukazuje plnenie cieľa čítania (15, 30, 60 minút alebo voľne).
- Posuvník a rýchle kroky strán (−1, +1, +5, +10) priamo počas čítania.
- Živé údaje: prečítané v tomto čítaní, tempo, odhad času do konca knihy.
- Nočný režim obrazovky čítania a ponechanie zapnutého displeja.
- Týždenný prehľad čítania a prepínanie medzi rozčítanými knihami na domovskej obrazovke.

## Zistenia

- **Bookmory** berie knihy z Goodreads (v zálohe 63 odkazov na goodreads.com) a obálky z Amazonu a Goodreads. Goodreads nemá verejné API.
- **Martinus** sa dá prehľadať podľa ISBN zo servera; produktová stránka obsahuje ISBN, počet strán, autora a obálku.
- **Záloha Bookmory** má dátum dočítania pri 117 zo 155 prečítaných kníh; 38 kníh dátum nemá vôbec.

## APK pre Android

Stav, plán a postup zostavenia sú v `README.md`.

## Otvorené

- Ručne skontrolovať nový vzhľad na webe aj mobile.
- Znova importovať zálohu Bookmory, aby sa doplnili dátumy dočítania.
- Skontrolovať tmavý režim a témy na všetkých obrazovkách; farby sa počítajú automaticky a niektoré miesta môžu potrebovať doladenie.
- Angličtina: doplniť texty, ktoré ostanú slovenské.
