# Shaq: hook, floater, step-back i finta šuta

## Snimci

Dva izvoza iz Blender-a, ceo Shaq sa po jednim klipom na 60 fps. Igra ih ne učitava:

- `public/models/animations/shaq_hook.glb` (`shaq_hook`, 3,77 s): Shaq u postu, dva koraka
  unazad (desna pa leva noga), okret na levoj nozi i hook desnom rukom.
- `public/models/animations/shaq_layout.glb` (`shaq_layout`, 3,6 s): dva koraka napred,
  odraz sa leve noge, desno koleno gore i lopta jednom desnom rukom. Igra ga koristi kao
  floater.

Komanda `node --import tsx scripts/prepare-shaq-moves.mjs` pravi:

- `shaq_hook_clean.glb` (0,69 MB) i `shaq_layout_clean.glb` (0,35 MB): kostur i klipovi bez
  mesh-eva, sa svim ključevima nepromenjenim (`scripts/lib/compact-shaq-clip.mjs`). U
  `shaq_hook_clean.glb` je i `shaq_hook_left`, hook levom rukom. To je ogledalo desnog
  (`scripts/lib/mirror-clip.mjs`): svaka rotacija kosti se preslika preko sredine tela i
  prebaci na kost sa druge strane. Okret i putanja kukova su tačno preslikani, a lopta se od
  ogledala razlikuje najviše 1,4 cm.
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

## Finta šuta

Ako □/X ili RS pustiš pre zelenog polja, to je finta: lopta krene gore, vrati se u ruke i
ništa se ne šutira. Kratak dodir □/X kraći od `shots.minHold` i dalje nije ništa, a tri brza
dodira su smash. Od zelenog polja dalje šut ide, kasno puštanje samo bez bonusa. CPU branilac
bliže od 2,6 m može da „kupi“ fintu kao jab: uz šansu `handling.biteChance` stoji
zamrznut `handling.jabBite` sekundi.

Ako RS pustiš tokom koraka step-backa, koraci se završe, a igrač zadrži loptu bez šuta.

Testovi: `tests/stick-shot.test.ts` (ulaz, potezi, finta) i `tests/imported-move.test.ts`
(ogledalo, lopta u snimljenim dlanovima, kukovi i noge).
