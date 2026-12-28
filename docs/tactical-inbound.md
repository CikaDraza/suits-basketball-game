# Taktičko ubacivanje lopte

## Ponašanje

Svaki koš, aut i prekršaj vremena vraća loptu na postojeću levu aut liniju
`{ x: 5.2, z: 7.85 }`. Dok se čeka, lopta leži na parketu (`y` 0.13, poluprečnik
lopte) u crvenom prstenu koji se polako okreće, sa odbrojavanjem iznad nje. Zamišljeni
igrač je pri dodavanju ubacuje iznad glave, sa `inbound.passing.releaseHeight`
(2.3 m), pa svako dodavanje kreće odozgo, a ne od poda. Igrači za to vreme gledaju u
tu visinu, a ne u loptu na podu. Ostaje 5 sekundi za pozicioniranje, zatim 5 sekundi
za zahtev za dodavanje preko E / ✕ (A). Na telefonu u tom prozoru pulsira ✕ u
kontrolama, u crvenoj boji nekadašnjeg zasebnog dugmeta, kog više nema. Rani pritisak se ne čuva za kasniji prozor; pritisak u otvorenom prozoru
odmah traži dodavanje.

Bez stava oba igrača hodaju i trče uspravno, okrenuti u pravcu kretanja, a RS
pomera ruke oba igrača, uključujući primaoca. L1, Q/J ili dugme za stav na
telefonu uključuje stav. Primalac tada zagrađuje. Ljudski branilac ulazi u isti niski stav
kao u igri: grudi ka protivniku, R1 bočno klizi, a R se bori za loptu bez
izlaska iz stava. Oba igrača guraju isto: jednom podlakticom kad RS drže ka
protivniku, a obema rukama kad drže dugme za stav i dvaput brzo pritisnu R1.
Primalac bez lopte tako zagrađuje i odguruje branioca; za vreme guranja okrene grudi
ka njemu. Ako branilac u trenutku kontakta ostane u dometu, guranje mu prekine korak
(`pushRecovery`, 0.42 s bez kontrole). Ako se na vreme izmakne, guranje promaši. CPU
branilac i dalje sam zatvara liniju u spuštenom stavu.

Dodavanje uzima stvarni položaj tela iz Rapiera i poslednji animirani položaj
šaka, preveden na trenutni položaj tela. Primalac i šake moraju biti unutar
terena. Cilj se određuje pri izbačaju: lopta potom leti fizički, pa primalac koji
posle izbačaja promeni pravac može da promaši loptu.

Primalac u trku dobija loptu ispred sebe, tamo gde će mu biti šake kad lopta
stigne (`receiverTravel` u `Duel.ts`, `rampTravel` u `simulation/movement.ts`).
Igra računa koliko će primalac preći do dolaska lopte ako nastavi da radi isto
što radi u trenutku izbačaja. Ako drži LS, trči dalje. Ako je pustio LS, koči do
zaustavljanja. Ubrzanje i kočenje su isti kao u kretanju. Trajanje leta zavisi od
cilja, pa se cilj i let usklađuju u tri kruga (`leadRounds`). Ako primalac trči
do linije, cilj ostaje na terenu: telo staje na liniji, a šake ga dočekuju sa ove
strane. Lopta se hvata do 0.4 m od šaka (`catchRadius`).
Dok su ruke spuštene ili jedna traži loptu, cilj je tačka prijema ispred grudi,
izračunata iz stvarne pozicije tela. Poza hvatanja uključuje se tek kada lopta
priđe primaocu. To sprečava dodavanje prema spuštenim šakama ili zamišljeno
držanje lopte tokom cele inbound faze.

### Pokazana ruka

Primalac na RS pokazuje gde hoće loptu, kao kod zamišljenog igrača koji gleda
njegove ruke. Levo ili desno podiže tu ruku u stranu, u visini ramena. Lopta ide
pravo u nju, dodavanjem u grudi, i kad odbrana zatvara liniju. Napred podiže obe
ruke iznad glave. Lopta tada ide lobom preko vrha. Pokazana ruka važi još 1 s
(`callMemory`) posle puštanja palice. Za to vreme ostaje podignuta i na modelu, a
nova strana je zamenjuje. Kad dodavanje krene, ruka je potrošena. Ako bi pokazana
ruka bila van terena, lopta ide u grudi. Nazad, od linije, takođe podiže obe ruke i
traži lob preko vrha.

Tačke prijema su izmerene na dlanovima oba riga, kao udeo visine igrača:

- ruka u stranu: 0.43 visine od ose tela, na 0.83 visine;
- obe ruke gore: 1.17 visine.

Za Shaqa je to 0.93 m u stranu na 1.79 m, odnosno 2.53 m. Za Chucka je 0.85 m na
1.64 m, odnosno 2.32 m. Kada je dodavanje upućeno na pokazanu ruku, primalac u
stavu ostaje okrenut ka liniji, pa mu ruka ne beži za loptom. CPU primalac se
pomera tako da baš ta ruka stigne na cilj.

| Situacija pri izbačaju                                              | Rezultat                                                         |
| ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Primalac pokazuje ruku levo ili desno                               | Dodavanje u grudi pravo u tu ruku, osim preko branioca kod lopte |
| Primalac pokazuje obe ruke gore                                     | Lob preko vrha u podignute ruke, vrh oko 3.8–4.0 m               |
| Otvorena linija, uključujući odbranu između primaoca i koša         | Brzo dodavanje u grudi, uz kompenzaciju gravitacije              |
| Odbrana zatvara liniju između aut linije i primaoca, blizu primaoca | Visoki lob preko odbrane, vrh oko 3.8 m                          |
| Zatvorena linija i primalac unutar 2 m od obruča                    | Neprecizan lob prema tabli, fizički odskok i borba za loptu      |
| Branilac stoji kod lopte na aut liniji, do 1.5 m od nje             | Veliki lob, vrh 2.25 m iznad višeg kraja putanje                 |

Pokazana ruka ima prednost nad izborom prema odbrani, osim kod branioca uz loptu.
Lob na obe podignute ruke ide u dubokoj zoni pod košem i dalje prema tabli, kao
rizičan lob.

Branilac parkiran uz loptu uvek dobija veliki lob (`spotGuardRadius`, `spotLobRise`):
kada primalac nije pokazao ruku, kada je pokazao obe ruke gore i kada je pokazao ruku
levo ili desno. Tada lob pada u pokazanu ruku. Ranije je ruka u stranu dobijala
dodavanje u grudi pravo kroz branioca kod lopte, pa ga je on presecao na R. Vrh je oko
4.55 m, a let traje oko 1.15 s. R ga ne preseca dok se penje. Na silasku branilac
može da ga preseče samo ako stigne do primaoca. Pravilo dubokog loba pod košem ima
prednost i ovde.

Duboki lob zadržava tačan položaj primaoca u dijagnostičkom `target`, dok se
`aim` namerno prebacuje iza ravni table. Lopta se sudara sa stvarnim colliderima
table/obruča i zadržava brzinu koju izračuna Rapier. Nema automatskog hvatanja
rizičnog loba. Zaštita obuhvata ceo domet zakucavanja i uključuje se i kada
primalac tokom leta utrči u tu zonu. Otvoreno dodavanje u grudi pod košem ostaje
dozvoljeno.

Odbrana preseca pritiskom na R: prozor traje 0.25 s od novog pritiska i zahteva
aktivno dugme i prelazak lopte kroz stvarni domet ruku. Provera koristi ceo
pređeni segment lopte i kretanje odbrambenog igrača između dva fizička koraka,
sa ograničenjem po visini. Dugo držanje R ne produžava taj prozor. Visoki lob
izvan dometa ne može biti presečen samo zbog poklapanja XZ koordinata.

Presecanje važi samo blizu primaoca, gde lopta silazi u njegove ruke: lopta mora
biti do 2.2 m (`interceptZone`) od šake u koju ide ili od cilja izbačaja. Kod aut
linije i na sredini putanje lopta je odozgo izvan igre. Preseći može branilac
uz primaoca ili onaj koji je pročitao pokazanu ruku i stigao do nje pre lopte.

CPU primalac pokazuje ruku 0.6 s (`aiCallTell`) pre nego što zatraži loptu. Pre
zahteva stane: loptu traži tek kad mu brzina padne na 0.2 m/s (`aiPlantSpeed`), jer
lopta ide tamo gde su mu šake u trenutku izbačaja, a zalet bi ih odneo dalje. Ako ne
stigne da stane, uzima je kad ostane 0.3 s (`aiLastCall`) do prekršaja. Ako
mu je branilac bliže od 3 m, pokazuje ruku na strani dalje od njega. Ako branilac
stoji pravo ispred njega, podiže obe ruke. Igrač zato može da pročita ruku i da
stane ispred nje. CPU branilac čita ruku u stranu tek kada je primalac drži bar
0.45 s (`aiReadDelay`). Tada staje ispred te ruke, 0.45 m bliže lopti. Kratak
pokret palicom i brz zahtev ga zato preteknu, a ruka koja se predugo drži ga
navodi na loptu.

## Odgovornosti u kodu

- `state/gameStore.ts`: numerisani zahtev za dodavanje; pauza i reset čiste zahtev.
  Autoritativni sat, položaj i fazu proverava simulacija.
- `simulation/tacticalPass.ts`: projekcija odbrane na putanju, izbor dodavanja
  (uključujući pokazanu ruku), rešavanje početne brzine i provere pređenih
  segmenata. Nema zavisnosti od Reacta.
- `simulation/ballHandling.ts`: `inboundCatchTarget`, tačka prijema u grudima ili u
  pokazanoj ruci, iz položaja tela i ugla.
- `entities/Duel.ts`: beleženje pokazane ruke sa RS (`showPassCall`,
  `freshPassCall`), CPU pokazivanje i čitanje ruke.
- `simulation/inboundPassController.ts`: lansiranje, hvatanje, presecanje, aut i
  obrada kontakta odmah nakon svakog Rapier koraka.
- `physics/ballCollision.ts`: trenutni sensor/collision-group režim. Dodavanja
  fizički udaraju u okruženje; kontakt sa igračima proveravaju dometi šaka i R.
- `entities/DuelArena.tsx`: simulacija pre svakog fiksnog fizičkog koraka, obrada
  leta posle koraka; `useFrame` ostaje za vizuelne efekte.
- `entities/Character.tsx`: poza za prijem i relativni položaj šaka.

Brzina se rešava iz `target = source + velocity * time + gravity * time² / 2`.
Za lob trajanje proizlazi iz uspona i pada oko izračunatog vrha putanje.
Posle lansiranja nema prepisivanja pozicije lopte ili navođenja prema igraču.
Promašaj zadržava fizičku brzinu i postaje slobodna lopta; hvatanje vraća postojeći
dvoručni hvat. Kratak otpušten tap pravca aktivira jab step, a držanje pravca
direktno započinje dribling posle praga prepoznavanja od 0.3 s.

Parametri su centralizovani u `src/game/data/game-config.json`, sekcija
`inbound.passing`. Nisu dodate biblioteke, novi cache/provider ili izmene GLB-a.

## Provera

`tests/inbound-passing.test.ts` proverava precizan 3D cilj, izbor putanje, granice
terena, visinu presecanja, vremenski prozor R i fizički let/odskok u stvarnom Rapier
svetu. Pokriva i utrčavanje pod koš nakon izbačaja. Za pokazanu ruku proverava
tačke prijema prema izmerenim dlanovima i izbor dodavanja uz svaku odbranu. Proverava
i hvatanje u pokazanoj ruci, povratak na grudi kad je ruka van terena, zonu
presecanja i branioca koji je pročitao ruku. Kontrolni slučajevi bez zone pokazuju
da bi ista lopta inače bila presečena kod aut linije i na sredini putanje.

`tests/browser/inbound.spec.ts` proverava čekanje 5+5, promenu položaja pre
izbačaja, hvatanje otvorenog dodavanja i loba, stvaran kontakt sa tablom/obručem,
presecanje na R i vraćanje na istu aut liniju posle koša ili auta.
Poseban scenario uključuje CPU kontrole i proverava da CPU sam zatraži dodavanje
i ide ka mestu prijema tokom fizičkog leta. Scenario sa braniocem kod lopte proverava
veliki lob, R bez presecanja na usponu i hvatanje kod primaoca.
Scenario sa gamepadom drži RS u stranu i proverava da dodavanje ide u tu ruku i
završava hvatanjem. Presecanje na R se proverava sa braniocem u liniji, tik iza
dometa zatvaranja, gde lopta silazi ka primaocu.
`tests/inbound-defense.test.ts` proverava slobodan hod i trk branioca, L1 stav,
borbu na R u stavu i ruke primaoca na RS. Proverava i pokazanu ruku sa RS, njeno
trajanje od 1 s i dodavanje u nju. Sa pravim CPU-om proverava i da CPU primalac
pokaže ruku dalje od branioca pre zahteva i da je CPU branilac pročita tek posle
0.45 s.

Sve statičke provere i **282 unit testa** prolaze. Svih **10 inbound browser
scenarija** prolazi. Screenshotovi su u `playtest/refactor/` (pokazana ruka,
hvatanje u njoj, veliki lob).
