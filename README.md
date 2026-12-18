# Themis

Themis este o aplicație de chat pentru Windows care rulează modele AI direct pe calculatorul tău. Conversațiile rămân pe disc, la tine. Internetul e folosit doar când descarci un model, când pornești căutarea web sau vremea și la verificarea de versiune nouă de la pornire.

![Conversație în Themis](docs/chat.png)

## Instalare

1. Descarcă `Themis-Setup-1.1.0.exe` din [ultima versiune](https://github.com/andrei1000z/themis/releases/latest) și rulează-l.
2. Installerul nu e semnat digital, așa că Windows SmartScreen poate afișa un avertisment. Apasă „More info”, apoi „Run anyway”.
3. Pentru modelele mari, instalează și [Ollama](https://ollama.com/download). Atlas 1 merge și fără Ollama.

Ai nevoie de Windows 10 sau 11 pe 64 de biți. Cu 8 GB de RAM merg modelele mici, cu 16 GB merg bine cele de 4B parametri.

## Ce face

- La prima pornire îți citește memoria, procesorul și placa video, iar butonul „Alege cele mai bune modele” îți recomandă ce se potrivește pe calculatorul tău.
- Răspunsurile apar pe măsură ce sunt scrise. Poți alege modelul și cât de mult să gândească (Rapid, Echilibrat, Profund).
- Modelele care știu să folosească unelte pot căuta pe web, calcula, afla data și vremea. Fiecare unealtă se oprește din meniul „+”.
- Poți atașa poze, PDF-uri și fișiere text, prin buton, lipire sau tragere în fereastră.
- Dictezi cu microfonul (transcrierea o face whisper.cpp, local) sau vorbești cu modelul în modul voce.
- Istoricul are căutare în tot textul conversațiilor, redenumire și export în Markdown. Un mesaj trimis poate fi editat și retrimis.
- Din setări alegi tema, scrii instrucțiuni personale pe care modelul le primește la fiecare conversație și poți cere ca răspunsurile să fie citite cu voce tare.
- Pe laptopurile fără placă video dedicată, Themis pornește Ollama cu accelerare Vulkan pe placa integrată. Pe un i7-1255U cu Iris Xe, citirea promptului a crescut de la aproximativ 25 la 105 tokeni pe secundă.

![Alegerea modelelor](docs/models.png)

## Atlas 1

Atlas 1 este un model de 47 de milioane de parametri, antrenat de la zero pe text în română. Vine în installer și rulează pe un motor scris pentru el în JavaScript, cu produsul matrice-vector în WebAssembly SIMD (`atlas.js`). Testele compară motorul cu implementarea din PyTorch, token cu token.

E un model foarte mic. Ține o conversație scurtă în română, dar greșește des la fapte. Nu poate cere singur o unealtă, așa că aplicația alege în locul lui după cuvintele din mesaj: un calcul merge la calculator, „cât e ceasul” la ceas, „vremea în Cluj” la prognoză, iar „caută…” la căutarea web. Calculul, ora și vremea sunt afișate direct, iar rezultatele căutării îi sunt date modelului ca să răspundă pe baza lor. Pentru întrebări serioase alege un model din lista Ollama.

Greutățile Atlas 1 pot fi folosite doar necomercial (CC BY-NC 4.0), pentru că o parte din textele de antrenare au această licență.

## Scurtături

| Taste | Acțiune |
|---|---|
| Ctrl+N | Conversație nouă |
| Ctrl+K | Caută în conversații |
| Ctrl+, | Setări |
| Enter / Shift+Enter | Trimite / rând nou |

## Pentru dezvoltatori

Aplicația e făcută cu Electron și JavaScript simplu, fără framework și fără pas de build pentru interfață.

```
npm install
npm run vendor     # descarcă greutățile Atlas 1 și whisper.cpp în vendor/
npm start
npm run lint
npm run typecheck
npm test
npm run build      # scrie installerul în release/
```

Fișierele principale:

- `main.js` pornește fereastra, serverul Ollama propriu (portul 11435) și procesul Atlas (portul 11436).
- `atlas.js` conține tokenizerul, modelul și serverul pentru Atlas 1.
- `tools.js` conține uneltele: calculator, căutare web, vreme, dată.
- `renderer/` conține interfața.

## Licențe

Codul are licența MIT. Installerul mai conține whisper.cpp și modelul Whisper small (MIT), fonturile Google Sans Flex (OFL) și Material Symbols (Apache 2.0), pdf.js (Apache 2.0) și greutățile Atlas 1 (CC BY-NC 4.0).

## In English

Themis is a Windows desktop app for chatting with AI models that run on your own machine, through Ollama and through a small built-in engine for Atlas 1, a 47M-parameter Romanian model trained from scratch. The interface is in Romanian. Download the installer from the [latest release](https://github.com/andrei1000z/themis/releases/latest).
