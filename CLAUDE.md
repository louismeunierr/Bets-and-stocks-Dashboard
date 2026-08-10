# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projet

Dashboard personnel (UI en français, fr-CA) : brief quotidien mêlant recommandations boursières (achats ET ventes à découvert), paris sportifs (tous sports, si la value est bonne) et veille IA, avec suivi transparent de la performance « si j'avais tout suivi » vs les saisies réelles de l'utilisateur. Un agent Claude planifié (routine cloud) remplit la base chaque matin — **en production depuis le 31 juillet 2026**.

## Lancer le site

Site statique sans build, sans dépendance npm. Servir le dossier :

```
python -m http.server 8642
```

puis ouvrir http://127.0.0.1:8642/. Ouvrir `index.html` en `file://` fonctionne aussi. Pas de tests ni de linter — la vérification se fait au navigateur (Playwright MCP : captures aux largeurs 1440 et 375, les deux thèmes, console sans erreur).

## Architecture

Quatre scripts globaux chargés dans cet ordre (pas de modules) :

- `js/data.js` — `DB` : jeu de données de démonstration, **repli hors-ligne uniquement** (les données réelles vivent dans Supabase). Sa forme est le contrat des tables; il ne contient pas les colonnes récentes (`direction`, `prob_est`, `is_backup`) — le code les traite comme optionnelles.
- `js/api.js` — `Api` : accès REST Supabase (clé publishable, publique par conception; la sécurité vient du RLS). `loadAll()` recompose l'objet `DB`. La coercition `Number()` est délibérée : PostgREST peut renvoyer les `numeric` en chaînes.
- `js/charts.js` — `Charts` : SVG maison (courbe multi-séries avec crosshair/infobulle/clavier, sparkline). Lit les couleurs CSS au rendu — se recolore en re-rendant après un changement de thème.
- `js/app.js` — tout l'état et le rendu. `init()` tente Supabase puis se replie sur `data.js` (`state.remote`); badge de source dans le masthead. `TODAY` = `DB.brief.date` (le « jour » vient des données; date locale Toronto si la base est vide). En mode connecté, formulaires/suppressions/réglages écrivent dans Supabase; en repli, localStorage. Les contenus distants sont insérés via `textContent` uniquement (jamais innerHTML).

## Supabase

Projet « Bets et stocks », ref `isenovrhdaqbogtnulfz` (org personnelle `louismeunierr`, ca-central-1). Tables : `daily_briefs`, `ai_briefs`, `stock_picks`, `bet_picks`, `my_trades`, `my_bets`, `settings` (ligne unique id=1). Schéma via migrations (MCP `apply_migration`), jamais de DDL en SQL direct.

Colonnes clés de `stock_picks` : `direction` ('achat'|'vente'), `prob_est` (probabilité d'atteindre la cible), `is_backup`, `stop_price`/`target_price` (obligatoires pour les picks du jour). `bet_picks` : `odds` (décimale), `closing_odds` (pour le CLV), `prob_est` (sert au ¼ Kelly), `is_backup`.

Modèle RLS assumé : contenu en lecture seule pour `anon` (l'agent écrit avec la clé secrète); `my_trades`/`my_bets`/`settings` ouverts à `anon` — app mono-utilisateur, 3 WARNs « policy always true » des advisors sont **acceptés**. Ne pas « corriger » ces politiques sans décision de l'utilisateur (durcissement prévu si besoin : Supabase Auth).

## Agent du matin (routine cloud)

Routine `trig_011DEDJZ5HUvvweLu2LA5Zqk` « Bet & Stock — brief du matin » : cron `0 11 * * *` UTC (7 h Toronto l'été), modèle `claude-sonnet-5`, ce repo en source. Chaque passage : règle les résultats (cours, matchs, `closing_odds`), publie le brief (upsert sur `date`), ~10 picks stocks (mix achats/shorts, `prob_est` honnête, `is_backup` pour ceux sous la barre), 0-3 paris +EV (+ secours), veille IA.

Contraintes opérationnelles :
- L'environnement cloud (Default) doit autoriser **`*.supabase.co`** en Network access Custom — sans ça, toutes les écritures échouent (403 d'egress). C'était la cause de l'échec du tout premier run.
- Le prompt de la routine contient la clé secrète Supabase : **seul l'utilisateur peut modifier ce prompt** (le classificateur de sécurité de Claude Code bloque, à juste titre, la transmission du secret par Claude). Pour toute modification : préparer le texte et le faire coller par l'utilisateur. Copie locale de la clé dans `.env` (gitignoré).
- L'agent écrit parfois des formats inattendus (chaînes françaises pour `change_pct`, étiquettes anglaises) : le front doit rester tolérant plutôt que supposer le format.

## Logique métier (invariants)

- Montants suggérés **jamais stockés** : recalculés depuis les bankrolls de `settings`.
- Mise d'un pari : ¼ Kelly plafonné à 3 % si `prob_est`, sinon `pct_bankroll`. P&L stock directionnel : un short (`direction='vente'`) gagne quand le cours baisse.
- Les picks `is_backup` sont **exclus de tout le bilan** (courbe, KPI, segments, positions, CLV) et affichés dans la section « Si tu veux absolument jouer » (tickets pointillés) ou marqués « secours » dans l'historique.
- Les limites de perte sont des **avertissements, jamais des blocages** : bandeau rouge au-dessus des picks quand la limite hebdo est dépassée, mais rien ne s'arrête.
- Statuts en français : stocks `open|gagnant|perdant`, paris `pending|gagnant|perdant|nul` (CHECK en base).
- Verdicts de vente (`positionVerdict`) directionnels : stop/cible/échéance ≤ 3 j/proche de la cible/garder.
- Format monétaire fr-CA avec **espace insécable** avant `$` (`fmtMoney`/`fmtPct`) — ne pas la remplacer par une espace normale.

## Design

Direction « terminal sombre » choisie par l'utilisateur (9 août 2026) : **sombre par défaut** façon terminal financier — noir bleuté profond, accent bleu électrique, bandeau ticker défilant des marchés sous le masthead, badge « Connecté » à pulsation verte. Typo **hybride éditoriale** : Source Serif 4 pour les titres (identité « brief du matin » conservée), IBM Plex Mono pour toutes les données (KPI, prix, %, cotes, colonnes numériques — c'est la signature du site). Le crème « Wealthsimple » d'origine reste le thème clair secondaire, via le toggle. Tokens dans `css/styles.css` (`:root` = clair, surchargés par `prefers-color-scheme: dark` et `[data-theme]`; le défaut sans préférence enregistrée est posé en `data-theme="dark"` par le script inline de `index.html`). Couleurs de séries validées avec le validateur du skill dataviz contre les surfaces des deux thèmes (sombre : `--c-stocks` #4287e2, `--c-bets` #c9781f; clair : #2a78d6/#eb6834) — revalider si on les change. La courbe de perf trace le réalisé, plus un **segment final en tirets avec point creux** = latent des positions ouvertes (option `dashedTail`/`tailNote` de `Charts.lineChart`). Mobile ≤ 640 px : la barre `.bottomnav` (boutons `data-tab`) remplace les onglets du haut; les cartes de grilles ont `min-width: 0` pour que les tableaux défilent à l'interne.

`design-ideas.html` est un artéfact d'exploration abandonné, exclu de git.

## Déploiement

GitHub Pages sert `main` (repo `louismeunierr/Bets-and-stocks-Dashboard`) → https://louismeunierr.github.io/Bets-and-stocks-Dashboard/. À chaque modification de CSS/JS, **incrémenter le paramètre `?v=` des balises `<link>`/`<script>` dans index.html** — sinon les navigateurs (téléphone surtout) servent l'ancienne version en cache. Le push se fait en HTTPS avec le compte `louismeunierr` (configuré en local sur le repo; le compte git global est dloptimisation).
