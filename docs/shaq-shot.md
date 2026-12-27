# Shaq: snimljeni šut, okret na pivot nozi i šut metar

## Snimak

Izvoz iz Blender-a čuva se kao `public/models/animations/shaq_shoot.glb` (12,80 MB, ceo Shaq
sa klipom `shaq_shoot`, 3 s na 60 fps). Igra ga ne učitava. Komanda
`node --import tsx scripts/prepare-shaq-shot.mjs` od njega pravi dve stvari:

- `shaq_shoot_clean.glb` (0,31 MB): isti kostur iz snimka i isti klip sa svih 195 putanja i
  181 ključem, bez mesh-eva. Skripta proverava da je svaki ključ ostao isti. Isti postupak
  koristi i `scripts/prepare-shaq-defense.mjs` (zajednički deo je `scripts/lib/compact-shaq-clip.mjs`).
- `src/game/data/shaq-shot-path.json`: gde je lopta između dlanova u svakom snimljenom
  kadru, mereno na Shaqu iz igre. Simulacija drži loptu baš tu dok je on diže, pa je lopta u
  snimljenim rukama, umesto da ruke traže loptu. U `hips` je visina njegovih kukova u svakom
  kadru, sa putanjom kukova iz snimka.

U igri se sa snimka uzimaju rotacije gornjeg dela tela (kičma, vrat, glava, ramena, ruke,
šake). Telo gleda u koš, a stopala stoje na parketu. Kukovi se spuštaju koliko i u snimku: od
skupljanja lopte do tačke iznad glave i izbačaja oko 5 cm, pa se vrate gore. Stopala ostaju
gde stoje, pa se kolena savijaju i opet opružaju (`legRig.sink`, `shotDip` u
`simulation/shotMotion.ts`). Lopta se spušta zajedno sa rukama. Iskorak desnom nogom i
podizanje na prste iz snimka igra ne prikazuje, jer šut ide iz mesta.
`src/game/entities/importedShot.ts` pušta klip, a podešava se u `animation.importedShot`.

## Šut metar

- Od 0 do početka zelenog polja (0,55 s) igra pušta snimak od skupljanja lopte (1,45 s) do
  trenutka kada lopta stigne do čela (1,97 s). Lopta je kod čela tačno kada metar uđe u zeleno.
- Preko zelenog polja ruke idu dalje do tačke iznad glave (2,15 s). Posle toga drži tu pozu.
  Deo snimka u kom lopta ide iza glave se preskače.
- Kada pustiš □/X, ruke odigraju izbačaj (2,65–2,95 s, duplom brzinom) i drže završnu pozu.
- Bonus za pogodak raste prema sredini zelenog polja (0,68 s): na sredini je ceo
  `shots.perfectBonus`, na ivicama polovina (`shots.greenEdgeBonus`). Posle zelenog šut ide
  bez bonusa. Pušteno pre zelenog je finta šuta ([hook, floater, step-back i
  finta](shaq-moves.md)).

## Nikad šut iza leđa

Ako je koš iza njega (više od 90°, na primer u postu), držanje šuta ga prvo okrene na pivot
nozi (`shots.pivot`): stopalo na strani u koju se okreće stoji na mestu i okreće se zajedno sa
njim, telo kruži oko njega, a druga noga korača. Metar kreće tek kada gleda u koš. Kratak dodir
ne okreće igrača. Ako pustiš dugme tokom okreta, okret se završi bez šuta. Ako šut kreće iz
posta dok je koš sa strane, post se prekida i igrač se okreće ka košu. CPU radi isto.

Testovi: `tests/shot-pivot.test.ts`, `tests/imported-shot.test.ts` (i savijena kolena sa
stopalima na mestu) i pivot u `tests/gait.test.ts`.
