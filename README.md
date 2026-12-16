# EMPIRE CITY

Ein neu aufgebauter Browser-Prototyp für ein modernes isometrisches Multiplayer-Wirtschaftsspiel.

## Aktueller Umfang

- Registrierung und Login mit Passwort-Hashing
- Persistente lokale SQLite-Datenbank
- Startprofil mit 10 Mrd. virtuellen Bankschulden
- Virtuelles Startguthaben von 25 Mio.
- The Grand: 6×5-Slot mit serverseitigen Einsätzen und Gewinnen
- Cluster-Treffer mit Wilds, Kaskaden, Freispielen, Multiplikatoren und Jackpot
- Gestaffelter Walzenstopp, optionale Soundeffekte und Leertasten-Steuerung
- Serverautorisierte Missionen und Einnahmen
- Schuldentilgung
- Serverseitige Zinsberechnung mit gespeichertem Zeitstempel
- Gadget-Shop und Inventar
- Immobilien-/Unternehmens-Käufe als erste Wirtschaftsschleife
- Rangliste nach Nettovermögen
- Socket.IO Online-Status und Live-Ranglisten-Updates
- Responsive isometrische Stadtoberfläche

## Voraussetzungen

- Node.js 22.x
- npm

## Start

```bash
npm install
cp .env.example .env
```

Unter Windows PowerShell statt `cp`:

```powershell
Copy-Item .env.example .env
```

Danach:

```bash
npm start
```

`npm start` baut die TypeScript-/PixiJS-Slot-Oberfläche mit Vite und startet danach den Server. Öffne `http://localhost:3000`.

Der Slot-Renderer nutzt TypeScript, PixiJS und GSAP. `npm run typecheck` prüft die Slot-Typen separat.

## Entwicklungsmodus

```bash
npm run dev
```

## Testen

```bash
npm test
npm run typecheck
```

## Render-Bereitstellung

Render als Web Service mit dem Projektordner als Root-Verzeichnis anlegen:

- Build Command: `npm install`
- Start Command: `npm start`
- Umgebungsvariablen: `NODE_ENV=production` und ein eigener zufälliger `SESSION_SECRET`
- `PORT` nicht fest setzen; Render stellt ihn bereit.

Die SQLite-Daten liegen unter `data/`. Render-Dateisysteme sind standardmäßig nicht persistent; ohne Persistent Disk gehen Konten und Sitzungen bei Neustarts oder Deployments verloren.

## Projektstruktur

```text
vite.config.mjs
tsconfig.json
client/
  assets/slot-symbols.svg
  index.html
  styles/main.css
  styles/slot.css
  scripts/app.js
  scripts/slot.ts
  scripts/api.js
server/
  app.js
  database/db.js
  routes/auth.js
  routes/game.js
  services/slot.js
  services/economy.js
  services/bank.js
  services/inventory.js
  services/leaderboard.js
  realtime/socket.js
tests/
  economy.test.js
  slot.test.js
```

## Wichtige Spielregeln im Prototyp

- Neue Konten starten mit 10.000.000.000 € Schulden.
- Neue Konten starten mit 25.000.000 € virtuellem Guthaben.
- Zins: 0,1 % pro vollständigem 10-Minuten-Intervall.
- Zinsen werden bei jeder Kontenabfrage und jeder wirtschaftlichen Aktion nachgezogen.
- Es wird nur auf die verbleibende Schuld verzinst.
- Zinsen laufen auch offline weiter; für ein echtes Live-Spiel sollte diese Regel vor dem Start final gebalanced werden.
- The Grand bietet Einsätze von 25.000 bis 250.000 €. Fünf Könige zahlen den Grand Jackpot (5.000× Einsatz), sechs oder mehr den Mega-Jackpot (50.000× Einsatz). Beim Höchsteinsatz sind das 12,5 Mrd. €.
- Drei Freispiel-Sterne starten acht Freispiele. Der Multiplikator steigt während längerer Freispiele schrittweise bis ×5. Gewinne werden dem virtuellen Guthaben gutgeschrieben und können bei der Bank getilgt werden.
- Alle Geldänderungen erfolgen serverseitig und werden in einer Transaktionshistorie protokolliert.
- Es gibt keine Echtgeld-Einsätze, Auszahlungen oder realen Preise.

## Entwicklungsstand und nächste Schritte

Dies ist ein lauffähiger vertikaler Prototyp, kein fertig ausbalanciertes Live-Multiplayer-Spiel.

Als nächste Ausbaustufen sind vorgesehen:

1. PostgreSQL-Migration und Datenbankmigrationen
2. Redis für skalierte Präsenz und Leaderboards
3. Vollständiges isometrisches Tile-/Gebäudesystem mit Kamera und Interaktion
4. Multiplayer-Lobbys, Gilden und Events
5. Weitere Automaten, Auszahlungsquoten und Bonusfeatures
6. Immobilienausbau, Handel und Unternehmenssimulation
7. Rate-Limits, CSRF-Schutz, E-Mail-Verifizierung, Moderation und Produktionsmonitoring

## Sicherheitshinweise

- `.env` niemals committen.
- `SESSION_SECRET` vor Veröffentlichung ersetzen.
- SQLite ist für lokale Entwicklung und kleine Tests gedacht.
- Vor öffentlichem Betrieb sind zusätzliche Sicherheitsmaßnahmen, Backups, Monitoring und Lasttests erforderlich.
