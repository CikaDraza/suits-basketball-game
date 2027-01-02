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

Igra se instalira na početni ekran telefona (PWA). Otvara se preko celog ekrana, u landscape
položaju, i radi bez mreže kad se jednom pokrene sa mrežom. Android Chrome: INSTALL APP u meniju
pauze, ili meni ⋮ → Install app. iPhone Safari: Share → Add to Home Screen.
[Instalacija, rad bez mreže i ažuriranje](docs/pwa.md).

Za browser testove prvo instalirati Chromium: `npx playwright install chromium`.
Postojeći Chromium može se zadati preko `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.
`PLAYWRIGHT_BASE_URL` omogućava iste testove nad pokrenutim produkcionim preview-om.
Playwright automatski pokreće lokalni server kada već nije pokrenut.

Kontrole: WASD/strelice za kretanje, Space/R za šut ili odbranu, Q/J za post/spin,
E za inbound, Escape za pauzu/nastavak. Na gamepadu je inbound zasebno ✕ / A,
Square/X šut, a L1/LB stav. Z/C biraju anatomsku levu/desnu ruku na tastaturi.
U odbrani (i za oba igrača u autu) desna palica se čita prema protivniku, onako kako ga ekran
pokazuje: linija ide od grudi branioca do grudi protivnika kroz kameru, kao kod šuta prema
obruču. Ne zavisi od toga kuda je telo okrenuto dok hoda. Levo/desno od te linije ispruža tu
ruku u stranu sa dlanom napred, a nazad, od protivnika ka košu, podiže obe ruke. Držanje ka
protivniku uz njega gura ga jednom podlakticom, a dalje od njega ili protiv šuta podiže obe
ruke.
Podlaktica na protivniku ga zaustavlja i pre nego što se grudi dodirnu (najviše 0,55 m/s
ka braniocu), dok je naslonjena polako ga odguruje, a svako snimljeno ponavljanje ga gurne
oko 0,3 m. Bočno, uz podlakticu, protivnik prolazi skoro punom brzinom.
Guranje obema rukama: drži dugme za stav (L1/LB, Q/J) i dvaput brzo pritisni R1/RB. Kad
šake stignu do sakoa, gornji deo tela gurnutog ide unazad, pa se tetura skoro metar.
Dok držiš dugme za stav, dva dodira R1 na telefonu ne zaključavaju trčanje. Pritisak na
dugme za stav uključuje stav. U stavu ga isključuje tek kad dugme pustiš, osim ako si
dok ga držiš gurnuo. Neutralni položaj spušta ruke;
obe podignute ruke ometaju šut samo na vreme, ispred šutera i licem ka njemu (pravila su
niže, uz blokadu). □/X (Space/R) pokreće pokušaj izbijanja. Kada napadač igra leđima, a
branilac je iza njega, ruka ide nisko. Pri šutu, visokoj lopti ili napadu licem ka košu ide
visoko. Zamah traje 1,1 s. Kontakt je na 0,65 s, uz usklađivanje sa odskokom pri driblingu.
Sledeći zamah može 0,35 s posle prethodnog. Dok zamahuje, branilac se kreće četvrtinom brzine i
ne može u sprint, pa ga napadač lakše prođe. Dalje od 1,8 m od napadača dugme ne menja
ni telo ni ruke: igrač hoda ili trči kao i pre, gleda kuda ide i ne usporava. Uspravan
branilac ni držanim dugmetom ne ometa šut. U niskom stavu, dok ne zamahuje, držano dugme diže
obe ruke iznad glave, i to ometa šut. Dugme nema zvuk. Na driblovanu loptu ide bliža ruka: prvi zamah
samo nađe ruku i mesto lopte, drugi je izbija ako napadač nije pomerio loptu ni promenio
ruku. Na loptu u rukama naizmenično desna pa leva, a izbija retko; ako je napadač okrenut
leđima, lopta koju drži ostaje zaštićena izvan igre u postu. Lopta podignuta za šut se udara na svojoj visini i izbija u
pola slučajeva. Kad zamah izbije loptu iz ruku, u pola slučajeva ona se samo vrati
napadaču: driblovana lopta udari o pod i vrati mu se u ruku, šut mu je izbijen pre nego što
je krenuo, a on je 0,3 s iz ravnoteže. U drugoj polovini lopta je izbijena u teren: ide
nadole, 4 m/s ka braniocu i pored njega, na stranu ruke kojom je izbio (±20°). Napadač je
0,9 s ne može da podigne, a branilac je 1,5 s automatski prati. CPU zadržava svoju verovatnoću
krađe. Za slobodnu loptu koja stoji ili se kotrlja po parketu usmeri LS ka njoj. Igrač se
saginje i preuzima posed tek kada dohvati loptu. Ako ona ode izvan dometa, ostaje slobodna.
Sudar tela: igrači se sudaraju trupom, a ne kapsulom. Trup je zaobljena kutija široka kao
ramena sa spuštenim rukama, a duboka kao sako (Shaq 25 cm, Chuck 26 cm na svaku stranu), i
okreće se sa igračem. Grudi uz grudi tela se dodiruju na 0,51 m, rame uz rame na 0,84 m.
Kapsula drži igrača na podu i odbija loptu. Lopta koju drži obema rukama ispred grudi je
čvrsta za drugog igrača. Bump čeka da se trupovi dodirnu (4 cm) i dolazi samo iz sprinta
ili iz posta. Običan hod u drugog igrača nije bump: tela se trljaju, a igrač se naslanja
najviše 1 m/s ka njemu. Prvi dodir u hodu označen je tihim zvukom i malim krugom na podu,
bez trešnje kamere. Igrač koga drugi pritiska (leđima u postu ili grudima) naginje se
nazad u njega. Što jače gura, to teže klizi bočno (trenje), a prolaz uz rame ga
skoro ne uspori. Jedan naboj daje jedan bump: dok pritisak traje, tela ostaju oslonjena, a
novi bump traži da popustiš pa ponovo pritisneš. Postavljen branilac (stav licem ka
napadaču, charge ili podlaktica na njemu) zaustavlja naboj u grudi: napadač primi težinu
i dalje se samo naslanja. Protiv igrača sa loptom (osim u postu) postavljen je i uspravan
branilac koji mu je zatvorio put do koša (pravila su niže, uz zakucavanje). Branilac u stavu koji LS-om pritiska čoveka sa loptom, i u leđa
i u grudi, ostaje na njemu umesto da isklizne pored. Kad palica gura uglavnom ka njemu (do
45°, a oslonac pušta tek preko 55°), a naslonjen je blizu sredine njegovih leđa ili grudi (do
25 cm, pušta tek preko 33 cm), grudi mu se poravnaju sa napadačem i pritisak ide pravo, bez
kruženja oko kuka (`defense.support`). Do 15° od pravca ka njemu (`slideAngle`) sve je
pritisak. Bočni deo palice ga vodi duž njegovih leđa ili grudi, poravnatog sa njim. Ispred
napadača (sa strane koša) korak preko njegove putanje ka košu zadržava punu brzinu duž
njegovog tela, i kad je napadač već na ramenu: deo ka napadaču ide najviše brzinom
naslanjanja (0,55 m/s), ostatak klizi uz njega, pa branilac može da ga preseče. Iza napadača,
ili kad napadač ode, palica ga vodi kuda pokazuje, a ograničen je samo deo pritiska ka
napadaču. R1 klizanje ide kuda palica pokazuje. Bočno za klizanje znači preko grudi ili, ispred
napadača, preko njegove putanje ka košu, pa radi i kad mu napadač okrene grudi, i dok ga
napadač leđima gura. Uspravan branilac između napadača i koša (`defense.guardFacing`) u hodu uzmiče
licem ka njemu; trk ga i dalje vodi slobodno. Kad do 1,5 m od igrača sa loptom pritisneš L1,
igra na 0,15 s ispravi pravac koraka ka napadaču, za najviše 6° (`defense.stanceAssist`;
`strength` 0 to isključuje). Dodir, korak uz njega ili od njega, guranje ili napadač koji
pređe na drugu stranu prekidaju ispravku. Dok pritiska, polako ga pomera unazad, Shaq Chucka oko 0,3 m/s
(`defense.hands.stanceLean` 1,5), osim ako se napadač isto toliko naslanja nazad. Prvi
dodir pritiska je tih dodir, a napadaču se trup zanjiše jednom. Četiri Axis smera mogu se podesiti
odvojeno u napadu i odbrani.

Desna palica prati telo igrača i kameru: ka strani lopte daje dva brza bočna
odskoka istom rukom, na suprotnu stranu crossover, napred tri brza prebacivanja
ispred tela, nazad jedno iza leđa. Dva brza poteza nazad daju tri prebacivanja
iza leđa i završavaju na suprotnoj ruci od početne. Vrati palicu u sredinu između
poteza. Palica zadržana 0,35 s u jednom smeru je šut, a smer se čita u odnosu na obruč
onako kako se vidi na ekranu: od grudi igrača do obruča gore u vazduhu, kroz kameru igre (ne
prema tački na podu ispod obruča). Sa vrha reketa RS gore je ka košu, a RS desno desno od
koša. Ka košu klasičan šut, levo ili desno hook tom rukom, od koša floater u reketu ili
dribling i dva koraka unazad van njega kod oba igrača. Uz dribling i
držan sprint (R1), □/X ili palica zadržana ka košu je dvokorak: u reketu polaganje, van
njega dva koraka pa klasičan šut sa obe ruke. Palica od koša je floater: ako je držanje
počelo van reketa, floater iz trka jednom rukom u kojoj je lopta, a u reketu floater iz
mesta. Uz držan ili zaključan sprint palica levo ili desno od koša je dvokorak u tu stranu,
paralelno sa osnovnom linijom, i iz posta, leđima okrenut košu: tokom drugog koraka se
postepeno okrene, pa pri šutu ramenima gleda u koš. Dvokorak ka košu se na koracima ne okreće,
jer igrač već gleda u koš. U skoku se polaganje okreće kao u snimku, pa ruka sa loptom ide ka
košu. Bez kontakta sa braniocem dvokorak ka košu ide 1,5 puta brže, a metar sa
njim; uz kontakt ide sporije, brzinom snimka. Leva palica bira samo pravac dvokoraka: dok je držana, kroz korake, šut i doskok
igrača ne okreće i ne pomera. Čim doskoči, ista palica ga odmah vodi, za odbijenu loptu ili nazad u odbranu. Taj bočni dvokorak ide 25% brže od pravog (snimak 1,5625×),
pa se oba koraka odigraju dok se puni metar. Polaganje ide upola nižim lukom. Otvoren
dvokorak blizu koša (do 3,2 m od obruča, branilac dalje od 1,6 m i ne ometa) ima šire zeleno
polje, 0,1 s ranije i 0,15 s kasnije, i takvo se vidi na metru; pušten u njemu ulazi bar u
90% slučajeva.
Zakucavanje iz dvokoraka: uz držan sprint (R1) i RS zadržan ka košu igrač ne mora da pušta
palicu. Ako je put do koša otvoren, igrač
prvo ide driblingom i sprintom pravo ka košu, i bez leve palice, dok ne priđe na 3,4 m, pa
ulazi u dvokorak. Kad metar dođe do zelenog, a igrač je bliže od 2,3 m od obruča i put je i
dalje otvoren, dvokorak prelazi u zakucavanje: skok sa loptom, obe ruke, visi na obruču i
povuče konstrukciju koša. Ako se put zatvori, dvokorak kreće odmah i ostaje dvokorak, koji se
šutira puštanjem palice.
Ako □/X ili RS pustiš pre zelenog polja, to je finta šuta: lopta za 0,18 s ode do čela i za
0,26 s se vrati u ruke (`shots.fake`), i kad je metar tek krenuo. Ako ih držiš i posle zelenog,
dvokorak, hook ili floater ode sam kad animacija dođe do vrha, a dvokorak pravo ka košu blizu
otvorenog koša (do 2,3 m) tada prelazi u zakucavanje. Bočni dvokorak (RS levo ili desno od koša)
nikad ne prelazi u zakucavanje: na vrhu koraka šutira, sa preciznošću koju metar tada ima. Pun otklon leve palice pri ovim driblinzima nosi 90% rizika od gubitka
kontrole lopte. U gamepad podešavanjima postoje četiri smera desne palice,
svaki isključivo kao Axis; zasebno mapiranje leve/desne ruke je uklonjeno.
Na telefonu se u landscape prikazu koriste LS za kretanje, RS za dribling i
ruke u odbrani, i □/△/○/✕. Skok (△/Y na gamepadu, F na tastaturi) radi samo bez lopte: na
blok igrača sa loptom, na šut ili dodavanje u vazduhu i za odbijenu loptu iznad 1,7 m. Sa
loptom u rukama dugme za skok ne radi ništa. Zakucavanje se blokira skokom sa zakucavačem:
branilac koji je u vazduhu dok lopta ide nagore, na manje od 0,8 m od nje i sa rukom
(1,33 × visina + skok) iznad nje, izbija loptu i ona postaje slobodna. Ko skoči u trenutku
izbačaja, kasni: lopta je već iznad njegovog dometa. Skok branioca do 2,7 m od šutera
računa se i kao ometanje šuta, po istoj meri položaja kao podignute ruke (niže). Šut iz mesta, dvokorak, hook i floater blokira branilac koji
je u trenutku izbačaja (lopta kod čela, kod dvokoraka na drugom koraku) u vazduhu, bar 10 cm
od poda, i stoji na liniji od lopte ka košu: do 1,4 m ispred lopte i do 0,35 m sa strane te
linije za punu blokadu. Lopta je izbijena 0,08 s posle izbačaja nazad u teren, od koša,
4,5 m/s nadole. Ko je na liniji, ali skoči prerano (pada) ili prekasno (još se spušta u
čučanj ili se tek odvaja od poda), šut ne blokira, ali mu oduzme još do 0,4 (pored do 0,38 za
sam skok ispred njega). Skok u trenutku izbačaja kasni i ne menja ništa. CPU branilac kada vidi zakucavanje u 60% slučajeva priđe
zakucavaču i skoči kad metar dođe između 0,2 i 0,6 s, pa ga finta šuta podigne u vazduh.
Skok u blokadu (na igrača sa loptom ili na njegov šut dok lopta ide nagore) u odrazu odnese
pola energije (`blockJumpCost`), pa igrač posle njega može i dalje da se kreće. Skok u blokadu
je moguć samo sa više od 90 energije (`blockJumpEnergy`). Isto važi i za CPU.
Skok za odbijenu loptu ili dodavanje ne troši energiju.
Ometanje šuta sa poda: obe ruke iznad glave, onako kako ih model pokazuje (RS od protivnika,
RS ka njemu van dometa podlaktice ili dok šutira, □ držano u niskom stavu bez zamaha, CPU kad
ometa), oduzimaju šuteru do petine šanse (`shots.contest.groundShare` 0,2, relativno: 50%
postaje 40%). Puno samo ako su ruke gore bar 0,25 s pre izbačaja (`contest.raise`), ako
branilac stoji ispred šutera, do 0,8 m od njegove linije ka košu i do 1,8 m od njega, i ako je
grudima okrenut ka njemu. Dalje od linije (do 1,6 m) ili od šutera (do 2,7 m) ometa sve
slabije, a iza šutera, bočno okrenut ili sa rukama podignutim tek u izbačaju ne ometa. Podlaktica
u leđima, raširene ruke, guranje, charge i zamah na loptu ne ometaju šut. Skok ispred šutera
oduzima apsolutno, do 0,38, a ruke sa poda se tada ne računaju: jedna odbrana se računa
jednom. Ista mera važi za igrača i za CPU, a stanje oba igrača čita se iz istog koraka.
Zatvoren put: uspravan ili u stavu, branilac koji stoji na podu (ne trči), grudima okrenut ka
napadaču, ispred njega i do 1 m od njegove linije do obruča, zatvara mu put, i sa spuštenim
rukama. Ako stoji dalje od 1,5 m od obruča (`shots.closedPath.rimDistance`, mereno po podu od
branioca do obruča), nema zakucavanja, ni iz mesta ni iz dvokoraka: koraci se zaustave na
njegovim grudima, a polaganje i dalje ide. Bliže od 1,5 m napadač zakucava preko njega:
branilac primi udarac i malo se pomeri, a zakucavanje ulazi u 80% slučajeva kad su mu ruke na
vreme gore (0,99 − 0,38 × 0,5), a inače u 99%. Kad se put u šutu zatvori, ostaje zatvoren dok
branilac ne uđe 0,2 m preko te granice (`closedPath.band`), pa se izbor ne menja na granici.
Branilac iza napadača, daleko u strani ili još u trku ne zatvara put, koliko god bio blizu.
Posle gubitka poseda u otvorenoj igri igrač može odmah
da hoda ili trči uspravno. L1 menja post stav u napadu i uključuje niski stav u
odbrani. Sa loptom L1 okrene igrača na jednoj nozi, isto kao okret pred šut: noga na strani
okreta stoji, a druga ide u krug. Prvi pritisak ga okrene leđima košu, a sledeći licem ka
košu. Šut u toku tog okreta ga prekida i odmah kreće. Ulazna animacija podigne obe ruke iznad glave, pa ih istim snimljenim pokretom
spusti u raširene ruke i tu ostaje. LS u stavu pomera samo noge, a ramena i ruke ostaju
u pozi stava. RS ili □/X preuzimaju ruke i prekidaju ulaz u niski stav. Kod oba igrača ruke
tada uzimaju poze iz snimljenog stava: neutralno su raširene levo i desno, RS u stranu
ispruži tu ruku dok je druga nisko ili na protivniku, a RS od protivnika podiže obe ruke. R1 bez smera
ostavlja animaciju i završnu pozu aktivnim. U niskom stavu drži R1 i
usmeri LS bočno za brzo klizanje, dok grudi ostaju okrenute ka protivniku. LS napred
ili nazad uz R1 ga ne diže iz stava: ide u stavu, brzinom stava. Iz stava izlazi samo
na L1: pritisni ga u stavu i pusti, pa uz R1 odmah trči. RS radi i pri klizanju. Kad ga pustiš, oba igrača vraćaju raširene ruke. Dvaput brzo dodirni R1 da ostane
uključeno posle puštanja. Crveno dugme sa kvačicom označava zaključano trčanje.
Sledeći dodir ga otključava, a dugme i dalje radi dok ga držiš. Šut gasi zaključan ili
držan R1: posle šuta igrač hoda dok ponovo ne pritisneš R1 (na gamepad-u ga prvo pusti).
LS vodi poteru
za slobodnom loptom. RS upravlja rukama, a lopta se preuzima po postojećim
pravilima dometa, visine i vremena. Ciljna brzina trčanja je 2,25× osnovna brzina
hoda pri istom unosu. Puna energija traje približno 13,5 m trčanja. Ubrzano klizanje
ima ciljnu brzinu 2,5× normalnog kretanja u niskom stavu i troši 2× više energije
u sekundi pri istom otklonu koji troši energiju. Fizički R1/RB radi dok ga držiš.
Kad se energija potroši do nule, igrač ne može da trči, da klizi ni da skoči dok ne povrati
bar 15 (`player.exhaustedThreshold`). Sve ostalo radi isto: hod istom brzinom, ruke, šut,
guranje. Nema više zanošenja i drmanja od umora ni ispadanja lopte iz ruku.
Veza „Trčanje“ može zasebno da se podesi za napad i odbranu u Pause → Controls.

Svaki početak i restart ide sa leve aut linije. Ko postigne koš zadržava posed;
aut pripada protivniku poslednjeg igrača koji je dodirnuo loptu.
Na autu se oba igrača bez stava kreću slobodno i uspravno i mogu da trče, a RS
pomera ruke i primaocu. L1, Q/J ili dugme za stav uključuje stav: primalac
zagrađuje, a branilac ulazi u niski stav, gura i bori se za loptu. Primalac bez lopte
se odguruje isto kao branilac: drži L1 i dvaput brzo pritisni R1. Lopta čeka na parketu
iza linije, u crvenom prstenu koji se polako okreće. Zamišljeni igrač je ubacuje iznad
glave, odozgo. Primalac na RS pokazuje gde je hoće. Levo ili desno podiže tu ruku u
stranu i lopta ide pravo u nju. Napred podiže obe ruke i lopta ide lobom preko vrha.
Pokazana ruka važi još 1 s posle puštanja palice, a ✕/E traži dodavanje. Na telefonu
tada pulsira ✕ u kontrolama. Bez pokazane ruke lopta ide u grudi ili
lobom preko branioca, kao ranije. Na R se preseca samo blizu primaoca, ne kod aut
linije. Ruku koju predugo drži CPU branilac pročita posle 0,45 s i stane ispred nje.
CPU primalac pokaže ruku 0,6 s pre zahteva, pa i ti možeš da je pročitaš. Ako
branilac stoji kod lopte (do 1,5 m), lob ide velikim lukom i R ga ne preseca dok se
penje, i kad primalac pokaže ruku u stranu: tada lob ide u tu ruku, nikad pravo kroz
branioca kod lopte.

[Analiza strukture, primenjena pravila i rezultati provera](docs/code-review.md).

[Motion Analysis API: lokalno pokretanje i serverski OpenAI ključ](server/README.md)
— [MOTION-AI-1A izveštaj](docs/motion-ai-1a.md).

[Motion Analysis na Vercelu: Functions, kompaktan paket i zaštićen API](docs/motion-ai-vercel-foundation.md).

[Q stav: uzrok propadanja i ispravka oslonca stopala](docs/q-stance-fix.md).

[Zajednička biblioteka animacija, standard skeleta i dodavanje igrača](docs/animation-library.md).

[Shaq: popravka težina prstiju u GLB-u](docs/shaq-finger-skinning-fix.md).

[Taktičko ubacivanje: pokazana ruka, putanje, fizički odskoci i presecanje na R](docs/tactical-inbound.md).

[Zagrađivanje: kontaktna ruka, traženje lopte i koraci unazad](docs/post-motion-fix.md).

[Dvoručni hvat u post stavu i tap za jab step](docs/held-ball-fix.md).

[Shaq: snimljeni šut, okret na pivot nozi i šut metar](docs/shaq-shot.md).

[Shaq: hook, floater, step-back na RS, dvokorak iz sprinta, finta šuta i jab step](docs/shaq-moves.md).

[Gameplay Foundation v2: plan, status S00–S16 i regresioni baseline](plan.md).

[S01: ceo ciklus driblinga, kalibracija i stvarni rezultati provere](docs/gameplay/S01_IMPLEMENTATION_REPORT.md).

[Korekcija driblinga prema povratnoj informaciji: opružanje, laktovi i crossover](docs/gameplay/DRIBBLE_FEEDBACK_FIX.md).

[DRIBBLE-1: smer palice, trajni izbor ruke i zaštićeni post-up](docs/gameplay/DRIBBLE_1_IMPLEMENTATION.md).

Shaq sada podrazumevano koristi odobreni walking model; razvojni URL parametar
više nije potreban. [Arhiva modela, production/staging i provere release-a](docs/release-and-staging.md).
