# Plateforme de formation eRiparto — SAIEG

Plateforme de formation en ligne à la borne **SAIEGADCE1** et à la plateforme **eRiparto**, conforme au programme présenté le 17/12/2026 : trois publics (agents d’agence, administrateurs DD, techniciens), séquences vidéo sous-titrées, exercices sur l’environnement de test, QCM final et suivi par le formateur.

## Démarrer en une commande

Prérequis : **Node.js 22.13 ou plus récent** (aucune autre installation, aucune dépendance npm).

```sh
npm start        # ou : node server.js
```

Les 23 vidéos et leurs sous-titres sont fournis dans `media/`, en MP4 et en WebM (environ 385 Mo en tout) : le navigateur choisit le format qu’il sait lire. Pour les remplacer par une nouvelle version : `./scripts/copier-videos.sh /chemin/vers/videos`, puis `./scripts/convertir-webm.sh`.

Ouvrez http://localhost:8080. Au premier lancement, un compte formateur est créé et ses identifiants sont affichés dans la console et écrits dans `data/compte-formateur.txt` (ou utilisez `ADMIN_EMAIL` et `ADMIN_PASSWORD`).

Avec Docker :

```sh
cp .env.exemple .env      # renseigner le compte formateur et l’adresse de l’environnement de test
docker compose up -d
```

## Utilisation

1. Le formateur se connecte, ouvre **Sessions et codes** et crée un code d’inscription par DD (agents, administrateurs) ou par région (techniciens).
2. Les participants s’inscrivent avec ce code : ils sont rattachés automatiquement au bon parcours et à leur DD.
3. L’apprenant suit son parcours : pré-test, séquences (vidéos, points clés, encadré « Évolutions prévues », exercice guidé, questions de contrôle), QCM final, avis, attestation imprimable.
4. Le formateur suit l’avancement par DD, répond aux questions, saisit l’évaluation pratique (administrateurs et techniciens), ouvre une tentative supplémentaire et exporte le suivi en CSV.

| Parcours | Modalité | Contenu | Évaluation |
|---|---|---|---|
| Agents d’agence | 7 h en ligne sur 2 semaines | 5 séquences | Pré-test, QCM final 30 min (20 questions, seuil 80 %) |
| Administrateurs DD | 3 jours à l’UFMEEG El Eulma | 3 journées | Pré-test, QCM final, mise en service d’une borne de test en binôme |
| Techniciens | 3 jours par région, habilitation obligatoire | 3 journées | Pré-test, QCM final, panne simulée (faute de sécurité éliminatoire) |

## Standards retenus

- **Suivi xAPI 1.0.3** (verbes ADL, structure compatible cmi5) : chaque action produit une trace, consultable sur `/xapi/statements` et transmise, si `LRS_ENDPOINT` est renseigné, à un LRS externe. Les traces identifient l’apprenant par un numéro de compte, jamais par son e-mail.
- **Accessibilité WCAG 2.2 AA** : sous-titres WebVTT sur toutes les vidéos, navigation au clavier, lien d’évitement, focus visible, contrastes vérifiés (audit axe-core sans anomalie), annonces pour lecteurs d’écran, mouvements réduits.
- **Sécurité** : mots de passe hachés (scrypt), cookie de session HttpOnly SameSite=Strict, en-tête anti-CSRF, politique CSP stricte, droits contrôlés côté serveur, bonnes réponses jamais envoyées au navigateur, blocage 5 minutes après 5 échecs de connexion.
- **Application web installable** (PWA) et mise en page adaptée au téléphone.

## Configuration (variables d’environnement)

| Variable | Rôle | Défaut |
|---|---|---|
| `PORT` | Port d’écoute | 8080 |
| `DATA_DIR` | Dossier de la base SQLite | `./data` |
| `MEDIA_DIR` | Dossier des vidéos et sous-titres | `./media` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Compte formateur initial | compte généré |
| `TEST_ENV_URL` | Adresse de l’environnement de test eRiparto affichée dans les exercices | vide |
| `COOKIE_SECURE` | `1` si la plateforme est servie en HTTPS | 0 |
| `XAPI_BASE` | Préfixe des identifiants d’activités xAPI | `https://formation.saieg.dz/xapi` |
| `LRS_ENDPOINT`, `LRS_KEY`, `LRS_SECRET` | LRS externe facultatif | — |

## Modifier les contenus

Tout le contenu pédagogique est dans `content/` : `parcours.json` (parcours, séquences, points clés, évolutions prévues, exercices, grilles pratiques) et `questions.json` (banque de 62 questions). Redémarrez le serveur après modification ; il vérifie que chaque question et chaque vidéo citées existent. Après la recette de la phase 1, il suffit de déplacer les éléments des encadrés « Évolutions prévues » vers les points clés.

## Hébergement sur Render

Service web Node : commande de démarrage `npm start`, vérification de santé `/api/sante`, variables `NODE_VERSION=22`, `COOKIE_SECURE=1`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. Sur l’offre gratuite, le disque est effacé à chaque redéploiement ou redémarrage : pour conserver les inscriptions et les résultats, passez à une offre payante avec un disque persistant monté sur `/var/data` et `DATA_DIR=/var/data`.

## Sauvegarde

Toutes les données sont dans `data/formation.db` : copiez ce fichier (serveur arrêté, ou avec `sqlite3 formation.db ".backup sauvegarde.db"`).

## Tests et démonstration

```sh
npm test                                  # parcours complet agent et technicien, vidéos, sécurité
DATA_DIR=./data-demo npm run demo         # 63 apprenants fictifs pour présenter le suivi formateur
DATA_DIR=./data-demo npm start
```

Les données de démonstration sont fictives ; ne lancez pas `npm run demo` sur la base de production.
