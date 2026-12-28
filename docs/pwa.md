# Instalacija na telefon (PWA)

Igra se instalira na početni ekran kao aplikacija. Otvara se preko celog ekrana, u landscape
položaju, i radi bez mreže kad se jednom pokrene sa mrežom.

- Android, Chrome: **INSTALL APP** u meniju pauze, ili meni ⋮ → **Install app** (Instaliraj
  aplikaciju).
- iPhone, Safari: **Share → Add to Home Screen**. Safari nema zaključavanje orijentacije, pa u
  portretu i dalje radi postojeći ekran za okretanje telefona.

## Delovi

- `public/manifest.webmanifest`: ime `SUITS.`, `display: fullscreen`, `orientation: landscape`,
  crna pozadina i ikone 192 i 512 px. `icon-maskable-512.png` je isti logo na crnoj pozadini preko
  cele ikone, u sigurnoj zoni (najdalji piksel logoa je 178 px od centra, zona je 205 px). Bez nje
  Android providnu ikonu stavlja na beli krug.
- `index.html` učitava manifest sa `crossorigin="use-credentials"`. Staging je iza Vercel prijave,
  a manifest tražen bez kolačića dobija preusmeravanje na prijavu (302 na `vercel.com/sso-api`), pa
  ga telefon ne bi video.
- `src/pwa/sw.js` je service worker. Build (`src/pwa/buildPlugin.ts`) ispred njega upisuje fajlove
  tog build-a i sve fajlove iz `public/` i piše `dist/sw.js`. `src/pwa/register.ts` ga registruje
  samo u production build-u, kad se stranica učita. Dev server ga nikad ne registruje.

## Dugme INSTALL APP

`src/pwa/install.ts` pre React-a hvata Chrome-ovu ponudu za instalaciju (`beforeinstallprompt`) i
čuva je za dugme u meniju pauze. Chrome tada ne prikazuje svoju traku za instalaciju, koja bi
pokrila kontrole na dodir. Dugme otvara Chrome-ov dijalog i odmah nestaje. Vraća se tek kad Chrome
ponovo ponudi instalaciju. Nema ga posle instalacije (`appinstalled`), u već instaliranoj
aplikaciji ni u Safariju, koji takvu ponudu ne šalje.

## Baner na ekranu za okretanje telefona

Kad je telefon uspravan, ekran „TURN IT SIDEWAYS.“ ispod teksta pokazuje baner „INSTALL SUITS.“
(`src/components/game-ui/InstallBanner.tsx`). Kad Chrome ponudi instalaciju, baner ima dugme
INSTALL. Na iPhone-u piše Share → Add to Home Screen, a u ostalim browserima meni ⋮ → Install app.
U igri otvorenoj sa početnog ekrana baner se ne prikazuje. Fullscreen koji igra uključi na dodir u
kartici browsera se ne računa kao instalirana igra.

## Šta se čuva na telefonu

| Šta                                         | Kako                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stranica (`index.html`)                     | Prvo mreža, pa novi deploy stiže pri sledećem otvaranju. Bez mreže, ili bez odgovora za 4 s, otvara se stranica sačuvana sa ovim build-om.                               |
| Kod build-a (hash u imenu, oko 3,6 MB)      | Čuva se pri instalaciji service worker-a i čita sa telefona. Novi build briše kod starog.                                                                                |
| Modeli, klipovi, slike i ikone iz `public/` | Ostaju između build-ova. Kad ih igra traži, server se samo pita da li se fajl promenio (ETag). Odgovor 304 ne preuzima ništa, a promenjen fajl se odmah preuzima i igra. |
| Google Fonts                                | Čuvaju se, pa meni i bez mreže ima ista slova.                                                                                                                           |

Bez mreže, ili bez odgovora servera za 3 s, igra koristi sačuvanu kopiju modela. Kad server odgovori da
je fajl promenjen, preuzimanje nema rok. Vercel ETag je MD5 sadržaja (proveren za
`shaquille_oneal.glb` i `icon-512.png`), pa isti fajl u novom deploy-u daje 304.

Na telefon ide samo ono što igra stvarno traži: Shaq, Chuck, čisti klipovi, lopta i portreti, oko
32 MB. Veliki izvorni GLB-ovi i arhive iz `public/models` se ne preuzimaju. Fajl izbačen iz
`public/` briše se sa telefona kad stigne sledeći build.

## Ažuriranje

Telefon pri svakom otvaranju proverava `sw.js`. Novi build instalira svoj service worker u
pozadini. On odmah preuzima igru (`skipWaiting`, `clients.claim`) i briše kod starog build-a.
Stranica sa mreže već učitava novi kod, pa novi deploy ne čeka zatvaranje aplikacije.

## Staging

Na staging adresi telefon mora biti prijavljen na Vercel. Instalirana staging aplikacija na
Androidu deli kolačiće sa Chrome-om. Produkcija nema prijavu.
