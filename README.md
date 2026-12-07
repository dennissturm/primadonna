# Primadonna

Strichliste für die Mannschaftskasse – per Sprache. Installierbare Web-App (PWA), alle Daten bleiben auf dem Handy (IndexedDB). Das Repo enthält keine persönlichen Daten; der Kader kommt per Backup-Import aufs Handy.

```
npm install
npm test          # Unit-Tests (Parser, Namen, Speicher, Backup, Sprache)
npm run build     # Produktions-Build unter /primadonna/ + Prüfungen
npm run preview   # Build lokal ansehen: http://localhost:4173/primadonna/
npm run e2e       # End-to-End-Test im lokal installierten Chrome
```

Aufbau: `src/parser.ts` (Befehle verstehen), `src/match.ts` (Namen zuordnen, Spitznamen lernen),
`src/storage.ts` (einzige Speicher-Schicht, Schema-Version + Migrationen), `src/backup.ts` (CSV, JSON, Import),
`src/speech.ts` (Web Speech), `src/sw.js` (Service Worker), `src/main.ts` (Oberfläche).
Deploy: GitHub Action `.github/workflows/deploy.yml` bei jedem Push auf `main`.
