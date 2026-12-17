# Zak — Icônes Signature

Version du 1er décembre 2026. Cinq icônes de la piste « Signature Zak », redessinées en vrais tracés vectoriels à partir de la planche approuvée. L’objectif de Capture est un disque violet uni, sans aile à l’intérieur.

## Les fichiers à utiliser

- `svg/` : les **5 SVG adaptables au thème**, à insérer directement dans le DOM de l’application.
- `integration/zak-icons.css` : variables et exemples de palettes sombre, claire et océan.
- `integration/zak-icons-sprite.svg` : les mêmes cinq icônes sous forme de symboles, à insérer une seule fois dans le document.
- `svg-themes/clair/` et `svg-themes/sombre/` : versions SVG aux couleurs fixes, pour un usage en fichier externe.
- `png/clair/` et `png/sombre/` : PNG transparents en **16, 20, 24, 32, 48, 64, 128, 256 et 512 px**, rendus à partir de ces SVG.
- `apercu.html` : démonstration autonome et hors ligne ; ouvre-la dans ton navigateur pour changer de thème ou modifier les couleurs.
- `apercu.png` : planche des exports clair/sombre et des petits formats.
- `references/planche-approuvee.png` : référence visuelle d’origine.
- `INTEGRATION-CLAUDE-CODE.md` : consignes d’intégration dans le navigateur.

| Outil | Fichier SVG | Identifiant du symbole |
|---|---|---|
| Capture d’écran | `svg/zak-capture.svg` | `zak-icon-capture` |
| Enregistrement de l’écran | `svg/zak-video.svg` | `zak-icon-video` |
| Traduction | `svg/zak-traduction.svg` | `zak-icon-traduction` |
| Couleurs | `svg/zak-couleurs.svg` | `zak-icon-couleurs` |
| Cookies | `svg/zak-cookies.svg` | `zak-icon-cookies` |
| Assistant IA (robot, 17 décembre 2026) | `svg/zak-ia.svg` | aucun (SVG seul) |

## Couleurs pilotées par le thème

| Variable CSS | Fonction | Valeur par défaut |
|---|---|---|
| `--zak-icon-primary` | Silhouette et surface principales | `#F3EDEA` |
| `--zak-icon-accent` | Violet clair | `#C67AFB` |
| `--zak-icon-secondary` | Violet iris, objectif et seconde bulle | `#9D7BE6` |
| `--zak-icon-signal` | Petits accents roses | `#FF0082` |
| `--zak-icon-contrast` | Détails opposés à la surface principale | `#2E1F2D` |
| `--zak-icon-ink` | Caractère placé sur le fond violet | `#2E1F2D` |

Les variables peuvent être définies sur `:root`, le conteneur de la barre d’outils ou une icône individuelle. Le navigateur choisit les valeurs depuis son thème ; le fichier SVG ne détecte pas lui-même le thème de Zak.

```css
.toolbar {
  --zak-icon-primary: var(--color-text-primary, #F3EDEA);
  --zak-icon-accent: var(--color-accent, #C67AFB);
  --zak-icon-secondary: var(--color-accent-secondary, #9D7BE6);
  --zak-icon-signal: var(--color-highlight, #FF0082);
  --zak-icon-contrast: var(--color-toolbar-background, #2E1F2D);
  --zak-icon-ink: var(--color-on-accent, #2E1F2D);
}
```

Ces noms de variables applicatives sont des exemples : relie-les aux vrais tokens de Zak. Vérifie le contraste de `contrast` sur `primary`, et de `ink` sur `secondary`, lorsque tu crées un thème.

## SVG inline ou sprite inline

**Les variables CSS du document ne traversent pas un `<img src="…svg">`.** Pour adapter les couleurs en direct, insère le contenu du SVG dans le DOM, ou insère le contenu complet du sprite dans le document puis utilise :

```html
<button type="button" aria-label="Capture d’écran">
  <svg class="zak-icon" width="24" height="24" viewBox="0 0 256 256"
       aria-hidden="true" focusable="false">
    <use href="#zak-icon-capture"></use>
  </svg>
</button>
```

La démonstration `apercu.html` contient un exemple complet, sans serveur ni dépendance.

Pour un usage externe par `<img>`, sélectionne la variante correspondante dans `svg-themes/clair/` ou `svg-themes/sombre/`. Pour une API qui attend un bitmap, utilise les PNG de la bonne taille et du bon thème.

## Propriétés techniques

- `viewBox="0 0 256 256"` commun ; marge interne homogène et silhouette ajustée optiquement.
- Fond transparent ; formes pleines ; absence de filtre ou d’ombre.
- Tracés et cercles SVG uniquement, même pour les caractères A et 文.
- Aucune image raster incorporée, aucun JavaScript dans les SVG, aucune police ou ressource externe.
- Taille conseillée dans la barre : 24 px ; contrôle visuel des exports 16, 24 et 32 px fourni dans la planche.
- Les petites plumes et les lettres perdent naturellement du détail à 16 px : leur silhouette reste le repère principal.

Les SVG constituent les sources de référence. Si tu modifies une forme, régénère les PNG correspondants pour éviter les divergences.
