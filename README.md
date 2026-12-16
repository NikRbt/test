# EMPIRE CITY

Ein schlankes Konto-Grundgerüst mit Registrierung, Login und persistenten Sitzungen. Spiel- und Wirtschaftsfunktionen sind vorerst entfernt.

## Voraussetzungen

- Node.js 22.x
- npm

## Start

```bash
npm install
cp .env.example .env
npm start
```

Unter Windows PowerShell statt `cp`:

```powershell
Copy-Item .env.example .env
```

Öffne danach `http://localhost:3000`.

`SESSION_SECRET` sollte vor dem öffentlichen Betrieb als Umgebungsvariable gesetzt werden. SQLite-Daten liegen unter `data/`. Beim ersten Start nach diesem Umbau werden vorhandene Benutzerkonten samt Passwort-Hashes übernommen; Spieltabellen und spielbezogene Kontofelder werden entfernt.

## Entwicklung und Tests

```bash
npm run dev
npm test
```

## Render-Bereitstellung

- Build Command: `npm install`
- Start Command: `npm start`
- Umgebungsvariablen: `NODE_ENV=production` und ein eigener zufälliger `SESSION_SECRET`
- `PORT` nicht fest setzen; Render stellt ihn bereit.

Render-Dateisysteme sind standardmäßig nicht persistent. Ohne Persistent Disk gehen Konten und Sitzungen bei Neustarts oder Deployments verloren.
