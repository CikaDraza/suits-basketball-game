# Shaq: hook, floater, step-back, dvokorak iz sprinta i finta šuta

## Snimci

Dva izvoza iz Blender-a, ceo Shaq sa po jednim klipom na 60 fps. Igra ih ne učitava:

- `public/models/animations/shaq_hook.glb` (`shaq_hook`, 3,77 s): Shaq u postu, dva koraka
  unazad (desna pa leva noga), okret na levoj nozi i hook desnom rukom.
- `public/models/animations/shaq_layout.glb` (`shaq_layout`, 3,6 s): dvokorak, desna noga
  (2,1–2,5 s) pa leva (2,5–3,0 s), odraz sa leve noge, desno koleno gore i lopta jednom desnom
  rukom. Igra ga koristi kao floater i kao dvokorak iz sprinta.

Komanda `node --import tsx scripts/prepare-shaq-moves.mjs` pravi:

- `shaq_hook_clean.glb` (0,69 MB) i `shaq_layout_clean.glb` (0,67 MB): kostur i klipovi bez
  mesh-eva, sa svim ključevima nepromenjenim (`scripts/lib/compact-shaq-clip.mjs`). U
  `shaq_hook_clean.glb` je i `shaq_hook_left`, hook levom rukom. To je ogledalo desnog
  (`scripts/lib/mirror-clip.mjs`): svaka rotacija kosti se preslika preko sredine tela i
  prebaci na kost sa druge strane. Okret i putanja kukova su tačno preslikani, a lopta se od
  ogledala razlikuje najviše 1,4 cm. Isto tako je u `shaq_layout_clean.glb` i
  `shaq_layout_left`, dvokorak za levu ruku.
- `src/game/data/shaq-moves.json`: za svaki kadar, mereno na Shaqu iz igre: kuda idu kukovi i
  kuda gledaju, njihova visina i gde je lopta, između dlanova dok je drže obe ruke, a zatim na
  dlanu ruke koja šutira. Tu su i trenutak kada lopta stigne do čela i pravac izbačaja.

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

- □/X (drži duže od `shots.minHold`) ili RS zadržan ka košu, levo ili desno je dvokorak:
  - u reketu (do linije slobodnog bacanja i između linija reketa) snimljeni dvokorak, lopta
    jednom rukom;
  - van reketa noge i telo iz dvokoraka, a od početka metra ruke klasičnog šuta
    (`shaq_shoot.glb`), sa obe ruke od čela. Ruke pušta isti sloj kao kod klasičnog šuta
    (`src/game/entities/importedShot.ts`).
- RS zadržan od koša, bilo gde: floater iz trka. Noge i telo su iz dvokoraka, a ruke iz hooka,
  jednom rukom u kojoj je lopta. Ruke prelaze u hook od `armsFrom` (2,45 s) za `armsBlend`
  (0,25 s), u istoj sekundi snimka kao noge.
- Ruka u kojoj je lopta bira snimak: za desnu `shaq_layout` (i desni hook), za levu ogledalo
  `shaq_layout_left` (i levi hook). Ova tri poteza su u `shaq-moves.json` kao
  `layupRight/Left`, `layupJumperRight/Left` i `layupFloaterRight/Left`.
- U dometu zakucavanja (`shots.dunkRange`, uz dovoljno energije) □/X i RS ka košu ostaju
  klasičan šut, a to je zakucavanje.

Kako teče:

- Dva koraka idu sama, od `from` (2,2 s) do početka metra, brzinom `rate`. Lopta je odmah u
  rukama iz snimka, skupljena iz driblinga, a metar stoji na nuli.
- Od početka metra snimak ide sekundu po sekundu metra, kao kod hooka. Kada lopta stigne do
  čela, metar ulazi u zeleno. Šut ide kada pustiš u zelenom; pre zelenog je finta.
- Ako pustiš tokom koraka, koraci se završe i igrač stane sa loptom u rukama, bez šuta i bez
  finte.
- Telo ide putanjom kukova iz snimka. Ako bi lopta otišla više od `offAim` od koša (dvokorak
  12°, floater 30°), koraci se okrenu ka košu za ostatak. Kod dva koraka u šut meri se kuda
  gledaju kukovi kada lopta ode (8°), kao kod klasičnog šuta, gde kukovi gledaju u koš.
- Luk: dvokorak i dva koraka u šut kao klasičan šut (blizu koša nizak luk), floater visok
  (`shots.floaterArc`). Nijedan ne prelazi u zakucavanje.
- Snimak je dvokorak iz mesta, pa su koraci sporiji od sprinta (oko 1–2 m/s). Brzinu koraka
  menja `rate` u `animation.moves.layup`, `layupJumper` i `layupFloater`.

Chuck nema snimljene poteze: iz sprinta je i dalje klasičan šut. CPU ne trči sa loptom, pa ni
ne ulazi u dvokorak. Tastatura nema dugme za sprint.

## Finta šuta

Ako □/X ili RS pustiš pre zelenog polja, to je finta: lopta krene gore, vrati se u ruke i
ništa se ne šutira. Kratak dodir □/X kraći od `shots.minHold` i dalje nije ništa, a tri brza
dodira su smash. Od zelenog polja dalje šut ide, kasno puštanje samo bez bonusa. CPU branilac
bliže od 2,6 m može da „kupi“ fintu kao jab: uz šansu `handling.biteChance` stoji
zamrznut `handling.jabBite` sekundi.

Ako RS pustiš tokom koraka step-backa, koraci se završe, a igrač zadrži loptu bez šuta.

Testovi: `tests/stick-shot.test.ts` (ulaz, potezi, finta), `tests/layup.test.ts` (dvokorak
iz sprinta: dugme i RS, obe ruke, zakucavanje, puštanje tokom koraka) i
`tests/imported-move.test.ts` (ogledalo, lopta kod čela u zelenom, lopta u snimljenim
dlanovima, i preko ruku hooka i klasičnog šuta, kukovi i noge).
