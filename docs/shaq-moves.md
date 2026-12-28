# Shaq: hook, floater, step-back, dvokorak iz sprinta, finta šuta i jab step

## Snimci

Dva izvoza iz Blender-a, ceo Shaq sa po jednim klipom na 60 fps. Igra ih ne učitava:

- `public/models/animations/shaq_hook.glb` (`shaq_hook`, 3,77 s): Shaq u postu, dva koraka
  unazad (desna pa leva noga), okret na levoj nozi i hook desnom rukom.
- `public/models/animations/shaq_layup.glb` (`shaq_layup_right`, 3,6 s): dvokorak, desna
  noga (2,1–2,5 s) pa leva (2,5–3,0 s), odraz sa leve noge, desno koleno gore i lopta jednom
  desnom rukom. Igra ga koristi kao floater i kao dvokorak iz sprinta, a njegov prvi korak
  kao jab step.

Komanda `node --import tsx scripts/prepare-shaq-moves.mjs` pravi:

- `shaq_hook_clean.glb` (0,69 MB) i `shaq_layup_clean.glb` (0,67 MB): kostur i klipovi bez
  mesh-eva, sa svim ključevima nepromenjenim (`scripts/lib/compact-shaq-clip.mjs`). U
  `shaq_hook_clean.glb` je i `shaq_hook_left`, hook levom rukom. To je ogledalo desnog
  (`scripts/lib/mirror-clip.mjs`): svaka rotacija kosti se preslika preko sredine tela i
  prebaci na kost sa druge strane. Okret i putanja kukova su tačno preslikani, a lopta se od
  ogledala razlikuje najviše 1,4 cm. Isto tako su u `shaq_layup_clean.glb`
  `shaq_layup_right` i njegovo ogledalo `shaq_layup_left`, dvokorak za levu ruku.
- `src/game/data/shaq-moves.json`: za svaki kadar, mereno na Shaqu iz igre: kuda idu kukovi i
  kuda gledaju, njihova visina, kuda gledaju ramena i gde je lopta, između dlanova dok je drže
  obe ruke, a zatim na dlanu ruke koja šutira. Tu su i trenutak kada lopta stigne do čela i
  pravac izbačaja. U `jab` su, za svaki kadar prvog koraka dvokoraka, pomeraji kukova i noge
  koja iskorači.

## Komande na desnoj palici

Kratak potez RS i dupli potez ostaju dribling i crossover. Palica zadržana u jednom smeru
`shots.stickHold` (0,35 s) je šut. Smer se čita u odnosu na koš, onako kako se vidi na
ekranu:

- ka košu: klasičan šut, isti kao na □/X (sa okretom na pivot nozi ako je koš iza njega);
- levo od koša: hook levom rukom; desno: hook desnom rukom;
- od koša, u reketu (do linije slobodnog bacanja i unutar širine reketa): floater;
- od koša, van reketa: jedan dribling, dva koraka unazad (desna pa leva noga) i klasičan šut.

Šut se drži palicom isto kao dugmetom. Kada lopta stigne do čela, metar je na početku
zelenog polja. Šut ide kada pustiš palicu. Brzi dribling potez se izvrši na početku
držanja, pa hook često kreće posle jednog driblinga na tu stranu. Palica koja je već bila
zadržana (na primer iz odbrane ili pre hvatanja lopte) mora prvo da se vrati u sredinu.

Chuck nema snimljene poteze: za njega je svako držanje RS klasičan šut.

## Kako potez radi u igri

Simulacija (`src/game/simulation/shotMoves.ts`) pomera telo po putanji kukova iz snimka i
okreće ga kako se okreću kukovi. Hook i floater počinju od pravca u kom igrač gleda. Ako bi
lopta tada izašla više od `offAim` od koša (hook 60°, floater 12°), telo se tokom
`turnTime` okrene za ostatak. Iz posta hook ide bočno, kao na snimku. Step-back kreće licem
ka košu, pa ga dva koraka vode od koša.

Dok raste metar, snimak ide sekundu po sekundu metra do tačke `set`. Kada lopta ode, snimak
se odigra do kraja brzinom `releaseRate`. Lopta prati dlanove iz snimka. Hook ima nizak luk
(`shots.hookArc`), floater visok (`shots.floaterArc`), i nijedan ne prelazi u zakucavanje. Ako
igrač izgubi loptu, padne ili ga odgurnu, potez staje.

Prikaz (`src/game/entities/importedMove.ts`) pušta ceo snimak na Shaqu: noge, trup, ruke,
glavu i prste. Kukovi zadržavaju visinu, nagib i uvrtanje iz snimka. Okret i pomak kukova
nosi telo iz simulacije, pa kukovi stoje iznad svog mesta u osnovnoj pozi. Kod hooka i
floatera ruke su iz snimka. U step-backu ruka koja vodi loptu ostaje na lopti. Na kraju
poteza stopala se predaju hodu tamo gde stoje (`takeOverFeet`). Podešavanja su u
`animation.moves`.

## Dvokorak iz sprinta

Kada Shaq dribla, drži sprint (R1) i leva palica ga pomera, a koš nije iza njega:

- □/X (drži duže od `shots.minHold`) ili RS zadržan ka košu je dvokorak ka košu:
  - u reketu (do linije slobodnog bacanja i između linija reketa) snimljeni dvokorak, lopta
    jednom rukom;
  - van reketa noge i telo iz dvokoraka, a od početka metra ruke klasičnog šuta
    (`shaq_shoot.glb`), sa obe ruke od čela. Ruke pušta isti sloj kao kod klasičnog šuta
    (`src/game/entities/importedShot.ts`).
- RS zadržan od koša je floater. Ako je držanje počelo van reketa, to je floater iz trka:
  noge i telo su iz dvokoraka, a ruke iz hooka, jednom rukom u kojoj je lopta. Ruke prelaze u
  hook od `armsFrom` (2,45 s) za `armsBlend` (0,25 s), u istoj sekundi snimka kao noge. Ako je
  počelo u reketu, to je floater iz mesta, bez koraka. Gde je držanje počelo pamti
  `src/game/input/stickShot.ts`, jer ga sprint tokom 0,35 s držanja ponese dalje.
- Ruka u kojoj je lopta bira snimak: za desnu `shaq_layup_right` (i desni hook), za levu
  ogledalo `shaq_layup_left` (i levi hook). Ova tri poteza su u `shaq-moves.json` kao
  `layupRight/Left`, `layupJumperRight/Left` i `runningFloaterRight/Left`.
- U dometu zakucavanja (`shots.dunkRange`, uz dovoljno energije) □/X i RS ka košu ostaju
  klasičan šut, a to je zakucavanje.

Kako teče:

- Ceo dvokorak ide 1,25 puta brže od snimka (`rate` i `releaseRate` 1,25 u
  `animation.moves.layup`, `layupJumper` i `runningFloater`): koraci, dizanje lopte uz metar i
  završetak posle šuta. Od prvog koraka do lopte kod čela prođe oko 0,71 s umesto 0,89 s.
- Koraci idu sami, od `from` (2,2 s) do početka metra. Lopta je odmah u rukama iz snimka,
  skupljena iz driblinga, a metar stoji na nuli. Metar je isti kao kod svakog šuta, pa uz brži
  dvokorak počinje pred kraj prvog koraka (oko 2,4 s snimka), a drugi korak ide uz metar.
- Od početka metra snimak ide 1,25 s po sekundi metra. Kada lopta stigne do čela, metar ulazi
  u zeleno, u istoj sekundi snimka kao ranije. Šut ide kada pustiš u zelenom; pre zelenog je
  finta.
- Kod dva koraka u klasičan šut ruke klasičnog šuta i dalje rastu po svom metru, a noge ispod
  njih idu 1,25 puta brže. Lopta je kod čela kad je druga noga u sekundi `layupJumper.forehead`
  (3,09 s) snimka. `scripts/prepare-shaq-moves.mjs` tako meri i loptu u
  `src/game/data/shaq-moves.json`.
- Ako pustiš tokom koraka, koraci se završe i igrač stane sa loptom u rukama, bez šuta i bez
  finte.
- Ako držiš □/X ili RS i posle zelenog polja, igrač ne ostaje na poslednjem koraku. Kad snimak
  stigne do vrha podizanja (`set`) ili se metar napuni, šut ode sam, sa metrom gde je tada.
  Dvokorak (polaganje ili dva koraka u šut) tada prelazi u zakucavanje ako je igrač bliže od
  2,3 m od obruča, ima snage i put je otvoren. Isto važi za hook i floater. Dugme koje je i
  dalje držano posle toga ne radi ništa dok se ne pusti.
- Telo ide putanjom kukova iz snimka. Dvokorak pravo ka košu (polaganje, dva koraka u šut i
  floater iz trka) ide pravo na koš, a kukovi na oba koraka gledaju u koš. Igrač već gleda u
  koš, pa se na koracima ne okreće: okret kukova iz snimka se tu ne igra, a nagib i uvijanje
  trupa ostaju. Ako je pre dvokoraka gledao na drugu stranu, okrene se ka košu za `turnTime`
  (0,25 s).
- Polaganje se u vazduhu okreće kao u snimku (`airTurn` u `shotMoves.ts`): od trenutka kad je
  lopta kod čela telo prati okret kukova iz snimka, desnom rukom ulevo, levom udesno, do oko
  46° na vrhu. Tako ruka sa loptom ide ka košu, kao u snimku, i ramena ostaju uz nju. Bez tog
  okreta kukovi su ostajali na košu, a ruka iz snimka je išla oko 40° u stranu, uz trup nagnut
  unazad, pa je izgledalo da baca loptu iza leđa. Kosti se ne menjaju, okreće se samo celo
  telo. Dva koraka u šut i floater iz trka i u vazduhu ostaju okrenuti ka košu.
- Leva palica bira samo pravac dvokoraka. Dok je držana, igrača ne okreće i ne pomera kroz
  korake, šut i doskok. Čim se pokret završi, ista držana palica ga odmah vodi, bez puštanja:
  posle promašaja može odmah da potrči za loptom ili nazad u odbranu.
- Luk: dvokorak upola niže od klasičnog šuta (`shots.layupArcScale` 0,5, blizu koša
  `shots.hookArc` puta 0,5), dva koraka u šut kao klasičan šut, floater visok
  (`shots.floaterArc`). Nijedan ne prelazi u zakucavanje.
- Snimak je dvokorak iz mesta, pa su koraci sporiji od sprinta (oko 1,5–2,5 m/s uz 1,25).
  Brzinu menja `rate` u `animation.moves.layup`, `layupJumper` i `runningFloater`.
- Dvokorak pravo ka košu bez kontakta sa braniocem ide još 1,5 puta brže
  (`animation.moves.openPace`): koraci, podizanje i metar sa njim, pa i izbačaj. Uz kontakt
  (tela se dodiruju ili je podlaktica branioca na njemu) ide brzinom snimka, jer branilac pruža
  otpor. Prelaz između te dve brzine traje oko `paceBlend` (0,1 s). Zeleno polje ostaje isto na
  metru, pa je pri bržem dvokoraku i kraće u sekundama. Bočni dvokorak ne menja brzinu.

## Dvokorak uz osnovnu liniju

Uz držan ili zaključan sprint (R1 ×2 na telefonu), sa loptom, iz mesta ili iz posta (leđima
okrenut košu, leva palica ne mora da se pomera), RS zadržan levo ili desno od koša je dvokorak
paralelno sa osnovnom linijom. Cilj je da igrač obiđe branioca, pa koraci idu dalje u pravcu
kretanja, a telo se ka košu okrene tek pri šutu:

- Ako se igrač kreće uz osnovnu liniju (LS ga vodi duž nje, bar `baseline.alongSpeed`,
  0,5 m/s), koraci idu tamo kuda ide, bez obzira na stranu RS-a. Iz mesta, ili kad se kreće u
  drugom pravcu, idu na stranu koša na koju je RS zadržan.
- Ruka je na strani koša na koju koraci idu: levo od koša (kako ga igrač vidi, isto kao na
  ekranu kada je ispred koša) snimak leve ruke `shaq_layup_left`, desno `shaq_layup_right`.
  Ispred koša levo je +z.
- Ako stoji pored koša, pa levo i desno od koša nisu uz osnovnu liniju (`baseline.beside`),
  koraci idu ka košu, a ruku bira RS.
- Na početku se telo za `baseline.turnTime` (0,2 s) okrene u pravac koraka. Oba koraka idu
  pravo uz osnovnu liniju, kao u snimku, i putanja se ne savija ka košu ni posle šuta.
- Tokom drugog koraka (od `baseline.turnFrom`, 2,75 s snimka) telo se postepeno okrene ka
  košu, tako da u trenutku kada lopta stigne do čela (zeleno polje) ramena gledaju pravo u koš.
  Okret je razvučen na ceo drugi korak: najviše oko 14° po frejmu, upola sporije nego ranije.
  Ugao se računa unapred, iz mesta do kog ga koraci odnesu do zelenog polja.
- Od zelenog polja do kraja ramena drže pravac koša: telo se u vazduhu ne okreće dalje sa
  snimkom, pa pri šutu ramena gledaju u koš (test: najviše 10° odstupanja kroz celo zeleno
  polje, a do druge noge ramena ostaju uz osnovnu liniju).
- Ovaj dvokorak ide 25% brže od pravog (`baseline.rate` 1,25 puta `layup.rate` 1,25, snimak
  1,5625 s po sekundi). Zeleno polje ostaje kad lopta stigne do čela, 0,55 s metra, pa metar
  kreće skoro odmah i oba koraka se odigraju dok se puni.
- U reketu je to polaganje, van reketa dva koraka u klasičan šut. U dometu zakucavanja ostaje
  polaganje.
- Bez sprinta RS levo ili desno ostaje hook.

### Zakucavanje iz dvokoraka

Šut počet RS-om ka košu uz držan sprint (`driveDunk`) se, dok se palica drži, sam pretvara u
zakucavanje kada metar dođe do zelenog polja (lopta kod čela, druga noga dole), ako:

- je igrač bliže od `driveDunk.range` (2,3 m) od obruča; dvokorak iz reketa ga do zelenog
  dovede oko 1,75 m bliže (sa 3,4 m start je 1,66 m od obruča u zelenom, sa 4,2 m 2,45 m);
- je put otvoren: branilac je dalje od `driveDunk.lane` (1 m) od linije igrač–obruč;
- ima dovoljno energije za zakucavanje (`dunkEnergy`).

Tada snimak dvokoraka staje i ide zakucavanje (`mode: 'dunk'`): skok sa loptom do obruča, obe
ruke, držanje obruča i povlačenje konstrukcije. Branilac ga i dalje može blokirati skokom.
Ako uslov nije ispunjen, ostaje običan dvokorak: šut ide kada se palica pusti. Isto važi i za
klasičan šut (bez snimka, npr. Chuck) uz R1 i RS ka košu.

Ako je put otvoren, a igrač je dalje od `driveDunk.startWithin` (3,4 m) od obruča, dvokorak
ne kreće odmah: igrač nastavlja driblingom i sprintom pravo ka košu, i bez leve palice, dok ne
stigne na 3,4 m. Tada ulazi u dvokorak i zakucava u zelenom polju. Ako se put zatvori dok ide
ka košu (branilac uđe u pojas od 1 m oko linije), dvokorak kreće odmah, sa mesta gde je. Ako
pusti RS pre dvokoraka, nastavlja dribling bez šuta. Ovo važi samo za RS. □/X uz sprint
odmah ulazi u dvokorak.

Dvokorak držan do kraja (`heldThrough`) ode sam na vrhu snimka. U zakucavanje prelazi samo
dvokorak pravo ka košu (`layupSide` 0) koji tada ispunjava gornje uslove. Bočni dvokorak, RS
levo ili desno od koša, nikad ne zakucava: igrač šutira na vrhu koraka, okrenut košu, sa
preciznošću koju metar tada ima. Metar je tada na oko 0,81. Blizu otvorenog koša to je još u
širem zelenom polju (90%), a uz ometanje je to kraj običnog zelenog polja.

### Otvoren dvokorak blizu koša

Svaki dvokorak (polaganje, dva koraka u šut, floater iz trka) bliže od `openLayup.range`
(3,2 m) od obruča, kada je branilac dalje od `openLayup.clear` (1,6 m) i ne ometa (ruke gore,
stav, skok), ima šire zeleno polje: `openLayup.early` (0,1 s) ranije i `openLayup.late`
(0,15 s) kasnije. Metar na ekranu ga tako i crta. Pušten u tom zelenom, šut ulazi bar u
`openLayup.accuracy` (90%) slučajeva. Pre zelenog je i dalje finta. Uslov se proverava svaki
tick dok se metar puni i pri puštanju.

Chuck nema snimljene poteze: iz sprinta je i dalje klasičan šut. CPU ne trči sa loptom, pa ni
ne ulazi u dvokorak. Tastatura nema dugme za sprint.

## Okret na L1 sa loptom

L1 (Q/J) sa loptom, bilo da je drži ili dribla, okreće igrača na jednoj nozi, kao okret pred
šut leđima ka košu (`shots.pivot`): kraćim putem, na nozi sa strane na koju se okreće. Ta
noga ostaje na podu kao centar okreta, a telo i druga noga idu u krug oko nje. Prvi pritisak
ga uvodi u post, leđima ka košu, a sledeći ga vraća licem ka košu. Okret od 180° traje oko
0,4 s (`turnRate`, 8 rad/s). Šut dugmetom ili RS-om u toku okreta prekida okret i odmah
kreće. Ako je koš i dalje iza njega, okreće se kao pred svaki šut.

## Jab step

Brz LS u bilo kom pravcu, pušten do `handling.jabTapWindow` (0,3 s, uključivo), je jab step: jedna noga
iskorači napred i vrati se, a druga ostaje na mestu. LS na levu stranu igrača pomera levu nogu.
LS na desnu stranu, napred ili nazad pomera desnu nogu. Noga uvek iskorači napred.

Jab radi i kada igrač drži loptu i kada dribla u mestu (sporije od
`handling.jabStandSpeed`, 0,8 m/s). U driblingu igrač čeka isti prozor od 0,3 s posle
pritiska na LS, bez pomeranja i bez okretanja. Ako pusti LS na vreme, to je jab. Ako ga
zadrži, kreće. U trku brz LS samo menja pravac. CPU izvodi jab samo dok drži loptu.

Shaqov jab je snimljen. To je prvi korak dvokoraka (`shaq_layup_right`, 2,05–2,45 s,
`animation.moves.jab`): desna noga ide 0,42 m napred, kukovi 0,24 m, a leva noga ostaje na
mestu. Levi jab je ogledalo (`shaq_layup_left`). Snimak se dodaje na pozu iz igre
(`entities/importedJab.ts`): noge, kukovi i leđa se okrenu za onoliko koliko se okrenu u
snimku od prvog kadra koraka. Noga koja ne iskorači ostaje tamo gde je stajala. Ruke ostaju na
lopti. Lopta u rukama se pomera sa kukovima, a lopta u driblingu odskače napred onoliko koliko
je iskoračila noga, pa je ruka ispred noge. Chuck nema snimak: njegov jab je i dalje
proceduralni, sa istim pravilom za nogu.

## Finta šuta

Ako □/X ili RS pustiš pre zelenog polja, to je finta: lopta krene gore, vrati se u ruke i
ništa se ne šutira. Finta se uvek vidi, i kad je metar tek krenuo: od mesta gde je pustiš
lopta za `shots.fake.up` (0,18 s) ide do čela, malo ispod zelenog (`peak` 0,95), i za
`down` (0,26 s) se vraća u ruke. Ruke i kolena prate isti snimak šuta kao pravi šut, samo
napred pa nazad. Dok finta ide gore, LS ne pokreće ni jab ni dribling; na putu nadole LS
kreće u dribling i prekida fintu. Novi pritisak šuta takođe prekida fintu i počinje metar
od nule. Kratak dodir □/X kraći od `shots.minHold` i dalje nije ništa, a tri brza
dodira su smash. Od zelenog polja dalje šut ide, kasno puštanje samo bez bonusa. CPU branilac
bliže od 2,6 m može da „kupi“ fintu kao jab: uz šansu `handling.biteChance` stoji
zamrznut `handling.jabBite` sekundi.

Ako RS pustiš tokom koraka step-backa, koraci se završe, a igrač zadrži loptu bez šuta.

Testovi: `tests/stick-shot.test.ts` (ulaz, potezi, finta), `tests/layup.test.ts` (dvokorak
iz sprinta: dugme i RS, obe ruke, zakucavanje, puštanje tokom koraka, floater iz trka i iz
mesta, dvokorak uz osnovnu liniju iz posta i iz driblinga u pravcu kretanja, sa ramenima ka
košu tek od druge noge, i upola niži luk) i
`tests/imported-move.test.ts` (ogledalo, lopta kod čela u zelenom, lopta u snimljenim
dlanovima, i preko ruku hooka i klasičnog šuta, kukovi i noge). `tests/jab.test.ts` proverava
jab iz držanja i iz driblinga u mestu, izbor noge, čekanje bez okretanja, prekid jaba trkom,
položaj lopte tokom jaba i snimljene noge. `tests/post-pivot.test.ts` proverava okret na L1 sa
loptom u oba smera, iz držanja i iz driblinga, oko noge koja stoji, i šut koji ga prekida.
