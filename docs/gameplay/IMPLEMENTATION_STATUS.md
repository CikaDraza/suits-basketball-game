# Gameplay Foundation v2 — autoritativni status

**2027-01-02 · [ANIMATION-LIBRARY-1](../animation-library.md)** — Oba igrača koriste zajedničke snimke, sa prenosom na Chuckov skelet i kalibracijom lopte po modelu. Ranije napomene da Chuck nema snimke tela opisuju prethodnu verziju. Krađa i podizanje lopte proveravaju kontakt u simulaciji.

Istorijski korektivni slice (2026-11-08): **DRIBBLE-1A/B/C — Automated Verified**, na osnovi PR #1 /
`main` `e0e9cc5`, grana `feat/dribble-1`. Vodi se kroz
[specifikaciju](DRIBBLE_1_SPEC.md) i [izveštaj](DRIBBLE_1_IMPLEMENTATION.md).
S02/S04/napredni S06 se ne otvaraju ovim zahvatom; odobrene buduće gamepad mape
su zapisane u izveštaju, uz očuvanje sadašnjih akcija. Završno: check 106/106,
build PASS, pun browser paket 48/48. Vizuelni dokazi i granice navedeni su u
izveštaju; `Accepted` ostaje pending do korisničkog pregleda. Nema automatskog merge-a.

Datum provere: 2026-11-07. Referentni `main`:
`465f6e080f60bd6060f9f02b52e5f6dcec9e38d4`.

Ovaj fajl vodi napredak. Kanonski dokument je
[sačuvani korisnički predlog](SUITS_GAMEPLAY_FOUNDATION_V2_2026_11_07.md), a
[provera osnove i dopune](FOUNDATION_AUDIT.md) beleže razlike prema stvarnom kodu.
Prethodni commit-i `bd83a66` (Slice 2) i `465f6e0` (Slice 3) nisu oznake S02/S03
iz ovog novog plana.

## Poreklo dokumenta i istorijski opseg S00

Prilog „Gameplay Foundation v2 — Biomechanics, Physics, Basketball Skills & Controls“
primljen je 2026-11-07, 42.198 bajtova. SHA-256 originala:
`b86ec8bb1f80cda67bb78efa291e939775f1b2db64b708db785c0d65476004dc`.
Sadržaj predloga je sačuvan; Markdown format je usklađen sa Prettier-om. Dopune
zavisnosti su odvojene u auditu, umesto tihog menjanja korisničkih zahteva.

S00 je obuhvatio dokumentaciju, pregled i beleženje postojećih testova.
Nijedan S01–S16 gameplay zahvat nije deo S00. Grana za pregled:
`docs/gameplay-foundation-v2-s00`, commit `524aea9`. Nema direktnog push-a na `main`.

## Značenje statusa

`Planned → In Progress → Implemented → Automated Verified → Visual Verified → Accepted`.

- `Implemented`: isporučen opseg konkretnog slice-a, ne samo pomoćna klasa.
- `Automated Verified`: izvršene asertacije i regresije za taj opseg, uz zapis rezultata.
- `Visual Verified`: pregledani oba lika i potrebni pogledi/scenariji, uz navedene artefakte.
- `Accepted`: eksplicitno prihvaćen završen slice; zelen build sam ne daje taj status.

Delimično postojeća mehanika nije automatski završen novi slice. Rupe u dokazima
ostaju vidljive u [registru scenarija](SCENARIO_REGISTRY.md).

## Redosled i kontrolne kapije

| Slice | Opseg                                                 | Preduslovi za prihvatanje                               | Trenutni status                                                                                                                           |
| ----- | ----------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| S00   | Audit, ugovori, scenario registar, baseline i roadmap | Zapis rezultata provere trenutne osnove i pregled plana | Accepted — korisnik odobrio nastavak na S01; baseline rezultati sačuvani                                                                  |
| S01   | Ceo ciklus ruke pri driblingu i kontakt               | S00                                                     | Implemented — nova kalibracija posle povratne informacije; 78/78 unit, dribble browser 4/4, završni input/gait 14/14; prihvatanje pending |
| S02   | Jedinstvene input namere i gamepad                    | S00; izvršavanje posle S01                              | Planned — ograničena dopuna mapiranja i izbora ruke implementirana na korisnički zahtev; pun intent/replay ugovor ostaje planiran         |
| S03   | Teško kretanje, tempo i progresivni zamor             | S02                                                     | Planned — korisnička korekcija širine oslonca/koraka izvedena; pun body-motion slice ostaje planiran                                      |
| S04   | Kontakt, odbrambeni otpor i balans                    | S03                                                     | In Progress — ispravljen prilaz u niskom stavu i provereni Brace/Push za oba lika                                                         |
| S05   | Triple threat, pivot i jab                            | S04                                                     | Planned                                                                                                                                   |
| S06   | Crossover i overcommitment                            | S05 + S01 (dopuna audita)                               | Planned — ručni izbor ruke proširuje postojeći crossover; reakcija odbrane i pun technique sistem ostaju planirani                        |
| S07   | Inbound predikcija, lob i recovery                    | S03 + S04; regresije kontakta S01                       | Planned; postojeći inbound ostaje osnova                                                                                                  |
| S08   | Priprema šuta, fake i događaj izbačaja                | S01 + S05                                               | Planned                                                                                                                                   |
| S09   | Fizički šut, tabla, obruč, mreža i bodovanje          | S08                                                     | Planned                                                                                                                                   |
| S10   | Post-up, drop step i hook                             | S04 + S05 + S09                                         | Planned                                                                                                                                   |
| S11   | Floater, step-back i fadeaway                         | S08 + S09 + S10                                         | Planned                                                                                                                                   |
| S12   | Vertikalna odbrana, contest i skok                    | S04 + S09                                               | Planned                                                                                                                                   |
| S13   | Monster dunk, prsti, obruč, vešanje i noge            | S09 + S12; provera realnog grip-a i dohvata             | Planned                                                                                                                                   |
| S14   | Flop, pad, ustajanje, leg grab i smash                | S04 + S12; razrešen fake/shot/smash ugovor iz S08       | Planned                                                                                                                                   |
| S15   | Početno raspucavanje i lifecycle duela                | S09 + reset regresije                                   | Planned                                                                                                                                   |
| S16   | CPU, povezivanje poteza, balans i performanse         | Prihvaćeni prethodni gameplay slice-ovi                 | Planned                                                                                                                                   |

### Dogovoreni redosled rada od 2026-11-20

Polazna verzija za probu je `staging` na commitu `3f10682`. U toj verziji postoje
Solo i 1v1 trening. Korisnik je potvrdio da osnovni dribling zadržava posed pri
LS kretanju i da mali skok za blok izgleda dobro.

1. Odbrana i telesni kontakt (S04). Provera prilaska u niskom stavu, naslanjanja,
   otpora, dodira podlaktice i reakcije nogu na Push.
2. Dribling pod pritiskom i funkcionalna igra leđima. Očuvati osnovni dribling,
   vezati gubitak poseda za situaciju u duelu i proveriti kretanje unazad uz otpor.
3. Pivot i jab step (S05). Vežbati oslonac jednog stopala, kratak LS unos i
   povratak u početni položaj.
4. Bočni izlaz ramenom i spin iz igre leđima. Proveriti putanju oko stvarnog
   položaja branioca pri kontaktu.
5. Šut i finta (S08/S09). Funkcionalna igra leđima i spin iz prethodnih koraka
   imaju prioritet pre šuta. S10 u tabeli i dalje pokriva završnice koje zahtevaju šut.

Tabela čuva izvorne zavisnosti za pune slice-ove. Novi redosled određuje šta prvo
proveravamo u igri. Trčanje na R1, izbor ruke pri inboundu i lob ostaju zabeleženi.
Snimanje pokreta u KinemiQ-u i Blenderu sledi posle provere funkcije i reakcije.

Prva S04 provera reprodukovala je odgurivanje pre dosega podlaktice. Niski stav
branioca sada koristi sudar tela pri prilasku, a Push traži sveže merenje
podlaktice prema torzu. Browser provere za Shaqa i Chucka potvrdile su kosi
prilaz i kontakt u 1v1 Defense Practice, kao i razliku između promašaja i
pogotka sa korakom oporavka. Snimci i merenja su u
`playtest/s04-contact-verified/`. Osećaj otpora i vizuelno prihvatanje ostaju
za korisničku probu.

Dopuna S04 od 2026-12-24: Brace je podlaktica položena preko trupa i dodiruje
protivnika sa svih osam strana, za oba lika. Pre toga Shaq nije dosezao uspravnog
protivnika. Prelaz iz snimljenog stava u kretanje više ne vuče stopalo, a bočni start
počinje bližom nogom. [Gameplay Debug](../gameplay-debug.md) prikazuje pravce LS i RS i
snima kontrolu, radnju i animaciju. Vizuelno prihvatanje ostaje za korisničku probu.

Druga dopuna S04 od 2026-12-24: Shaq gura snimljenim pokretima. RS držan ka protivniku
gura jednom podlakticom, a dva brza poteza obema rukama; dalje od protivnika i protiv
šuta RS napred i dalje podiže ruke. Odgurivanje obema rukama je pre pogađalo samo na
0,86 m, a sada do 1,18 m. Odgurnuti igrač više se ne okreće ka onome ko ga gura.
Pojedinosti i merenja su u [DEFENSE-1, Slice E](../defense-1.md). Izbor između snimka od
90° i 45° i vizuelno prihvatanje ostaju za korisničku probu. Chuck još nema snimke.

## Pregled pre početka S01

1. Pregledati [audit](FOUNDATION_AUDIT.md) i [baseline](REGRESSION_BASELINE.md).
2. Potvrditi [S01 predlog](S01_IMPLEMENTATION_PROPOSAL.md), metrike i vizuelni postupak.
3. Zadržati postojeće sockete, IK limite, gait i jednog vlasnika lopte.
4. Izvesti samo S01, izvršiti njegovu punu proveru i zabeležiti prihvatanje.
5. Tek zatim otvoriti S02.

## Evidencija prihvatanja

S00: prihvaćen korisničkim odgovorom „Ok, može S01“ (2026-11-07). Originalni
rezultati ostaju u [baseline-u](REGRESSION_BASELINE.md): 61/61, build PASS, browser
31/33. To prihvatanje dokumentacionog koraka nije tvrdnja da su svi gameplay
scenariji već verifikovani.

S01: implementiran na `feat/s01-dribble-hand-cycle`, oba modela i obe ruke.
Izvršeno: check 65/65, build PASS, S01 browser 4/4; pun paket 31/33 sa otvorenim
Chuck gait/sampling padovima B-02/B-04. Nije proglašen potpuno zelenim.
Implementaciju, crveni/zeleni test, kalibraciju i stvarnu proveru vodi
[S01 izveštaj](S01_IMPLEMENTATION_REPORT.md). Prihvatanje S01 ostaje pending.
Na kraju prvobitne S01 provere S02–S16 nisu bili započeti. Kanonski predlog i S00 baseline nisu prepisivani da bi se
naknadni rezultati prikazali kao polazno stanje.

### Korekcija po korisničkoj povratnoj informaciji

Korisnik je prijavio da amplituda prve S01 kalibracije nije dovoljna i zatražio
laktove uz telo pri driblingu, opružanje podlaktice, crossover, širi/duži korak,
kontrole sa mapiranjem i make-it-take-it inbound. Zbog toga S01 ostaje otvoren za
vizuelno prihvatanje; stare brojke iz tabele su istorijski run. Aktuelna
[korekcija i rezultati](DRIBBLE_FEEDBACK_FIX.md) vode se odvojeno na
`feat/biomechanics-controls-inbound`. Ograničena podrška izbora ruke i mapiranja
nije kompletan S02 intent/replay sistem niti završeni S06 sa reakcijom odbrane.
