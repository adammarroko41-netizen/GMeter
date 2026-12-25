# Fahransicht, Gesamt-G und Ergebnis – Entwurf

Stand 2026-12-25, im Gespräch freigegeben (Variante A). Ergänzt `2026-12-25-gmeter-design.md`.

## Ziel

GMeter soll auf der Rennstrecke mit einem Blick lesbar sein und nach dem Stopp sofort zeigen, was die Fahrt gebracht hat. Heute stehen während der Aufnahme fünf Zeilen kleiner Zahlen, Moduswahl und Tableiste auf dem Bildschirm, und nach dem Stopp erscheint nur „Session gespeichert“.

## Verhalten

1. **Fahransicht.** Öffnet sich beim Start der Aufnahme als Vollbild: immer dunkel, ohne Tableiste. Inhalt: Dauer, Modus, große Gesamt-Zahl mit Maximum, G-Kreis, Pause/Weiter, Stopp. Hochkant und quer nutzbar. Die Ausrichtung ist vom Start bis zum Stopp gesperrt, damit Querkräfte das Bild nicht drehen.
2. **Gesamt-G.** √(längs² + quer²) desselben Augenblicks. Vertikal zählt nicht mit. Spitze und gehaltener Wert (0,5 s) wie bei den Richtungen. Ältere Sessions bleiben lesbar, ihr Gesamt-G wird beim Öffnen aus den Rohdaten berechnet.
3. **Ergebnis.** Nach dem Stopp: Gesamt-G groß, darunter Beschleunigen, Bremsen, Links und Rechts, alles als gehaltene Werte. „Kurven ansehen“ öffnet die Details, „Fertig“ schließt. In den Details steht Gesamt zusätzlich als eigene Zeile mit Spitze und gehalten.
4. **Fehltipper.** Stopp wird 1 s gehalten, mit sichtbarem Fortschritt. Kurzes Antippen tut nichts. Mit VoiceOver genügt das normale Aktivieren. „Peaks“ heißt „Zurücksetzen“ und ist während einer Aufnahme nur in der Pause zu sehen. Es betrifft nur die Anzeige, die gespeicherte Session behält alle Werte.
5. **Verrutschtes Handy.** In den Modi Auto und Sonstiges erscheint nach 1 s Kippung über 30° die Zeile „Handy verrutscht? Im Stand prüfen“, ohne Ton und Vibration. Sie verschwindet, wenn die Lage wieder 1 s passt. Regel und Schwellen sind dieselben wie bei der gespeicherten Markierung.

Meldungen wie „Messung war 5 s unterbrochen“ oder Speicherfehler müssen in Fahransicht und Ergebnis sichtbar sein. Schlägt das Speichern fehl, schließt sich die Fahransicht, und die Meldung steht im Live-Tab.

## Wege

- **Eigener Vollbildschirm für Fahrt und Ergebnis (gewählt).** Klare Trennung, die Live-Ansicht wird einfacher.
- Live-Ansicht umbauen: etwas weniger Arbeit, vermischt aber Einrichten und Fahren.
- Bei der Anzeige wurde „nur Zahlen“ (Variante B) verworfen: Die Richtung müsste man lesen.

## Nicht dabei

GPS, Tempo, Rundenzeiten, Session-Namen, Bild zum Teilen, Umbenennen von „Montage nullen“, Achterbahn-Beschriftung des Kreises.

## Nur am iPhone prüfbar

Lesbarkeit bei Sonne und Vibration, Sperre der Ausrichtung unter echten Querkräften, Warnung bei echtem Verrutschen.
