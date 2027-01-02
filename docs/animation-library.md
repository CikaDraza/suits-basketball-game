# ANIMATION-LIBRARY-1 · Suits

[Arhitektura kretanja](motion-development-architecture.md) opisuje granicu između simulacije, poze i dijagnostike. Ovaj dokument opisuje klipove koje igra danas koristi, kalibraciju dva modela i postupak dodavanja igrača.

## Nalaz o skeletima

Shaq i Chuck imaju po **65 kostiju sa istim nazivima i roditeljima**. Potreban je retargeting. Direktno prepisivanje lokalnih rotacija menja smer prstiju stopala, položaj ramena i domet šaka. Imena u tabeli imaju prefiks `mixamorig`. Visine su u metrima u osnovnoj pozi modela.

| Merenje      |  Shaq | Chuck | Razlika lokalne rotacije |
| ------------ | ----: | ----: | -----------------------: |
| Hips         | 1,174 | 1,115 |                    4,23° |
| Spine        | 1,371 | 1,212 |                    9,09° |
| RightArm     | 1,775 | 1,633 |                   19,55° |
| RightFoot    | 0,161 | 0,129 |                   13,89° |
| LeftToeBase  | 0,027 | 0,016 |                  148,70° |
| RightToeBase | 0,027 | 0,016 |                  142,03° |

Najveća razlika lokalne pozicije je 0,10033 m na Spine, a skale 0,000040. Najveća razlika elemenata inverznih bind matrica je 1,9068. Za svaki model pojedinačno proizvod svetske matrice kosti u rest pozi i njene inverzne bind matrice odgovara bind matrici mreže uz grešku ispod 0,000009. Snimci odgovaraju referentnom rigu. Chuckov GLB ima samo sopstveni FaceDemo. Stare grane sa alternativnim pozama tela za Chucka su uklonjene. Kontrola lica ostaje odvojena.

## Tok podataka i izbor pokreta

1. U `src/game/assets/manifest.ts` su profili `CHARACTERS`, putanje i semantički ključevi `RECORDINGS`. Istorijski nazivi GLB fajlova ostaju zbog kompatibilnosti sa alatima. Hod je već spakovan uz prvi model. Učitava se jednom preko istog GLTF keša. Više klipova iz iste datoteke deli jedan URL.
2. `useAnimationAssets.ts` učitava resurse i prijavljuje neuspeh pojedinačnog snimka. Produkcioni PWA uključuje zajedničke URL-ove i individualne snimke. Alternativni potisak pod 45° služi za razvojni pregled.
3. `animationLibrary.ts` na početku rada kontrolera za svaki ID prvo traži `profile.overrides[id]`, zatim zajednički klip. Proverava kostur, bind, kanale, vremena i numeričke vrednosti. Odbijeni klip prijavljuje model, ID, datoteku i razlog. Ako nijedan kandidat ne prođe, kontroler ostavlja osnovnu pozu, postojeći hod i kontrolu šaka. Za krađe i podizanje ne pravi se veštački klip. Odsustvo jednog smera ne isključuje ostale pokrete.
4. `animationController.ts` pravi poseban skup slojeva, interpolatora, prelaza i satova za svaki slot. Dve kopije istog modela koriste odvojene kosti. Keš čuva nepromenljive kanale po identitetu učitanog modela i izvornog klipa, ID-u i strani. Pri promeni modela menjaju se i ključevi. Izmenjene poze iz frejma se ne koriste za računanje rest poze.
5. `Character.tsx` sklapa pozu. Hod prati pređeni put. Odbrana, blokada, šut, horog, polaganje, jab, potisci i tri nova pokreta imaju snimljene slojeve. Floater, šut iz dvokoraka i step-back koriste delove tih snimaka. Trčanje, vođenje lopte, igra leđima, pivot, spin i zakucavanje koriste postojeću zajedničku logiku kretanja, kontakta i poze. Zakucavanje koristi i kadar podignutih ruku. Simulacija upravlja položajem tela, skokom, okretom i posedovanjem lopte. Klip ne pomera dodatno Rapier telo.

## Standard i retargeting

Koristiti metre, Y nagore, +Z napred, +X ka levoj ruci, primenjene transformacije armature i isti lanac od `mixamorigHips` preko kičme, ramena, nadlaktica, podlaktica i šaka do prstiju. Obe noge imaju UpLeg, Leg, Foot, ToeBase i Toe_End. Tačan spisak i roditelje određuje referentni rig u `RECORDINGS.walk`. Provera se izvršava na odvojenom modelu pre prvog poziranja.

Direktno vezivanje dozvoljava razliku lokalnih pozicija do 0,1 mm, rotacija do 0,001 rad, skala do 0,0001 i elemenata svetskih matrica do 0,001. Veća razlika poza uz istu hijerarhiju pokreće prenos rotacija. Za svaku kost očuva se promena orijentacije u svetskom prostoru u odnosu na referentnu pozu. Dve konstantne promene baze oko lokalne rotacije izračunavaju se jednom po kosti. Dužine i skale ostaju ciljnog modela. Samo pomeraj kukova prenosi se u odnosu na njihove rest pozicije i odnos visina. Za suprotnu ruku kod krađe menjaju se parovi Left/Right i rotacija se preslikava preko sagitalne ravni.

Različit broj kostiju, drugačiji roditelji, neispravan bind, nestandardne ose korena ili različite jedinice zahtevaju pripremu modela pre uvoza. Dodatne twist kosti i proizvoljne hijerarhije zahtevaju zaseban profil prenosa ili normalizaciju u Blenderu.

## Kontakti i pravila poseda

Tri dostavljena kompaktna GLB-a zadržavaju ključeve originalnih izvoza. Koristi se po jedan pokret iz svakog snimka sa 60 uzoraka u sekundi. Indeksi kadrova počinju od nule.

| ID                | Početak | Kontakt | Kraj | Uslov                                                                      |
| ----------------- | ------: | ------: | ---: | -------------------------------------------------------------------------- |
| `stealHigh`       |      92 |     111 |  127 | Šut, finta, visoko podignuta lopta ili napadač licem prema košu            |
| `stealMid`        |     118 |     138 |  154 | Niža lopta, napadač igra leđima, branilac je iza njega                     |
| `pickupLooseBall` |      90 |     137 |  173 | Slobodna lopta do 0,30 m iznad terena i kretanje prema njoj u zoni dohvata |

`simulation/animationEvents.ts` definiše vreme događaja u sekundama simulacije. `handBallContact` se obrađuje jednom na prelasku markera. `footPlant` i `ballRelease` mogu dobiti sopstvena vremena. Postojeći šut i oslonac stopala i dalje koriste svoj sat. Za krađu je osnovni kontakt na 0,65 s tokom zamaha od 1,10 s. Pri običnom driblingu zamah se usklađuje sa najbližim vrhom odskoka. Isti taster pokreće obe krađe. Na kontaktu `Duel.ts` proverava trodimenzionalni domet, vlasnika, stanje igrača i postojeća pravila izbijanja. Moguć je promašaj, povratak lopte napadaču ili slobodna lopta.

Pri podizanju LS vodi igrača prema lopti, a pri prilasku igrač usporava i prati kotrljanje. CPU i kratka automatska potera posle izbijanja čuvaju postojeći način upravljanja. Na 0,46 s simulacija proverava zonu dlana prema položaju, smeru i dometu igrača. Ako se lopta pomerila ili ju je protivnik pokupio, nema dodele poseda. Pri uspehu lopta se podiže iz stvarne tačke kontakta do završetka pokreta na 0,94 s. Lopte u vazduhu koriste postojeća pravila hvatanja.

`importedContact.ts` koristi snimljeni trup, ruke i savijanje kukova. Postojeći rešavači nogu i šaka koriguju oslonac i cilj dlana u blizini markera. Provera u simulaciji koristi geometrijsku procenu dometa i ne zavisi od brzine iscrtavanja. Za buduću precizniju IK korekciju mesta proširenja su `apply` i `aim`.

## Novi igrač i novi snimak

1. Dodati optimizovan model, portret i ključ igrača u katalog, tip `Legend`, statistike, oblik trupa i parametre vođenja lopte u podacima igre. Registrovati model u manifestu i profilu, uključujući visinu kukova `hips` i horizontalni domet `reach` u metrima. Postojeći izbor igrača u meniju ostaje zaseban posao za svaki novi portret.
2. Ako su nazivi različiti, `boneMap` preslikava lokalni naziv na kanonski naziv na klonu. Izvorni GLB ostaje netaknut. Proveriti dlanove u `palmSockets.ts` i prilagoditi lokalne ose i tačke oslonca prema mreži šake.
3. Za novi snimak izvesti kompaktan GLB sa kanonskim nazivima i rest pozom, registrovati URL i ID u manifestu. Za individualni pokret uneti npr. `overrides: { shot: { path: 'models/animations/custom-shot.glb', clip: 'SignatureShot' } }`. Override istog ID-a mora koristiti isti raspored faza i markera. Za drugačiju tehniku ili potpuno nov događaj dodati odgovarajuće vremenske parametre i sloj kontrolera.
4. Za izmenjen domet, šut ili korake pokrenuti `node --import tsx scripts/measure-rig-contacts.mjs chuck` sa odgovarajućim ključem. Registrovati izlaz u `simulation/contactPaths.ts`. JSON sadrži samo položaje lopte u milimetrima. Putanja tela i vreme izbačaja ostaju zajednički. Referentne putanje su u `shaq-shot-path.json` i `shaq-moves.json`.
5. Pokrenuti `npm run check`, `npm run build` i `npm run test:browser`. Posebno proveriti dve instance istog igrača, prelaze, razmak dlana i površine lopte, oslonac đonova, oba smera koraka i kontakt sa protivnikom. Za GPU test na Linuxu dostupan je `PLAYWRIGHT_NATIVE_GPU=1`.

## Ograničenja i Blender

Za sadašnji par nema obavezne prerade u Blenderu. U samom snimku saginjanja dlan ostaje oko 0,65 m iznad poda. Igra prenosi nagib kukova i spušta karlicu uz oslonjene noge. Za samostalan klip koji radi i izvan igre ručno proveriti Hips, oba UpLeg/Leg, RightForeArm i RightHand oko kadra 137. Pri izvozu treba sačuvati oslonac oba stopala i dovesti desni dlan na gornju površinu lopte prečnika 26 cm. Kod polaganja i horoga postoje mala propadanja đona u izvornom pokretu, do oko 4 cm u uzorkovanim pozama. Igra podiže pozu samo kada đon prolazi kroz teren i čuva fazu leta. Pri promeni riga posebno pregledati Foot i ToeBase. Provera poznatih poza ne garantuje kontakt pri svakom sudaru ili brzom skretanju.

## Provera na razvojnoj mašini, 2. januar 2027.

Pri izlasku iz igre leđima Chuckova desna šaka je tokom odskoka ostajala do 25,26 mm od zadatog položaja. Parametar `ballControl.postDribble.chuck.drop` je smanjen sa 0,21 na 0,195 m. Prilagođava samo povlačenje šake između kontakata. Putanja lopte i prag testa od 25 mm ostaju isti.

U kontrolisanoj proveri krađe s leđa sa istim slučajnim brojevima oba igrača izbijaju loptu sa 0,53 m razmaka između centara, samo Shaq sa 0,62 m i nijedan sa 0,75 m. Ishod zavisi i od ugla i strane lopte. Ove vrednosti važe za postavku iz `tests/animation-events.test.ts`.

Na oba skeleta su u uzorkovanim pozama na markeru razmak dlana od površine lopte i odstupanje najnižeg dela obuće od terena redom ispod 2 mm i 1 mm. Razlika položaja lopte u simulaciji i centra između dlanova pri pripremi šuta je ispod 1 cm u četiri proverene faze. Ove tolerancije se odnose na izolovanu pozu. Test u Chromium-u zaustavlja prvi prikazani kadar nakon markera podizanja, uz toleranciju 4,5 cm za dlan i 1,5 cm za đon.

Za ponavljanje pokrenuti razvojni server i `node scripts/benchmark-animations.mjs`. Za hardversko ubrzanje na Linuxu postaviti `PLAYWRIGHT_NATIVE_GPU=1`. Poređenje je rađeno sa revizijom `69b1595`, isti Chromium, mobilni prikaz 844 × 390, po tri merenja od četiri sekunde nakon zagrevanja i čišćenja memorije. Tabela daje medijane.

| Iscrtavanje | FPS pre | FPS posle | JS heap pre (MB) | JS heap posle (MB) |
| ----------- | ------: | --------: | ---------------: | -----------------: |
| GPU         |   60,36 |     60,35 |            66,03 |              70,74 |
| SwiftShader |   14,40 |     17,52 |            62,78 |              69,31 |

Obe verzije daju 56 poziva za crtanje i 40.779 trouglova. Tri nova snimka dodaju 1.083.008 bajtova u GLB datotekama. Razlike na softverskom rendereru variraju sa opterećenjem sistema. Rezultati ne mere memoriju grafičke kartice, zagrevanje ili performanse na fizičkom telefonu.
