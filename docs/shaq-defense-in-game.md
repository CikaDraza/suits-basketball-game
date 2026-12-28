# Shaq defense — Q komanda i prelazi u igri

Faza 4 povezuje `SHAQ_DEFENSE_SEQUENCE_V01` iz `ANIMATION_PATHS.shaq.defense`
sa postojećom komandom za stav. Nije potrebno uključivati eksperimentalni URL
parametar. Originalni model, walking klip i `importedWalk.ts` ostaju isti.

## Ponašanje

- **Shaq bez lopte: Q ili L1** odigrava celu odbrambenu sekvencu jednom. Kad
  podigne obe ruke iznad glave, isti snimljeni pokret pušta unazad (`returnRate`,
  1×) do raširenih ruku (`spreadTime`, 3,55 s) i tu ostaje: spušten stav, ruke
  levo i desno od tela. Ponovni pritisak izlazi iz stava kad se dugme pusti; ako
  je dok je držano došlo do guranja obema rukama (drži stav + dvaput R1), stav
  ostaje. Sprint ga ne diže iz stava: uz R1 LS bočno je brzo klizanje, a napred ili
  nazad ide u stavu, brzinom stava.
- **Shaq sa loptom: Q** zadržava postojeći post-up, kontrolu lopte i hand IK.
  Novi defense klip se tada ne primenjuje.
- **Kretanje u stavu:** LS predaje samo noge hodu: ramena i ruke nastavljaju klip i
  zadržavaju njegovu pozu. RS ili Square/X contest preuzimaju ruke, prekidaju klip
  i ostavljaju niski stav.
- **Izbijanje lopte na Square/X** (`src/game/entities/swipeArm.ts`): jedna ruka po
  zamahu, 1,1 s (`defense.swipe`). Ruka koja zamahuje uzima kadar `overheadTime`
  (`poseFrame('overhead', …, ruka)`), druga kadar `spreadTime`. Arm IK zatim samo vodi
  dlan: do `slapFrom` (0,45 s) na visinu glave, iznad lopte (najmanje `above`, 0,5 m),
  pa za 0,2 s odozgo dole na vrh lopte do `hit` (0,65 s), dlanom nadole, i dalje ka
  struku (najmanje 15 cm) dok se ruka vraća. Visine glave i struka su kosti `Head` i
  `Hips` modela, kako igrač u tom trenutku stoji. Driblovana
  lopta se gađa na visini ruke koja dribla (`dribbleHandHeight`), a podignuta za šut
  na svojoj visini. Uspravan Shaq ne dohvata driblovanu loptu u visini kuka: ruka se
  ispruži ka njoj.
  R1 u mestu, držan ili zaključan, ostavlja klip ili završnu pozu aktivnim.
  Bočni LS uz R1 daje brzo klizanje. Napred ili nazad uz R1 može da pređe u trk
  kad nema aktivnog guranja.
- **Komande za ruke:** posle prekida klipa ruke uzimaju kadrove iz samog klipa
  (`importedDefense.arms`), a ne ručno podešene uglove. Neutralni RS drži obe ruke
  raširene (kadar `spreadTime`). RS od protivnika, ka košu, podiže obe ruke (kadar
  `overheadTime`, 4,95 s); prelaz ide snimljenim podizanjem, ubrzan
  `gestureRate` (3×). RS levo ili desno ispruža tu ruku preko arm IK-a, a druga
  uzima kadar `lowTime` (2,32 s): spuštena, na putu iz stava ka raširenim rukama,
  sa zglobom šake oko pola metra od kuka, a ne uz telo. Kad su trupovi bliže od
  `defense.hands.restArmGap` (12 cm), druga ruka podlakticom leži na protivniku,
  kao kod brace-a. Isto važi i kad branilac stoji uspravno, van stava. Chuck nema
  snimljen stav, pa mu druga ruka van kontakta visi kao i ranije. Podlaktica ka
  protivniku, guranje obema rukama i charge ostaju na arm IK-u i snimljenim
  guranjima.
- **Hvatanje, posed i posebni potezi:** odmah isključuju novi sloj. Čekanje
  sopstvenog inbound dodavanja, charge, jab, bite, spin, pad, stun i
  dunk zadržavaju postojeće poze i prioritete.
- **Zakucavanje** uzima ruke iz istog klipa: kadar `overheadTime` sa obe ruke
  gore, zajedno sa ključnim kostima i prstima (`poseFrame`, uvlači se za
  `animation.dunkGrip.armsBlend`, 0,12 s). Arm IK (`src/game/entities/dunkGrip.ts`)
  zatim samo spaja ruke na širinu lopte: u skoku je po jedan dlan sa svake
  strane lopte. Kad lopta prođe kroz obruč, šake je prate do obruča i za
  `gripBlend` (0,1 s) legnu na vrh prednje ivice, na širini lopte. Dlan je
  okrenut nadole, a prsti preko obruča, ka sredini. Lakat se savija kako ga
  drži snimljeni kadar. Telo visi onoliko visoko koliko je rukama potrebno da
  dohvate obruč skoro opruženim laktovima, 0,3 m ispred tačke hvata. Ljuljanje
  nogu i povlačenje obruča nadole su ostali isti. Chuck nema ovaj klip, pa
  njegove ruke polaze od postojeće poze i isti IK ih stavlja na loptu i obruč.
- **Pause** zamrzava sekvencu; Resume nastavlja. Sekvenca se pušta jednom za
  svaki pritisak dugmeta za stav (`stanceEntry`). Ako stav na trenutak nestane, a
  igrač je i dalje u istom stavu, nema novog čučnja: dug frame koji izgleda kao
  teleport, frame bez tla ili zadržan charge ostavljaju ga u smirenom stavu sa
  raširenim rukama, a ako su RS ili □ već preuzeli ruke, one ostaju njegove. Tek
  novi pritisak dugmeta za stav pušta ulaz od početka. Dug frame pri brzom
  klizanju samo ponovo postavlja stopala ispod tela. Chuck koristi proceduralni stav sa istim
  niskim položajem ruku.

Za najjednostavniji pregled otvori igru i iz menija izaberi **Training → Free
Movement → Start Training** sa Shaqom. Hodaj, pritisni Q, zaustavi se i sačekaj
celu sekvencu (~5,33 s), pa ponovo Q i hod. Isti Q radi bez lopte u duelu.

## Redosled primene

`createImportedDefense` prvo proverava kompatibilnost izvoza sa aktivnim
kosturom preko `bindAnimationClip`. Prikazuje se samo aktivni Shaqov klon.
Fajl animacije nosi samo kostur i klip (0,29 MB umesto 12,86 MB, vidi
[defense preview](shaq-defense-preview.md)); kostur ostaje u loader kešu i nikada se ne montira.

Reprodukcija vezuje 65 quaternion putanja u postojećem Character `useFrame`
prolazu. Klip animira ruke kroz završnu pozu. Proceduralni sloj preuzima ruke
posle prekida.
Izvorni position i scale track-ovi ne primenjuju se u gameplay-u: fizika
zadržava jedino vlasništvo nad pomeranjem kapsule, a dužine kostiju ostaju iste.
Pomeranje kukova po visini rešavaju postojeća poza i poravnanje đonova.
Sirovi preview i dalje može prikazati sve izvorne track-ove.

Pri ulazu/izlazu čuva se prethodna završna vidljiva poza, uključujući hod,
pa se tokom 0,3 s meša sa novom pozom. Gait, FK i foot IK formiraju osnovu,
novi sloj primenjuje rotacije, zatim hand/defensive IK imaju poslednju reč.

Podešavanja su u `src/game/data/game-config.json`, `animation.importedDefense`:
`blendDuration` je trajanje ulaznog/izlaznog prelaza, a `lowerBlendRate` brzina
mešanja uvezenih rotacija donjeg dela tela dok je sloj aktivan. `arms` bira kadrove
klipa: `lowTime` (spuštena ruka na putu ka raširenim, zglob šake oko 0,5 m od
kuka), `spreadTime` (raširene ruke, kraj mirnog dela 2,6–3,6 s), `overheadTime`
(početak mirnog dela sa rukama gore, 4,95–5,33 s), `returnRate` (brzina spuštanja
posle kraja klipa) i `gestureRate` (brzina prelaza između kadrova na RS).

Ruka koja drži kadar iz klipa izlazi iz arm IK-a postepeno, zajedno sa ključnom
kosti, pa nema skoka na kraju prelaza.

## Provere

Za EM proveru u lokalnom browseru, na mobilnim kontrolama izaberi Shaqa i pusti
protivnika da preuzme loptu. Testiraj van kontakta:

1. Dodirni L1 dok su obe palice u centru. Prati pokret obe ruke kroz sekvencu
   (~5,33 s): obe se podignu iznad glave, pa se istim pokretom spuste u raširene
   ruke i tu ostanu. Ponovi uz držan R1 tokom sekvence i probaj dvostruki dodir R1
   u završnoj pozi.
2. Otključaj R1, pomeri samo LS i pusti ga. Shaq ostaje nisko i korača, a ramena
   i ruke nastavljaju sekvencu i ostaju u njenoj pozi i posle puštanja LS.
3. Isključi pa ponovo uključi L1. Tokom sekvence pomeri samo RS levo, desno i
   nazad (od protivnika) pa ga pusti. Levo/desno ispruža tu ruku, a druga ostaje
   raširena; nazad podiže obe ruke. Posle puštanja obe ruke ostaju raširene.
4. U novom ulazu drži R1 i pomeri LS bočno. Proveri da noge odmah započinju
   ubrzano bočno klizanje u niskom stavu, dok ruke nastavljaju sekvencu.

```bash
node --import tsx --test --test-isolation=none tests/imported-defense.test.ts
npx playwright test tests/browser/imported-defense.spec.ts
```

CPU test koristi stvarne GLB fajlove pri 20/30/60/120 Hz. Proverava početak
prelaza iz vidljive poze, završetak bez petlje, predaju nogu gait-u, isključenje
pri prioritetnom stanju, reset i očuvanje pozicija/skala kostiju.
Browser testovi pokrivaju keyboard Q u Free Movement režimu, hod, ulaz/izlaz,
pauzu, završnu pozu, parket/kapsulu, komande za ruke, preuzimanje lopte i
Chuckov postojeći stav. Slike i `sequence.json` su u
`playtest/refactor/imported-defense-*/`.

Postojeći `getLocomotion(slot).importedDefense` i nazivi slojeva u motion audit-u
beleže primenjeni klip, vreme, fazu, težinu i broj primenjenih kostiju.
Ovo dopunjuje postojeće provere; [faza 5 — univerzalni Gameplay Debug](gameplay-debug.md)
prikazuje ove podatke zajedno sa komandama i stvarno prijavljenim završnim slojevima.
