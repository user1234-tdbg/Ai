# Déploiement de TDBG AI sur Vercel

## Configuration du projet Vercel

- Dépôt : `user1234-tdbg/Ai`
- Branche à déployer : `vercel-deploy`
- Framework : Vite
- Répertoire racine : `./`
- Commande d'installation : laisser la détection automatique (le dépôt contient `bun.lock`)
- Commande de build : `npm run build`
- Répertoire de sortie : `dist`
- Version Node.js : 22.x

Le fichier `vercel.json` configure la compilation Vite, le routage SPA et la durée maximale de la fonction serveur.

## Variables d'environnement

Dans Vercel > Project Settings > Environment Variables, ajouter les clés nécessaires côté serveur :

- `GEMINI_API_KEY` (nécessaire pour les fonctions IA Gemini)
- `OPENAI_API_KEY` (facultatif)
- `ANTHROPIC_API_KEY` (facultatif)

Ne jamais placer ces clés dans le code frontend ni les publier dans GitHub. Après leur ajout, redéployer le projet.

## Authentification Google / Firebase

Après avoir choisi le domaine Vercel (par exemple `tdbgia.vercel.app`), l'ajouter dans Firebase Console > Authentication > Settings > Authorized domains. Vérifier également que le fournisseur Google est activé dans Firebase Authentication.

## Fonctionnalités serveur

La fonction `api/[...path].ts` réutilise le serveur HTTP existant : routes Express `/api/*` et WebSocket vocal `/api/live`. Le serveur local conserve son démarrage habituel ; sur Vercel, il est exporté comme fonction et ne lance pas de port local.

## Limite des fichiers

Vercel limite par défaut le corps des requêtes de fonction à 4,5 MB. Les fichiers plus volumineux peuvent nécessiter un téléversement direct vers un stockage objet (par exemple Vercel Blob) ou une configuration de stockage adaptée. Ne pas considérer le déploiement comme validé tant que les tests d'envoi de fichiers n'ont pas été effectués.
