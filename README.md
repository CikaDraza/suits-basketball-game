# SUITS — The Last Dance

Browser košarkaška igra: React 19, React Three Fiber, Three.js, Rapier i Zustand.

Za razvoj i kompletne provere koristi Node.js 24 i npm. Build podržava Node.js 22.13+, ali test komanda koristi Node 24 opciju `--test-isolation=none`.

```bash
npm ci
npm run dev
```

Development URL: `http://localhost:5173/game/`.

`npm run debug` pokreće istu igru sa otvorenim [Gameplay Debug panelom](docs/gameplay-debug.md):
pravci LS i RS uživo i snimanje kontrola, radnji i animacija u JSON.

```bash
npm run check         # TypeScript, ESLint, unit testovi i formatiranje
npm run build         # produkcioni build u dist/
npm run test:browser  # browser regresije: input, igranje, resursi i mobilni prikaz
```

Za browser testove prvo instalirati Chromium: `npx playwright install chromium`.
Postojeći Chromium može se zadati preko `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.
`PLAYWRIGHT_BASE_URL` omogućava iste testove nad pokrenutim produkcionim preview-om.
Playwright automatski pokreće lokalni server kada već nije pokrenut.

Kontrole: WASD/strelice za kretanje, Space/R za šut ili odbranu, Q/J za post/spin,
E za inbound, Escape za pauzu/nastavak. Na gamepadu je inbound zasebno ✕ / A,
Square/X šut, a L1/LB stav. Z/C biraju anatomsku levu/desnu ruku na tastaturi.
U odbrani desna palica prati telo i kameru: levo/desno otvara odgovarajuću ruku
sa dlanom napred, a nazad naslanja jednu podlakticu. Držanje napred uz protivnika gura
ga jednom podlakticom, a dalje od njega ili protiv šuta podiže obe ruke. Dva brza poteza
napred odguruju protivnika obema rukama. Između poteza vrati palicu u neutralu.
Neutralni položaj spušta ruke;
obe podignute ruke računaju se kao contest. Četiri Axis smera mogu se podesiti
odvojeno u napadu i odbrani.

Desna palica prati telo igrača i kameru: ka strani lopte daje dva brza bočna
odskoka istom rukom, na suprotnu stranu crossover, napred tri brza prebacivanja
ispred tela, nazad jedno iza leđa. Dva brza poteza nazad daju tri prebacivanja
iza leđa i završavaju na suprotnoj ruci od početne. Vrati palicu u sredinu između
poteza. Pun otklon leve palice pri ovim driblinzima nosi 90% rizika od gubitka
kontrole lopte. U gamepad podešavanjima postoje četiri smera desne palice,
svaki isključivo kao Axis; zasebno mapiranje leve/desne ruke je uklonjeno.
Na telefonu se u landscape prikazu koriste LS za kretanje, RS za dribling i
ruke u odbrani, i □/△/○/✕. Posle gubitka poseda u otvorenoj igri igrač može odmah
da hoda ili trči uspravno. L1 menja post stav u napadu i uključuje niski stav u
odbrani. Ulazna animacija završava sa obe ruke iznad glave. LS u stavu pomera samo
noge, a ramena i ruke ostaju u pozi stava. RS ili □/X preuzimaju ruke i
prekidaju ulaz u niski stav. U neutralnom položaju kontrole ruku šake se spuštaju
pored kukova. R1 bez smera
ostavlja animaciju i završnu pozu aktivnim. U niskom stavu drži R1 i
usmeri LS bočno za brzo klizanje, dok grudi ostaju okrenute ka protivniku. Usmeri
LS napred ili nazad uz R1 za izlazak u trk kada nema aktivnog guranja ili
blokiranog prilaza. RS radi i pri klizanju. Kad ga pustiš, šake se spuštaju
pored kukova, sa dlanovima ka protivniku. Dvaput brzo dodirni R1 da ostane
uključeno posle puštanja. Crveno dugme sa kvačicom označava zaključano trčanje.
Sledeći dodir ga otključava, a dugme i dalje radi dok ga držiš. LS vodi poteru
za slobodnom loptom. RS upravlja rukama, a lopta se preuzima po postojećim
pravilima dometa, visine i vremena. Ciljna brzina trčanja je 2,25× osnovna brzina
hoda pri istom unosu. Puna energija traje približno 13,5 m trčanja. Ubrzano klizanje
ima ciljnu brzinu 2,5× normalnog kretanja u niskom stavu i troši 2× više energije
u sekundi pri istom otklonu koji troši energiju. Fizički R1/RB radi dok ga držiš.
Veza „Trčanje“ može zasebno da se podesi za napad i odbranu u Pause → Controls.

Svaki početak i restart ide sa leve aut linije. Ko postigne koš zadržava posed;
aut pripada protivniku poslednjeg igrača koji je dodirnuo loptu.
Na autu se oba igrača bez stava kreću slobodno i uspravno i mogu da trče, a RS
pomera ruke i primaocu. L1, Q/J ili dugme za stav uključuje stav: primalac
zagrađuje, a branilac ulazi u niski stav, gura i bori se za loptu. Loptu iza linije
drži zamišljeni igrač iznad glave i ubacuje je odozgo. Primalac na RS pokazuje gde
je hoće. Levo ili desno podiže tu ruku u stranu i lopta ide pravo u nju. Napred
podiže obe ruke i lopta ide lobom preko vrha. Pokazana ruka važi još 1 s posle
puštanja palice, a ✕/E traži dodavanje. Bez pokazane ruke lopta ide u grudi ili
lobom preko branioca, kao ranije. Na R se preseca samo blizu primaoca, ne kod aut
linije. Ruku koju predugo drži CPU branilac pročita posle 0,45 s i stane ispred nje.
CPU primalac pokaže ruku 0,6 s pre zahteva, pa i ti možeš da je pročitaš. Ako
branilac stoji kod lopte (do 1,5 m), lob ide velikim lukom i R ga ne preseca dok se
penje.

[Analiza strukture, primenjena pravila i rezultati provera](docs/code-review.md).

[Motion Analysis API: lokalno pokretanje i serverski OpenAI ključ](server/README.md)
— [MOTION-AI-1A izveštaj](docs/motion-ai-1a.md).

[Motion Analysis na Vercelu: Functions, kompaktan paket i zaštićen API](docs/motion-ai-vercel-foundation.md).

[Q stav: uzrok propadanja i ispravka oslonca stopala](docs/q-stance-fix.md).

[Shaq: popravka težina prstiju u GLB-u](docs/shaq-finger-skinning-fix.md).

[Taktičko ubacivanje: pokazana ruka, putanje, fizički odskoci i presecanje na R](docs/tactical-inbound.md).

[Zagrađivanje: kontaktna ruka, traženje lopte i koraci unazad](docs/post-motion-fix.md).

[Dvoručni hvat u post stavu i tap za jab step](docs/held-ball-fix.md).

[Gameplay Foundation v2: plan, status S00–S16 i regresioni baseline](plan.md).

[S01: ceo ciklus driblinga, kalibracija i stvarni rezultati provere](docs/gameplay/S01_IMPLEMENTATION_REPORT.md).

[Korekcija driblinga prema povratnoj informaciji: opružanje, laktovi i crossover](docs/gameplay/DRIBBLE_FEEDBACK_FIX.md).

[DRIBBLE-1: smer palice, trajni izbor ruke i zaštićeni post-up](docs/gameplay/DRIBBLE_1_IMPLEMENTATION.md).

Shaq sada podrazumevano koristi odobreni walking model; razvojni URL parametar
više nije potreban. [Arhiva modela, production/staging i provere release-a](docs/release-and-staging.md).
