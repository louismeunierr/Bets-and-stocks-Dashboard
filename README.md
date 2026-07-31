# Bet & Stock — le brief du matin

Dashboard personnel qui livre chaque matin un brief complet : récap des marchés, ~10 idées de trades classées par probabilité (achats et ventes à découvert, avec stop, cible et plan de sortie), paris sportifs à valeur attendue positive (tous sports), et veille IA. Le tout avec un suivi de performance transparent : « si j'avais tout suivi, j'aurais fait combien ? » — flops inclus.

**Site :** https://louismeunierr.github.io/Bets-and-stocks-Dashboard/

## Comment ça marche

```
Agent Claude (routine cloud, chaque matin ~7 h)
  → recherche web : nouvelles, cours, cotes, résultats des matchs
  → écrit dans Supabase (Postgres + API REST, sécurisé par RLS)
      → le dashboard (site statique, aucune dépendance) lit la base en direct
```

- **L'agent** règle d'abord les résultats de la veille (clôtures, matchs, cotes de fermeture pour le CLV), puis publie l'édition du jour. Les idées sous sa barre de conviction sortent quand même, étiquetées « pas une reco » et exclues du bilan.
- **Le dashboard** calcule tout côté client : mises au ¼ Kelly, P&L directionnel, verdicts de vente (garder / surveiller / vendre), segments de performance par sport et par niveau de risque, garde-fous de discipline (avertissements, jamais de blocage).
- **Cinq onglets :** Aujourd'hui · Si j'avais tout suivi · Mes trades & paris · Veille IA · Réglages. Version mobile avec navigation en bas d'écran.

## Lancer en local

```
python -m http.server 8642
```

puis ouvrir http://127.0.0.1:8642/. Sans connexion à la base, le site se replie sur des données de démonstration locales.

## Avertissement

Rien ici n'est un conseil financier : ce sont des idées à étudier, jamais des certitudes. Investir comporte un risque de perte; les paris sportifs aussi. Le jeu doit rester un jeu — besoin d'aide ? [Jeu : aide et référence](https://www.jeu-aidereference.qc.ca/), 1 800 461-0140.
