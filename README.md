# Pharaoh's Riches

Eine browserbasierte Slot-Demo mit virtuellem Spielgeld und Konten. Es gibt keine Echtgeld-Einsätze, Käufe, Auszahlungen oder realen Preise.

## Starten

Voraussetzung ist Node.js 20 oder neuer.

```sh
npm install
npm start
```

Die App ist anschließend unter `http://localhost:3000` erreichbar.

## Spielregeln

- 6 Walzen und 5 Reihen; zusammenhängende Gruppen ab 5 Symbolen gewinnen.
- Gewinnsymbole verschwinden und werden durch neue Symbole ersetzt; dadurch sind Kaskaden möglich.
- Der Pharao ist Wild, Anubis löst mit mindestens 3 Symbolen 10 Freispiele aus, der Skarabäus steigert den Gewinnmultiplikator und der Wächter verwandelt benachbarte Symbole in Wilds.
- Freispiele beginnen mit ×2, steigen nach 5 gespielten Freispielen auf ×3 und nach 10 auf ×5.
- Mindestens 3 Schatztruhen starten Hold & Win. Gefundene Münzen bleiben liegen; Treffer setzen die 3 Versuche zurück.
- Ergebnisse und Spielgeld werden auf dem Server berechnet und gespeichert. Animationen beeinflussen das Ergebnis nicht.

Die Spielansicht ist als kompakte Ein-Bildschirm-Oberfläche gestaltet. Eigene SVG-Illustrationen für Tempel, Figuren und facettierte Edelsteine sind direkt enthalten; Gewinnsymbole zeigen ihre Auszahlungsbasis, Bonusrollen sind durch Silhouetten, Akzentfarben und Kurzlabels unterscheidbar. Walzen, Kaskaden und Bonusereignisse werden animiert und mit optionalen Sounds inszeniert. Die Walzenanimation nutzt eine kurze, nahtlos wiederholte Symbolfolge, um unnötige SVG-Arbeit zu vermeiden. Zufällige Walzen während des Drehens sind rein visuell – das Ergebnis wird ausschließlich vom Server berechnet.
