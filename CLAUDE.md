# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projet

Dashboard personnel (UI en français, fr-CA) : brief quotidien mêlant recommandations boursières, paris sportifs (tous sports, si la value est bonne) et veille IA, avec suivi transparent de la performance « si j'avais tout suivi » vs les saisies réelles de l'utilisateur. Un agent Claude planifié (routine cloud, à venir) remplira la base chaque matin.

## Lancer le site

Site statique sans build, sans dépendance npm. Servir le dossier :

```
python -m http.server 8642
```

puis ouvrir http://127.0.0.1:8642/. Ouvrir `index.html` en `file://` fonctionne aussi. Pas de tests ni de linter — la vérification se fait au navigateur (Playwright MCP : captures aux largeurs 1440 et 375, les deux thèmes, console sans erreur).

## Architecture

Quatre scripts globaux chargés dans cet ordre (pas de modules) :

- `js/data.js` — `DB` : jeu de données de démonstration, **repli hors-ligne**. Sa forme est le contrat : elle reproduit exactement les tables Supabase.
- `js/api.js` — `Api` : accès REST Supabase (clé publishable, publique par conception; la sécurité vient du RLS). `loadAll()` recompose l'objet `DB` depuis les tables. La coercition `Number()` est délibérée : PostgREST peut renvoyer les `numeric` en chaînes.
- `js/charts.js` — `Charts` : SVG maison (courbe multi-séries avec crosshair/infobulle/navigation clavier, sparkline). Lit les couleurs dans les variables CSS au rendu — le graphique se recolore en re-rendant après un changement de thème.
- `js/app.js` — tout l'état et le rendu. `init()` tente Supabase puis se replie sur `data.js` (`state.remote`); le badge du masthead reflète la source. `TODAY` = `DB.brief.date` (le « jour » vient des données, pas de l'horloge — déterministe). En mode connecté, formulaires/suppressions/réglages écrivent dans Supabase; en repli, localStorage.

## Supabase

Projet « Bets et stocks », ref `isenovrhdaqbogtnulfz` (org personnelle `louismeunierr`, ca-central-1). 7 tables : `daily_briefs`, `ai_briefs`, `stock_picks`, `bet_picks`, `my_trades`, `my_bets`, `settings` (ligne unique id=1). Schéma via migrations (MCP `apply_migration`), jamais en SQL direct pour du DDL.

Modèle RLS assumé : contenu en lecture seule pour `anon` (l'agent écrira avec la clé `service_role`); `my_trades`/`my_bets`/`settings` ouverts à `anon` — app mono-utilisateur, 3 WARNs « policy always true » des advisors sont **acceptés**. Ne pas « corriger » ces politiques sans décision de l'utilisateur (le durcissement prévu serait Supabase Auth).

## Logique métier (invariants)

- Les montants suggérés ne sont **jamais stockés** : toujours recalculés depuis les bankrolls de `settings` (source de vérité unique).
- Mise d'un pari : ¼ Kelly plafonné à 3 % si `prob_est` existe, sinon `pct_bankroll`. P&L stock : dérivé de entry/exit/current, jamais stocké.
- Statuts en français : stocks `open|gagnant|perdant`, paris `pending|gagnant|perdant|nul` (contraintes CHECK en base).
- Verdicts de vente (`positionVerdict`) : stop touché / cible atteinte / échéance ≤ 3 j / proche de la cible (≥ 80 % du chemin) / garder.
- Format monétaire fr-CA avec **espace insécable** avant `$` (dans `fmtMoney`/`fmtPct`) — ne pas la remplacer par une espace normale.

## Design

Direction « Wealthsimple » exigée par l'utilisateur (il a rejeté les styles futuristes « trop IA ») : crème/noir chaud, Source Serif 4 pour les titres, Hanken Grotesk pour le reste, un seul accent bleu. Tokens dans `css/styles.css` (`:root`, surchargés par `prefers-color-scheme: dark` et `[data-theme]`). Couleurs de séries des graphiques (`--c-stocks` bleu, `--c-bets` orange) : validées par le script dataviz `validate_palette.js` contre les surfaces des deux thèmes — revalider si on les change. Mobile ≤ 640 px : la barre `.bottomnav` (boutons `data-tab`) remplace les onglets du haut.

`design-ideas.html` est un artéfact d'exploration abandonné, exclu de git.

**Déploiement :** GitHub Pages sert `main` (repo `louismeunierr/Bets-and-stocks-Dashboard`). À chaque modification de CSS/JS, **incrémenter le paramètre `?v=` des balises `<link>`/`<script>` dans index.html** — sinon les navigateurs (téléphone surtout) servent l'ancienne version en cache.
