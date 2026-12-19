# ADR 0013 — Périmètre hors ligne et résolution des conflits par type de donnée

- **Statut :** Proposé — ouverture de la Phase 5 (2026-12-19). Le périmètre est provisoire tant que D-21 n'est pas tranchée.
- **Date :** 2026-12-19.

## Contexte

Le prompt maître exige :

- des règles de résolution des conflits définies par type de donnée et documentées ;
- un arbitrage humain, jamais « dernier écrit gagne », pour les approbations, les permis, les incidents graves et les autres données sensibles.

Toutes les données n'ont pas à être saisies hors ligne. Plus le périmètre est large, plus les conflits possibles sont nombreux.

## Décision

### 1. Périmètre hors ligne proposé (hypothèse provisoire de D-21)

Le critère retenu : un geste qui se fait **sur place, au moment des faits**, et dont le retard de saisie fait perdre de l'information.

| Geste                                                                                     | Hors ligne                     | Raison                                                             |
| ----------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------ |
| Déclarer un incident (brouillon, puis soumission), avec photos                            | Oui                            | Fait sur place ; création seule.                                   |
| Déclarer un déversement, avec photos                                                      | Oui                            | Idem.                                                              |
| Scanner l'étiquette QR d'un équipement et lire son état                                   | Oui, lecture du dernier paquet | La disponibilité affichée porte la date du paquet.                 |
| Enregistrer un contrôle d'équipement                                                      | Oui                            | Ajout seul (P4-02) ; aucun conflit possible.                       |
| Exécuter une inspection confiée (réponses, photos, fin)                                   | Oui                            | Fait sur place ; inspecteur désigné.                               |
| Consulter un permis en cours et sa consignation                                           | Oui, lecture seule             | Présence de l'information sur le lieu de travail.                  |
| Approuver, activer, suspendre, clôturer un permis ; poser ou retirer un point d'isolement | **Non**                        | Conditions évaluées à l'heure du serveur ; sécurité des personnes. |
| Approbations (enquêtes, documents, évaluations, analyses de tâche)                        | **Non**                        | Données sensibles ; séparation des tâches revérifiée en direct.    |
| Qualification et traitement des incidents, CAPA, administration                           | **Non**                        | Bureau, pas terrain.                                               |

Ce qui n'est pas hors ligne reste accessible dans l'application **en ligne seulement**. Sans réseau, le geste est refusé sur l'appareil avec un message clair ; il n'est pas mis en file.

### 2. Règles de conflit par type de donnée

| Type de donnée                                                              | Conflit possible                         | Règle                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Création avec `id` client (incident, déversement, contrôle, constat, photo) | Non                                      | Rejeu identique accepté sans doublon. Même `id` et contenu différent : `id_taken`, l'événement est « rejeté » et l'utilisateur voit les deux versions.                                |
| Enregistrement en ajout seul (contrôle d'équipement, relevé, preuve)        | Non                                      | Une correction est un nouvel enregistrement motivé, jamais une écriture sur l'ancien.                                                                                                 |
| Brouillon modifié par son seul auteur (incident, déversement)               | Rare (deux appareils du même compte)     | `409` de version, passage en « conflit », **choix humain** : garder la version du serveur ou réappliquer la saisie locale sur la nouvelle version. Aucune fusion automatique.         |
| Réponse d'inspection                                                        | Oui (deux inspecteurs, ou web et mobile) | Même règle : `409` de version de la réponse, choix humain point par point.                                                                                                            |
| Transition d'état (soumettre, terminer, clôturer)                           | Oui                                      | `409` (version) ou `403` avec `refusal` : « conflit » ou « rejeté ». **Jamais de nouvel essai automatique sur la nouvelle version** : la personne revoit l'état du serveur et décide. |
| Incident grave, permis, approbation                                         | Oui                                      | Hors ligne exclu (approbations, permis) ou transition soumise à la règle précédente. L'arbitrage est humain dans tous les cas.                                                        |
| Données de référence (classification, équipements, checklists)              | Non (lecture seule sur l'appareil)       | Le paquet du serveur remplace la copie locale. Une saisie qui s'appuie sur une référence devenue inactive est jugée par le serveur et peut être « rejetée » avec son code.            |

### 3. Arbitrage humain

- Un conflit s'affiche avec la valeur du serveur, la saisie locale, leurs heures (heure du serveur et heure locale déclarée) et l'auteur côté serveur.
- La décision (garder le serveur, ou réappliquer la saisie locale) produit **un nouvel événement** avec la version actuelle. Il suit le chemin normal, permissions et audit compris. Rien n'est écrasé sans nouvelle requête.
- Abandonner une saisie locale en conflit est un geste explicite. Il est confirmé, compté et visible dans le journal de l'appareil.

## Conséquences

- Les lots de terrain (P5-07 à P5-10) n'ouvrent hors ligne que les gestes de la colonne « Oui ». Étendre le périmètre est un changement de cet ADR, pas une option d'écran.
- Le critère de sortie de la phase porte sur un conflit sur donnée sensible : une transition d'incident en conflit doit être arbitrée par une personne et ne jamais écraser l'état du serveur.
