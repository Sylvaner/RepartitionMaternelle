[[http://sylvaner.github.io/RepartitionMaternelle]]

# Répartition des élèves de maternelle

Cette page aide une équipe d'école à préparer une répartition d'élèves de maternelle entre plusieurs classes.

Elle permet de tester rapidement des organisations possibles à partir des contraintes choisies : effectifs, niveaux acceptés par classe, capacité maximale, minimums souhaités, doubles niveaux autorisés ou non.

L'outil ne décide pas à la place de l'équipe. Il sert à gagner du temps dans la réflexion et à vérifier si une organisation est possible numériquement.

## Pour quoi faire ?

L'outil peut être utile pour :

- tester plusieurs organisations avant un conseil des maîtres ;
- vérifier si une répartition respecte les capacités de chaque classe ;
- comparer des choix de niveaux simples ou doubles ;
- repérer rapidement les contraintes qui rendent une organisation impossible.

## Utiliser l'outil

Ouvrir le fichier `index.html` dans un navigateur.

L'outil fonctionne directement sur l'ordinateur. Il n'y a rien à installer et les données ne sont pas envoyées sur internet.

## Préparer les données

Dans la partie `Classes`, indiquer pour chaque classe :

- son nom ;
- le nombre maximum d'élèves ;
- si elle accepte un niveau unique ;
- si elle accepte un multi-niveau ;
- les niveaux ou combinaisons autorisés.

Dans la partie `Effectifs prévus`, indiquer le nombre d'élèves attendus en :

- PS ;
- MS ;
- GS.

Il est aussi possible de demander un minimum par niveau quand une classe est en multi-niveau. Par exemple : au moins 6 PS si une classe contient des PS avec un autre niveau.

Le critère `Équilibre des classes` est activé par défaut. Il permet de limiter l'écart entre la classe la moins chargée et la plus chargée. La jauge va de 0 à 6 élèves d'écart.

## Ajouter des contraintes

Les contraintes permettent d'exprimer des règles plus précises.

Exemple :

Si la classe `Blandine` est en `PS / MS`, alors elle doit avoir au minimum `6 MS` et au maximum `12 MS`.

Ce type de contrainte ne s'applique que dans le cas choisi. Elle ne bloque donc pas une autre configuration de la même classe.

## Lire les résultats

Le bouton `Calculer` lance la recherche et affiche les répartitions compatibles. La recherche ne démarre pas toute seule à l'ouverture de la page.

Pendant le calcul, un message `Recherche en cours...` apparaît avec un pourcentage d'avancement. La recherche se fait en arrière-plan dans le navigateur, ce qui permet à la page de rester plus réactive.

Le pourcentage indique l'avancement par rapport à la limite de sécurité de recherche. Si une solution est trouvée rapidement, l'affichage peut donc passer directement à 100%.

Les résultats sont regroupés par organisation de niveaux. On voit d'abord, par exemple, quelles classes sont en PS, MS, GS ou double niveau. En ouvrant un groupe, on voit les variantes chiffrées possibles.

On peut aussi cocher plusieurs résultats pour les comparer.

Si aucune répartition n'est possible, l'outil affiche des pistes à vérifier. Par exemple : équilibre trop strict, capacités insuffisantes, contraintes contradictoires, minimums trop élevés ou choix de niveaux trop limités.

Il propose aussi deux structures de classes à essayer : une qui favorise les classes à niveau unique, et une autre qui favorise les doubles niveaux.

## Retrouver son travail

Les changements sont sauvegardés automatiquement dans le navigateur utilisé. On peut fermer puis rouvrir la page : les données restent en place.

Si l'outil est ouvert sur un autre ordinateur ou dans un autre navigateur, il repartira avec les valeurs par défaut.

## À garder en tête

L'outil ne connaît pas les situations individuelles des élèves : besoins particuliers, équilibres de groupes, fratries, affinités ou contraintes humaines.

Il sert surtout à explorer les possibilités numériques. La décision finale reste évidemment celle de l'équipe pédagogique.
