# Horaires TXIK TXAK — données pour le widget du site

Ce dépôt transforme chaque nuit le GTFS du réseau TXIK TXAK (publié sur transport.data.gouv.fr)
en petits fichiers JSON lus par le widget « Trouver un horaire à un arrêt » de txiktxak.fr.

## Fonctionnement

1. Chaque nuit, le robot (`.github/workflows/maj-horaires.yml`) télécharge le GTFS depuis le PAN.
2. Le script `scripts/build_horaires.py` le transforme en JSON et le contrôle :
   au moins 40 lignes, validité d'au moins 7 jours, des courses aujourd'hui.
3. Si les contrôles réussissent, les données sont enregistrées dans `docs/data/` et publiées
   sur GitHub Pages. Sinon, rien n'est publié : le widget garde les données précédentes
   et GitHub envoie un mail d'échec au propriétaire du compte.

## Fichiers publiés

- `data/index.json` : période de validité, lignes et directions.
- `data/lignes/<id>.json` : arrêts (avec accessibilité fauteuil) et passages d'une ligne.
- `index.html` : page de test du widget.

## En cas d'alerte

Ouvrir l'onglet **Actions**, cliquer sur l'exécution en échec et lire l'étape en rouge :
le message indique la cause (GTFS illisible, expiré, incomplet). Une fois le GTFS corrigé
sur le PAN, relancer avec **Run workflow** ou attendre la nuit suivante.

## Données

Horaires théoriques du réseau TXIK TXAK, licence ODbL, source transport.data.gouv.fr.
