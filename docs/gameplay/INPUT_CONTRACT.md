# Gameplay Foundation v2 — ugovor akcija i input-a

Status: **Proposed**, dokumentacioni ugovor za S02 i naredne tehnike. S00 ne menja
komande. Polazni kod je `465f6e0`; [audit](FOUNDATION_AUDIT.md) beleži ograničenja.
Postojeći `inputStore`, keyboard/touch hookovi i gamepad čitanje u `Duel.ts`
ostaju dok im odgovornost ne bude preneta malim proverljivim zahvatom.

## Aktuelne komande posle korisničke dopune S01

Osnovne mape i učenje komandi sada su implementirani na korisnički zahtev.
To ne označava završetak punog S02 ugovora opisanog niže: zajednički intent sat,
deterministički replay i sve buduće tehnike još nisu implementirani.

| Izvor/komanda        | Sadašnji smisao                                                                                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WASD ili strelice    | Kretanje relativno kameri; kratak direction tap iz hold-a ili driblinga u mestu daje jab, zadržano kretanje prelazi u dribling                                                                                               |
| R ili Space / Square | ACTION_A: priprema/puštanje šuta u napadu; contest/steal u odbrani; postojeći triple-tap smash                                                                                                                               |
| Q ili J / Triangle   | ACTION_B: post/spin, dupli tap flop; tokom celog inbound-a samo stav/zagrađivanje                                                                                                                                            |
| E / Cross ili A      | INBOUND: zaseban zahtev za dodavanje u inbound pass prozoru; rani pritisak ne zakazuje dodavanje                                                                                                                             |
| Escape               | Pauza/nastavak jednom po fizičkom pritisku                                                                                                                                                                                   |
| Z / C                | Leva/desna ruka: pokreće dribling u mestu ili traži crossover; ne pokreće telo                                                                                                                                               |
| Touch                | LS za kretanje, RS za dribling i odbrambene ruke, L1 za post/niski stav, Square/Triangle/Circle/Cross po mobilnoj mapi. R1 uz LS podiže ciljnu brzinu otvorenog kretanja na 2,25×. Dva brza dodira zaključavaju Sprint.      |
| Gamepad              | Leva palica pomera telo. Desna palica zadaje dribling ili ruke relativno telu i kameri (podrazumevane ose 2/3). Cross/A je inbound, Square/X šut ili contest, L1/LB stav, R1/RB trčanje dok je dugme držano i Options pauza. |

Pause → Controls čuva odvojene offense/defense mape za keyboard, gamepad i mobile
u `suits.controls.v1`. Učenje prvo zahteva neutralan kontroler, a posle čuva komandu
tek uz puštanje gestа pre povratka u igru. Escape ostaje izlaz/pauza. Mobilne mape
menjaju L1, R1 i četiri face dugmeta u svakom kontekstu zasebno. Sačuvana
mapiranja za uklonjeni slot „jump“ se zanemaruju, a mali skok može da se
dodeli postojećem dugmetu. Skok ide samo na blok igrača sa loptom, na šut ili dodavanje u
vazduhu i za slobodnu loptu iznad `ball.pickupHeight`; sa loptom u rukama ne radi ništa. Podrazumevano L1 i △ šalju `ACTION_B`, postojeću
komandu za post u napadu i niski stav u odbrani.
Mobilni RS je fiksan i relativan prema telu i kameri. U odbrani levo i desno
biraju ruku, nazad daje oslonac podlakticom, a dva brza poteza napred s neutralom
između traže odgurivanje obema rukama. Držanje napred uz protivnika gura jednom
podlakticom, a dalje od njega podiže obe ruke. Fizičko mapiranje Axis
smerova ostaje u Gamepad podešavanjima. Igrači P1 i P2 koriste isti sačuvani profil
prema svom trenutnom kontekstu i postojećem redosledu povezanih kontrolera.
„Trčanje“ u Gamepad podešavanjima prihvata dugme za svaki kontekst i podrazumevano
koristi R1/RB. U staroj mapi postojeća dodela R1/RB ima prednost i Trčanje u tom
kontekstu ostaje nedodeljeno do ručnog mapiranja. Fizičko dugme šalje zahtev
tokom držanja i završava ga po puštanju.
Mobilno dugme dodeljeno akciji `SPRINT` (podrazumevano R1) šalje zahtev dok je držano.
Dva dodira istog dugmeta, svaki do 175 ms i sa razmakom do 280 ms od puštanja
do sledećeg pritiska, zaključavaju zahtev pri drugom puštanju. Dugme postaje
crveno, sa kvačicom i stanjem `aria-pressed`. Sledeći pritisak odmah otključava
zahtev i radi kao obično držanje. Taj pritisak ne započinje novu seriju.
Otkazivanje dodira, pauza, restart, gubitak fokusa i promena dodeljenog dugmeta
brišu zaključavanje. Promena poseda zadržava zahtev ako je istom dugmetu i dalje
dodeljen Sprint.

U otvorenoj igri igrač ostaje uspravan kad izgubi posed, bez obzira na udaljenost
protivnika koji preuzme loptu. L1 pokreće animaciju niskog stava koja se završava
sa obe ruke iznad glave. Pomeranje LS ili RS i pritisak komande Square/X za contest
prekidaju animaciju ili završnu pozu. Contest zadržava niski stav, kretanje i RS.
Po puštanju komandi za ruke šake se spuštaju do visine kukova, oko 20 cm spolja,
sa dlanovima prema protivniku. Uz držan ili mobilno zaključan R1, bočni LS daje
brzo klizanje sa grudima okrenutim ka protivniku. Držan bočni smer i njegova
promena na suprotnu stranu prate okretanje oko protivnika. Namerno usmeravanje
LS napred ili nazad uz R1 prelazi u uspravan trk kad odbrambeni
igrač može da se odvoji. Aktivno protivničko guranje ili kretanje u bliski
kontakt zadržavaju niski stav. R1 bez smera ostavlja animaciju i završnu pozu aktivnim.
RS upravlja rukama i tokom klizanja.

Kad odbitak uđe u igru, niski/post stav ustupa mesto slobodnom kretanju. Glava
prati šut i odbitak, a telo se u mestu postepeno okreće ka slobodnoj lopti. Pri
kretanju LS zadaje putanju i glavni smer tela. Za preuzimanje važe postojeći
domet, visina i prozor za preuzimanje. RS upravlja rukama i postojećim
odgurivanjem protivnika. Za hvatanje nema posebnog RS gesta. Ubacivanje, držanje
lopte na grudima, napadački post, aktivan kontakt, šut i skok imaju prednost nad
ubrzanjem.

Keyboard/touch aliasi i izvori već imaju testove oslobađanja i blur/pause cleanup-a.
Aktuelna desna palica daje zaseban 2D vektor za izbor driblinga prema
kamernoj projekciji i orijentaciji igrača, sa četiri remapabilna Axis smera.
Zasebne gamepad akcije HAND_LEFT/HAND_RIGHT više se ne nude niti izvršavaju;
Z/C i touch zadržavaju izbor ruke. Stari gamepad hand Axis prelaze u odgovarajući
bočni smer, a hand dugmad se uklanjaju. Između poteza palica mora proći kroz neutralu.
Desna palica koristi četiri jednaka ekranska sektora od 90° oko vidljivog pravca
tela. Referenca je yaw/nagib stvarne renderovane kamere; nagib projektuje telo,
ne razvlači ulazni stick. Leva palica zadržava postojeću referencu i obradu.
Detalji i izmerene vrednosti su u [RIGHT-STICK-RELATIVE-1](../right-stick-relative-1.md).
U odbrani se komanda i anatomska strana zaključavaju pri aktiviranju do neutrale:
levo/desno otvara odgovarajuću ruku dlanom napred, a nazad naslanja jednu podlakticu.
Držanje napred zavisi od protivnika: kada je ispred i do 1,2 m daleko, gura ga jednom
podlakticom na svakih 1,5 s, a inače, ili ako protivnik šutira, podiže obe ruke. Podignute
ruke prelaze u guranje čim protivnik dođe u domet; obrnuto ne, pa guranje koje napravi
prostor ne podiže ruke. Dva brza poteza napred izvršavaju jedno jače odgurivanje obema
rukama. Snaga, domet i snimci su u [DEFENSE-1](../defense-1.md).
Dupli potezi traže neutralu između aktivacija, imaju vremenski prozor iz config-a (0,3 s)
i ne ponavljaju se držanjem. Odgurivanje ima pripremu i cooldown; zamah u prazno
ne deluje naknadno kada protivnik priđe.
Neutralni položaj spušta ruke. Obe podignute ruke ometaju šut samo na vreme, ispred
šutera i grudima ka njemu (`shots.contest` u [GAMEPLAY_TUNING](GAMEPLAY_TUNING.md)).
Četiri Axis smera mogu se nezavisno dodeliti u odbrambenoj mapi; gubitak veze,
pauza, reset i prelazak u napad čiste odbrambenu komandu.
Brza serija napred i dupli potez nazad izvršavaju tri prebacivanja: početna leva
daje leva → desna → leva → desna, a početna desna obrnuto.
Pun otklon leve palice tokom RS driblinga sam po sebi ne izaziva gubitak poseda.
Q / L1-LB / △ menja stav. V / Circle-B / ○ drži pozu za charge; dva brza
pritiska pokreću flop unazad. Dva RS poteza napred, s neutralom između,
pokreću Push. Držanje RS napred uz protivnika gura jednom podlakticom, a nazad daje Brace.
Kretanje samo po sebi ne menja izabranu ruku. Detalji prvobitnih gestova,
neutralnog stanja, migracije starih mapa i odloženih komandi su u
[DRIBBLE-1 izveštaju](DRIBBLE_1_IMPLEMENTATION.md).
`inputStore` meri gestove event vremenom, gamepad u simulaciji; S02 mora to da
ujednači. Aktuelni jab tap prozor je **0,3 s**, uključivo: pušten do 0,3 s je jab.

## Predlog kontrola za S02

Kolona tastature za nove akcije je **predlog za proveru**, a ne izmena usvojene
mape. Ne menjati postojeće Q/R/Space alias-e usput. Konačnu mapu i konflikt između
fake/shot/smash potvrditi u slice-u koji ih uvodi.

| Semantička namera         | Gamepad predlog                      | Tastatura predlog                                                    | Touch ekvivalent                          |
| ------------------------- | ------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------- |
| Move                      | Leva palica, radijalna magnituda 0–1 | WASD/strelice, normalizovan vektor                                   | Postojeći joystick                        |
| SkillDirection            | Desna palica, zaseban vektor i gest  | Konfigurabilan klaster ili pointer; izbor otvoren jer je J već alias | Drugi virtuelni stick/gest; oblik otvoren |
| Shoot / Contest           | Square                               | R/Space, postojeće                                                   | Square                                    |
| Pivot / Post              | Triangle                             | Q/J, postojeće                                                       | Triangle                                  |
| Inbound                   | Cross / A                            | E, postojeće                                                         | Zasebno inbound dugme u pass prozoru      |
| Reach / Steal             | Circle                               | Izbor otvoren; E je inbound                                          | Circle, aktivirati tek uz podržanu akciju |
| Jump / Rebound            | Izbor otvoren; Cross je inbound      | F, predlog; Space ostaje shoot alias                                 | Izbor otvoren, aktivirati uz S12          |
| Brace / Body-up           | L1                                   | C, predlog                                                           | Zaseban držani modifier, UX proveriti     |
| Protect / DefensiveStance | L2, analogna jačina                  | X, digitalno 0/1, predlog                                            | Analog/digital modifier sa jasnim stanjem |
| Hustle / Drive            | R1                                   | LeftShift, predlog                                                   | Modifier brzine/drive-a                   |
| Pause                     | Options                              | Escape                                                               | Postojeći pause UI                        |

R2 nema dodeljenu novu akciju. Ne pretpostavljati da različiti uređaji imaju iste
indekse bez `mapping`/profil provere. Nedostupne akcije moraju imati jasno definisan
fallback ili ostati nedostupne, bez tihog izvršavanja druge tehnike.

## Normalizovana namera

Predlog događaja, ne već implementiran TypeScript API:

```ts
type IntentEvent = {
  sequence: number;
  actor: 0 | 1;
  source: 'keyboard' | 'gamepad' | 'touch' | 'cpu' | 'replay';
  action: string; // zatvoren skup kada S02 usaglasi podržane akcije
  edge: 'pressed' | 'released' | 'cancelled';
  occurredAtMs: number; // zajednički monotoni sat
  observedTick: number;
  targetTick: number;
  vector?: { x: number; z: number };
  magnitude?: number;
};
```

Kontinuirane ose/modifier-i i diskretne ivice imaju odvojene kanale. Simulation
korak čita stabilan snapshot osa i red događaja; ne zavisi od broja render frejmova.
`sequence` daje stabilan poredak događaja istog vremena. Događaj između dva koraka
mora opstati i ako je tipka već puštena pre sledećeg koraka. CPU i replay šalju
isti legalni intent; ne postavljaju rezultat tehnike ili protivnički balans direktno.

Adapter prevodi izvor u nameru. Gameplay proverava posed, fazu, balans, energiju,
domet i recovery. Presentation čita ishod. Input ne gura telo, ne pomera loptu,
ne bira pogodak i ne rotira kosti.

## Vreme, magnitude i vlasništvo uređaja

- Mapirati monotoni timestamp na sledeći obradiv simulation tick, jednom. Ne vraćati
  već izvršene korake; definisati granicu starosti i logovati zakašnjele komande.
- Tap/hold/dupli/triple gest meri se istim vremenom za sve izvore. Pragovi su u
  postojećem config-u sa jedinicama; tačne granice/inclusive slučajeve testirati.
- Analogna palica: radijalni deadzone i remap pre magnitude 0–1. Digitalnu dijagonalu
  normalizovati da ne ubrzava √2. Input se registruje odmah; telo zatim ubrzava
  prema svom profilu i kapacitetu.
- Alias release ne gasi akciju koju drugi fizički taster ili izvor još drži.
  Keyboard auto-repeat ne pravi nove `pressed` događaje.
- Jedan aktivni upravljač po akteru. Izbor P1/P2 uređaja, takeover i CPU fallback
  moraju biti eksplicitni. Disconnect čisti ose i držane ivice; nova neutralna
  komanda ne poništava proizvoljno već committed tehniku.
- Pause, blur, promena meča i disconnect čiste input. Resume ne ponavlja stari tap.
  Meni uzima fokus pre gameplay-a. Replay uključuje seed, početni setup i tick-ove.

Sadašnji `__TEST__.step` čeka realno vreme. Nije dokaz tačno N koraka; minimalni
fixed-step/replay seam je planiran u S02, uz očuvanje postojećeg Rapier vlasnika.

## Prioritet, faze i prekid akcije

Redosled: meni/pauza → legalnost po lifecycle-u → committed akcija/recovery →
kontekst trenutnog poseda → nova namera. INBOUND (Cross/A/E) u pass prozoru daje
trenutni zahtev; raniji pritisak tokom positioning-a ne zakazuje kasnije dodavanje.
Q/Triangle ostaje isključivo stav i ne izvršava inbound.

Svaka tehnika dokumentuje: preduslove, nameru, pripremu, prenos težine, izvođenje,
kontakt/release, fizički rezultat, recovery, cancel/interruption, cenu, animaciono
vlasništvo i testove. Tačni pragovi se određuju u odgovarajućem slice-u, bez
pravljenja svih novih mašina u S00. Nepodržanu nameru treba odbiti sa debug razlogom,
ne zameniti skrivenim potezom.

Tap za fake i triple-tap smash dele postojeći Square: S08/S14 moraju definisati
prioritet i trenutak commit-a. Ne odlagati svaki osnovni šut proizvoljno radi
prepoznavanja gesta. S05 mora razlikovati pivot od dribble direction tapa, a S06
handoff od naredne odluke za prodor.

## Ugovor vlasništva animacije i lopte

- Root položaj/brzina: fizičko telo; ograničeni cinematic izuzetak se izričito
  opisuje i testira. Karlica/noge/stopala koriste postojeći gait i jedan anchor.
- Bazna poza ili budući mixer izvodi se jednom; proceduralno držanje zatim noge IK,
  ruke IK, orijentacija šaka/prstiju i konačne matrice/socket evaluacija. Ako novi
  klip poseduje zglob, njegov mask/blend mora biti eksplicitan pre IK-a.
- Glavu pokreće `Character.tsx`, facial morph-e postojeći face controller; body klip ne prepisuje
  izraze slučajno. Nezavisni kosturi instanci ostaju obavezni.
- Tehnika traži vlasništvo nad konkretnim delovima tela, potom ga vraća u recovery-u.
  Ne uvoditi konkurentske `useFrame` upise u istu kost.
- HELD/DRIBBLING/PASSING/SHOT_RELEASE/FREE_FLIGHT/LOOSE/DEAD_BALL su konceptualne
  odgovornosti, mapirane na postojeći runtime. Svaki prelaz prenosi položaj/brzinu
  jednom. Nema dodatnog paralelnog ball state store-a, hominga ili ball→hand→ball
  kružne zavisnosti.

## Provera pre prihvatanja S02

Proširiti `tests/browser/input.spec.ts`, store/simulation testove i postojeći seam:
isti intent iz sva četiri izvora, tap između tick-ova, alias-i, deadzone/dijagonala,
trigger jačina, P1/P2 takeover, disconnect, pause/blur/reset, ponovljiv replay.
Proveriti i 30/60/120 render režime uz isti 60 Hz gameplay. Ne označiti gamepad
vizuelno proverenim bez stvarnog uređaja ili jasno označene simulacije API-ja.
