# Finanzraum

Eine persönliche Finanz-Sandbox mit Einnahmen und Ausgaben, frei ergänzbaren Spalten, Dashboard und automatisch erzeugten Diagrammen. Konten und Buchungen sind voneinander getrennt; angemeldete Benutzer sehen nur ihre eigenen Daten.

## Voraussetzungen

- Node.js 22.x
- npm

## Start

```bash
npm install
Copy-Item .env.example .env
npm start
```

Unter Linux/Ubuntu statt `Copy-Item`:

```bash
cp .env.example .env
```

Setze in `.env` ein eigenes, langes `SESSION_SECRET` und öffne danach `http://localhost:3000`.

## Funktionen

- Registrierung und Login mit Passwort-Hashing und persistenten Sitzungen
- Einnahmen und Ausgaben erfassen, bearbeiten und löschen
- Eigene Text-, Zahlen- und Datumsspalten pro Konto hinzufügen
- Dashboard mit Saldo, Einnahmen-/Ausgabenverlauf und Kategorienübersicht
- Zeitraumfilter, Suche und Buchungsfilter
- CSV-Export einschließlich eigener Spalten

Die Diagramme basieren auf den erfassten Buchungen. Es gibt keine automatische Bankanbindung; Einträge werden manuell angelegt.

## Entwicklung und Tests

```bash
npm run dev
npm test
```

## Daten

SQLite-Dateien liegen unter `data/`. Buchungen und Spalten werden mit einer Benutzer-ID gespeichert. Der erste Start nach dem Wechsel vom Spiel-Prototyp übernimmt bestehende Benutzerkonten samt Passwort-Hashes und entfernt spielbezogene Tabellen. Neue Finanzdaten bleiben bei weiteren Starts erhalten.

Für ein öffentliches Deployment muss das Dateisystem persistent sein, sonst gehen Konten und Buchungen bei Neustarts verloren. Setze außerdem `NODE_ENV=production` und ein eigenes zufälliges `SESSION_SECRET`.
