# SUITS. na početnom ekranu

U meniju pauze izaberi **APP / OFFLINE**. U uspravnom položaju telefona uputstvo se pojavljuje i ispod poruke za okretanje ekrana.

## Instalacija

Dugme INSTALL se pojavljuje samo kada browser ponudi `beforeinstallprompt`. Dodir direktno poziva njegov dijalog. Uputstvo je dostupno i kada browser sam upravlja instalacijom.

- Chrome na Androidu — ⋮ → Add to Home screen → Install, ako je ponuđeno.
- Firefox na Androidu — ⋮ → More → Add app to Home screen. Starije verzije mogu prikazati Install.
- Samsung Internet — ☰ → Add page to → Home screen ili ponuđena ikonica. Edge na Androidu može ponuditi Add to phone.
- iPhone ili iPad — u Safariju izaberi Share → Add to Home Screen i uključi Open as Web App ako postoji. Na podržanom macOS-u u Safariju potraži File → Add to Dock.
- U ugrađenom browseru društvene mreže otvori stranicu u običnoj kartici. Ako browser ne nudi instalaciju, igra i dalje može da se igra u kartici.

Operativni sistem i browser određuju dostupne komande. Oznaka browsera služi samo za izbor teksta. Proizvođač često nije vidljiv u Android oznaci. SUITS ne zahteva model telefona i ne može da očitava ili menja dozvole pokretača. Ako se prečica ne pojavljuje, na nekim Xiaomi i Redmi telefonima vredi proveriti dozvolu Home screen shortcuts za browser. To nije potvrđen uzrok pada prilikom pokretanja.

## Pokretanje i dijagnostika

Manifest postavlja stabilan identitet i početnu putanju na ./ u okviru datog domena. Otvara se zaseban prozor, sa orijentacijom koju dozvoli uređaj. U instaliranoj mobilnoj igri dodirni TAP TO PLAY. Posle dodira igra traži ceo ekran i horizontalni položaj ako su podržani, pa izvršava kod 3D igre. U običnoj kartici igra kreće automatski. Ako ostane uspravna, okreni uređaj ručno. Vite deli početni JS i kod igre. Worker može već u pozadini da sačuva oba.

APP / OFFLINE → Startup & device help prikazuje da li worker upravlja stranicom. Poslednja dostignuta faza prethodnog otvaranja ostaje lokalno na istom domenu ako je skladište dostupno. Zapis o prvom kadru govori da je petlja renderovanja stigla do tog koraka. Ne potvrđuje da je fizički ekran prikazao kadar. Ako uređaj ne otvori ni HTML, prethodni zapis može ostati nepromenjen.

## Dostupnost bez mreže

Ikonica, aktivan worker i dostupnost svih fajlova su tri različita stanja. Proveri **APP / OFFLINE** dok postoji mreža. Ako fajlovi nedostaju, izaberi **SAVE FOR OFFLINE PLAY**. Može biti potrebno približno 32 MB prenosa pri prvom čuvanju. Kada se pojavi **Ready offline**, proverene su stranica, paket koda aktivne verzije, modeli oba igrača, sedam produkcijskih animacija, portreti i tekstura lopte. Fontovi imaju sistemsku zamenu. Browser može naknadno osloboditi prostor, pa se stanje proverava pri svakom otvaranju panela.

Build generiše `sw.js` na osnovu Vite izlaza i manifesta resursa igre. Prvi zahtevi mogu biti poslati pre preuzimanja kontrole nad stranicom. Zato eksplicitno čuvanje dopunjava samo ono što nedostaje. Worker ne preuzima arhive, proizvoljne URL-ove ili razvojne klipove na zahtev panela. Pri učitavanju medija proverava ETag i koristi lokalnu kopiju kada mreža izostane. HTML prijave ne sme zameniti model. Za prolazne serverske greške na početnoj putanji postoji lokalna rezerva. Greške autentifikacije ostaju vidljive.

Nova verzija workera čeka da se zatvore otvorene sesije prethodne verzije. Ako panel prijavi neslaganje verzija, zatvori sve SUITS kartice i prozore tog domena, pa ponovo otvori aplikaciju. Staging i produkcija koriste odvojena skladišta. Registracija je aktivna samo u produkcijskom buildu, uključujući staging deploy.

## Ciljana provera

Pokreni `node --import tsx --test --test-isolation=none tests/install-offer.test.ts tests/pwa.test.ts` i `npm run build`. Na telefonu proveri svežu instalaciju, start sa ikonice, ulazak u igru, čuvanje za rad bez mreže i ponovno pokretanje bez mreže. Testovi sa simuliranim kešom ne mogu potvrditi ponašanje Android pokretača.
