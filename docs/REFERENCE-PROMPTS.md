# Prism Forge — 3 prompts de référence

Ces trois prompts sont la **source de vérité QA** du produit. Ils sont embarqués dans l'application
(`apps/web/src/lib/templates.ts`) et pré-remplissent le Builder / le Dashboard. Chaque release doit les
exécuter avec le provider LLM réel (et en `mock` pour les tests de régression) et vérifier la checklist
correspondante.

| # | id | Mode | Libs attendues | Objectif QA |
| --- | --- | --- | --- | --- |
| 1 | `saas-3d-scroll` | `motion-landing` | three, @react-three/fiber, GSAP + ScrollTrigger, Tailwind | Landing narrative 3D, scroll scrub, cleanup GSAP, `prefers-reduced-motion` |
| 2 | `product-card-3d` | `3d-scene` | three, @react-three/fiber, @react-three/drei, framer-motion | Scène procédurale, OrbitControls, hotspots, panneau animé accessible |
| 3 | `particles-hud` | `ui-2d` | React, Canvas 2D, Tailwind, framer-motion (option) | Canvas 2D temps réel, delta borné, HUD accessible, cleanup |

Rappel des règles communes imposées par le prompt système (`apps/api/src/prompts/system.prompt.ts`) :
géométries **procédurales** uniquement (pas de `.glb` externe), DPR borné `[1, 2]`, éclairage équilibré,
`OrbitControls` bornés quand une scène est orbitable, `dispose` des ressources, animations basées sur
`delta`, accessibilité (contrastes, clavier, aria, `prefers-reduced-motion`), icônes SVG inline, **sortie
XML stricte** (`<artifact>` / `<file path="…">…</file>`), mise à jour partielle = uniquement les fichiers
complets modifiés, **aucun** backend / réseau / secret / asset externe.

---

## Prompt 1 — SaaS sombre 3D + GSAP scroll (`motion-landing`)

### Prompt (à envoyer tel quel dans le Builder, mode `motion-landing`)

```text
Crée une landing page SaaS sombre et premium pour « Nebula Analytics », un produit d'observabilité de données en temps réel.

Direction artistique : fond nuit #06060a, accents violet/indigo, typographie sans-serif géométrique, beaucoup d'espace, dégradés radiaux subtils, aucun emoji. La page doit être en français, responsive et accessible.

Structure (dans l'ordre) :
1. Barre de navigation translucide (logo texte « Nebula », liens Fonctionnalités / Tarifs / FAQ, bouton « Essayer gratuitement »).
2. Hero plein écran : titre « Vos données, enfin lisibles. », sous-titre, deux boutons. En arrière-plan, un canvas Three.js (@react-three/fiber) fixe (position: fixed, inset: 0, -z-10) qui affiche un cristal low-poly procédural (IcosahedronGeometry + MeshStandardMaterial physique) entouré d'un anneau de particules et de deux lumières (ambiante froide + directionnelle violette). Le canvas utilise dpr={[1, 2]}, un shader ou material simple, et un léger parallaxe à la souris. Aucun modèle GLB externe : tout est procédural.
3. Section « Fonctionnalités » : 3 cartes en verre dépoli (icônes SVG inline) révélées en stagger avec GSAP + ScrollTrigger.
4. Section « Pipeline » : un diagramme en 4 étapes (Ingestion → Traitement → Alertes → Rapports) dont la ligne de progression se dessine avec ScrollTrigger (scrub: true) piloté par une timeline GSAP.
5. Section « Tarifs » : 3 offres (Starter, Scale, Enterprise), l'offre Scale mise en avant.
6. Témoignages (2 citations) puis FAQ (details/summary stylés) et footer.

Animation : utilise gsap et ScrollTrigger (import { ScrollTrigger } from 'gsap/ScrollTrigger'), enregistrés dans un useEffect avec gsap.registerPlugin et impérativement nettoyés via gsap.context(() => { ... }, ref) puis ctx.revert() dans le cleanup. Respecte prefers-reduced-motion (via window.matchMedia) : si réduit, tout doit être visible sans animation. Le canvas 3D doit être dans un composant séparé src/scenes/BackgroundScene.tsx avec un fallback si WebGL est indisponible et un usage propre de useFrame((state, delta) => ...) basé sur delta.

Contraintes techniques : React 18 + TypeScript + Tailwind, fichiers src/App.tsx (assemble la page), src/scenes/BackgroundScene.tsx, src/components/ (Nav, Reveal, PricingCard, StepPipeline), src/animations/useScrollReveal.ts. Aucun appel réseau, aucun asset externe, aucun backend. Vérifie que tout compile en TypeScript strict.
```

### Fichiers attendus

| Fichier | Attendu |
| --- | --- |
| `src/App.tsx` | Assemble Nav, Hero + `BackgroundScene`, Fonctionnalités, Pipeline, Tarifs, Témoignages, FAQ, Footer ; point d'entrée `default export` |
| `src/scenes/BackgroundScene.tsx` | `<Canvas dpr={[1, 2]} …>` fixe (`fixed inset-0 -z-10`), `IcosahedronGeometry` low-poly + `MeshStandardMaterial` (physique), anneau de particules, 2 lumières, parallaxe souris via `useFrame` basé sur `delta`, fallback sans WebGL |
| `src/components/Nav.tsx` | Barre translucide, ancres vers `#fonctionnalites`, `#tarifs`, `#faq` |
| `src/components/Reveal.tsx` | Révélation au scroll (GSAP/ScrollTrigger ou IntersectionObserver), respecte `prefers-reduced-motion` |
| `src/components/PricingCard.tsx` | Carte d'offre, variante « mise en avant » pour Scale |
| `src/components/StepPipeline.tsx` | Étape du pipeline (Ingestion → Traitement → Alertes → Rapports) avec ligne de progression |
| `src/animations/useScrollReveal.ts` | Hook `useEffect` : `gsap.registerPlugin(ScrollTrigger)`, `gsap.context(...)` + `ctx.revert()` dans le cleanup, `ScrollTrigger.refresh()`, court-circuit si `matchMedia('(prefers-reduced-motion: reduce)')` |

Fichiers **interdits** : `.glb`, `.gltf`, `.hdr`, `fetch(`, `https://` dans une balise `src`/`href` d'asset,
import de librairie hors allowlist (`lenis`, `locomotive-scroll`…).

### Checklist d'acceptation

**Statique (serveur)**
- [ ] `validation.errors` vide ; aucun avertissement `MISSING_LOCAL_IMPORT` / `MISSING_PUBLIC_ASSET`.
- [ ] Aucun `fetch`, `WebSocket`, `EventSource`, `eval`, `require`, `import()` dynamique.
- [ ] `ScrollTrigger` importé distinctement de `gsap` (`import { ScrollTrigger } from 'gsap/ScrollTrigger'`),
      `gsap.registerPlugin(ScrollTrigger)` présent, `ctx.revert()` présent dans le cleanup, `gsap.context` présent.
- [ ] `prefers-reduced-motion` géré (`matchMedia` côté GSAP ou `useReducedMotion`).
- [ ] `dpr={[1, 2]}`, `useFrame((state, delta)` (ou `delta` utilisé), géométries créées sans fichier externe.
- [ ] `BackgroundScene` dans un composant séparé avec fallback WebGL.

**Runtime (sandbox)**
- [ ] `rendered` reçu, aucune erreur console autre qu'un éventuel avertissement React connu.
- [ ] Le canvas est visible en fond du hero et tourne (rotation/parallaxe), sans bloquer le scroll.
- [ ] Scroll : cartes en stagger, ligne du pipeline qui se dessine (scrub), sections Tarifs/Témoignages/FAQ
      visibles ; navigation par ancres fonctionnelle.
- [ ] FAQ : `details`/`summary` s'ouvrent au clavier.
- [ ] `prefers-reduced-motion: reduce` émulé : tout le contenu est visible sans animation, aucun `opacity: 0` résiduel.
- [ ] FPS ≥ 55 (poste de référence) pendant le scroll du hero.
- [ ] Contraste AA, hiérarchie de titres (`h1` unique puis `h2`), `lang="fr"` (dans `index.html`).

**Régression / mise à jour partielle**
- [ ] Prompt de suivi « remplace la couleur d'accent par du cyan et ajoute une section Mentions légales » :
      seuls `src/App.tsx` (et éventuellement un composant) sont renvoyés dans `modifiedPaths`, les fichiers
      inchangés restent identiques, la validation reste verte.

---

## Prompt 2 — Carte produit 3D interactive + Framer Motion (`3d-scene`)

### Prompt (mode `3d-scene`)

```text
Crée une fiche produit immersive pour un casque audio haut de gamme nommé « Aura One », en français, dans une interface sombre élégante (fond #08080d, accents ambre et violet).

Mise en page desktop : deux colonnes. À gauche (60 %), un canvas Three.js plein hauteur ; à droite (40 %), un panneau produit. Sur mobile, le canvas passe au-dessus et le panneau en dessous.

Scène 3D (@react-three/fiber + @react-three/drei) :
- Construis un casque audio stylisé entièrement en géométries procédurales : arceau (TorusGeometry partiel ou courbe TubeGeometry), deux coques (CylinderGeometry / SphereGeometry aplatie), coussinets (TorusGeometry), détails métalliques. Aucun fichier .glb externe.
- Groupe principal centré, rotation lente automatique uniquement quand l'utilisateur n'interagit pas, via useFrame((state, delta) => { ref.current.rotation.y += delta * 0.25; }).
- Éclairage équilibré : ambiente douce, directionnelle principale, deux points d'appoint colorés (violet et ambre), pas de surexposition. Sol réfléchissant discret (ContactShadows de drei). Environnement sans fichier HDR : utilise des lumières et éventuellement un Environment presets si disponible, sinon lumières seules.
- OrbitControls (drei) avec enablePan={false}, limites minDistance/maxDistance, minPolarAngle/maxPolarAngle, enableDamping et dampingFactor.
- dpr={[1, 2]}, Canvas avec fallback si WebGL absent et ErrorBoundary local.
- Dispose correctement les ressources (composants R3F standard) et évite de recréer les géométries à chaque frame (useMemo).

Coloris : trois variantes (Obsidienne, Brume, Ambre) qui modifient la couleur du matériau principal et de la lumière d'appoint, via un état React et des transitions douces.

Hotspots : 2 points interactifs ancrés dans la scène (Html de drei ou overlays positionnés) qui affichent une infobulle (« Réduction de bruit adaptative », « 40 h d'autonomie »). Au clic sur un hotspot, le panneau de droite met en avant la caractéristique correspondante.

Panneau produit avec framer-motion : titre, note 4,8/5, prix 349 €, description courte, sélecteur de coloris (boutons accessibles aria-pressed), sélecteur de taille de coussinet, liste des caractéristiques, bouton « Ajouter au panier » qui déclenche une animation de confirmation (AnimatePresence) et un compteur local. Utilise motion.div avec des transitions sobres et respecte prefers-reduced-motion (useReducedMotion de framer-motion).

Fichiers attendus : src/App.tsx, src/scenes/HeadphonesScene.tsx, src/scenes/HeadphonesModel.tsx, src/components/ProductPanel.tsx, src/components/Hotspot.tsx, src/components/ColorSwatches.tsx. Aucun appel réseau, aucun asset externe. TypeScript strict.
```

### Fichiers attendus

| Fichier | Attendu |
| --- | --- |
| `src/App.tsx` | Mise en page 2 colonnes responsive (canvas 60 % / panneau 40 %, empilé sur mobile), état partagé : coloris, hotspot actif, compteur panier |
| `src/scenes/HeadphonesScene.tsx` | `<Canvas dpr={[1, 2]}>`, lumières (ambiante, directionnelle, 2 points), `ContactShadows`, `OrbitControls` bornés (`enablePan={false}`, `minDistance`/`maxDistance`, `minPolarAngle`/`maxPolarAngle`, `enableDamping`, `dampingFactor`), fallback WebGL + ErrorBoundary, `Suspense` |
| `src/scenes/HeadphonesModel.tsx` | Casque 100 % procédural (arceau torique/tube, coques, coussinets, détails métalliques), `useMemo` pour géométries/matériaux, `useFrame` avec `delta` et pause de la rotation auto pendant l'interaction, `dispose` sur les ressources créées manuellement |
| `src/components/ProductPanel.tsx` | Panneau animé (framer-motion : `motion.div`, `AnimatePresence`, `useReducedMotion`), titre, note, prix, sélecteur de taille, caractéristiques, « Ajouter au panier » + confirmation + compteur |
| `src/components/Hotspot.tsx` | Point interactif ancré dans la scène (`Html` de drei ou overlay), infobulle accessible, clic → met en avant la caractéristique |
| `src/components/ColorSwatches.tsx` | 3 coloris (Obsidienne, Brume, Ambre), boutons `aria-pressed`, transition douce des couleurs |

### Checklist d'acceptation

**Statique (serveur)**
- [ ] `validation.errors` vide ; aucune erreur d'import local ou d'asset manquant.
- [ ] Dépendances limitées à l'allowlist (`three`, `@react-three/fiber`, `@react-three/drei`, `framer-motion`, `react`, `react-dom`, `clsx`, `tailwindcss`…).
- [ ] `OrbitControls` présent avec `enablePan={false}`, `minDistance`, `maxDistance`, `minPolarAngle`, `maxPolarAngle`, `enableDamping`, `dampingFactor`.
- [ ] `dpr={[1, 2]}`, `ContactShadows`, `Html` (ou overlay) pour les hotspots, `useReducedMotion` (ou `matchMedia`), `AnimatePresence`.
- [ ] `useFrame` utilise `delta` ; géométries en `useMemo` ; aucun `.glb`/`.hdr`/texture externe.
- [ ] `dispose` présent (ou composants R3F déclaratifs sans création impérative non libérée).

**Runtime (sandbox)**
- [ ] `rendered` reçu, zéro erreur console ; le casque est centré, éclairé sans surexposition, ombre de contact visible.
- [ ] Rotation automatique douce au repos ; elle s'arrête pendant l'orbite (glisser) et reprend après.
- [ ] Orbit borné : impossible de passer sous le sol, de dézoomer à l'infini ou de déplacer la scène.
- [ ] Les 3 coloris modifient le matériau principal et la lumière d'appoint avec transition douce ; `aria-pressed` reflète l'état.
- [ ] Clic sur chaque hotspot : infobulle lisible + mise en avant de la caractéristique correspondante dans le panneau.
- [ ] « Ajouter au panier » : animation de confirmation (AnimatePresence) + compteur incrémenté ; `prefers-reduced-motion` supprime les déplacements superflus.
- [ ] Mobile (≤ 768 px) : canvas au-dessus, panneau en dessous, pas de débordement horizontal ; contrôles tactiles OK.
- [ ] FPS ≥ 55 (poste de référence), DPR effectif ≤ 2, mémoire stable après 3 min ; démontage propre (reset de l'aperçu ×20 sans erreur ni fuite visible).
- [ ] Accessibilité : contraste AA, boutons focusables, libellés des hotspots, navigation clavier dans le panneau.

**Régression / mise à jour partielle**
- [ ] Prompt de suivi « ajoute un coloris Vert forêt et passe le prix à 329 € » : seuls les fichiers concernés
      (`ColorSwatches`, panneau, éventuellement modèle) sont renvoyés ; le reste est inchangé.

---

## Prompt 3 — Particules réactives au curseur + HUD Tailwind (`ui-2d`)

### Prompt (mode `ui-2d`)

```text
Crée une interface de contrôle futuriste nommée « Flux » : un champ de particules 2D réactif au curseur, surmonté d'un HUD en Tailwind. Interface en français, sombre (fond #05060a), accents cyan et violet.

Canvas de particules (src/components/ParticleField.tsx) :
- Canvas 2D plein écran (ou conteneur principal), redimensionné avec ResizeObserver et devicePixelRatio borné à 2.
- 140 à 260 particules (selon la densité choisie et la taille de l'écran) avec position, vélocité, rayon et teinte. Boucle requestAnimationFrame avec un delta borné (Math.min(delta, 0.05)) pour un mouvement indépendant du framerate.
- Au mouvement du pointeur : les particules proches sont repoussées doucement (force inversement proportionnelle à la distance) ; une traînée lumineuse suit le curseur ; au clic, une impulsion radiale projette les particules puis elles reviennent à leur dérive. Les couleurs vont du cyan (#22d3ee) au violet (#a78bfa) selon la vitesse.
- Relie les particules proches par des segments translucides (grille de constellation) sans être trop coûteux : limite les paires testées par partition spatiale simple ou échantillonnage.
- Supporte le tactile (pointer events) et se met en pause quand l'onglet est masqué (visibilitychange). Si prefers-reduced-motion est actif, réduis fortement les mouvements (dérive lente, pas de répulsion brutale) ou affiche un rendu statique.
- Nettoyage complet dans le cleanup de useEffect (cancelAnimationFrame, retrait des listeners, déconnexion du ResizeObserver).

HUD (Tailwind, verre dépoli) :
- Barre supérieure : logo « FLUX », indicateur « Système opérationnel » avec point pulsant, horloge locale mise à jour chaque seconde.
- Colonne gauche : trois cartes de métriques (Débit 2,4 Go/s, Latence 12 ms, Nœuds actifs 48) dont les valeurs varient doucement autour d'une base (données simulées localement, aucune requête réseau), avec de mini sparklines SVG inline.
- Colonne droite : panneau de réglages avec deux curseurs accessibles (input range) « Intensité du champ » et « Densité », un bouton « Impulsion » (déclenche une onde au centre), un bouton « Pause / Reprendre » (aria-pressed) et l'affichage du nombre de particules.
- Bas : barre de journal de 3 dernières actions utilisateur (horodatées, max 6 entrées).
- Tous les textes ont un contraste suffisant ; les contrôles sont utilisables au clavier ; les cartes ont des rôles/aria-label pertinents.

Fichiers attendus : src/App.tsx, src/components/ParticleField.tsx, src/components/Hud.tsx, src/components/MetricCard.tsx, src/components/Sparkline.tsx, src/hooks/useReducedMotion.ts. Aucun appel réseau, aucun asset externe, TypeScript strict.
```

### Fichiers attendus

| Fichier | Attendu |
| --- | --- |
| `src/App.tsx` | Assemble `ParticleField` (plein écran) + `Hud` ; état : intensité, densité, pause, journal des actions, compteur de particules |
| `src/components/ParticleField.tsx` | Canvas 2D, `ResizeObserver`, DPR `min(devicePixelRatio, 2)`, 140–260 particules selon densité/écran, boucle `requestAnimationFrame` avec `Math.min(delta, 0.05)`, répulsion pointeur, traînée, impulsion au clic, liens de constellation (partition spatiale/échantillonnage), `pointer` events (tactile), pause sur `visibilitychange`, `prefers-reduced-motion`, cleanup complet (`cancelAnimationFrame`, `removeEventListener`, `ResizeObserver.disconnect`) |
| `src/components/Hud.tsx` | Barre supérieure (logo, indicateur pulsant, horloge 1 s), colonnes gauche/droite, barre de journal (max 6 entrées), glassmorphism Tailwind, structure sémantique (`header`, `aside`, `section`, `aria-label`) |
| `src/components/MetricCard.tsx` | Carte de métrique (libellé, valeur formatée, variation douce, sparkline), `role`/`aria-label` |
| `src/components/Sparkline.tsx` | SVG inline (`polyline`/`path`) sans dépendance |
| `src/hooks/useReducedMotion.ts` | Hook `matchMedia('(prefers-reduced-motion: reduce)')` avec souscription + cleanup |

### Checklist d'acceptation

**Statique (serveur)**
- [ ] `validation.errors` vide ; aucune requête réseau, aucun `fetch`, aucune image externe.
- [ ] `requestAnimationFrame` + `cancelAnimationFrame` (cleanup) ; `Math.min(delta, 0.05)` (ou équivalent borné) ;
      `ResizeObserver` déconnecté au cleanup ; listeners `pointermove`/`pointerdown`/`pointerup`/`pointercancel` retirés ;
      `visibilitychange` géré ; `prefers-reduced-motion` géré.
- [ ] DPR borné à 2 (`Math.min(window.devicePixelRatio || 1, 2)`).
- [ ] `Sparkline` en SVG inline ; aucun fichier dans `public/` référencé.
- [ ] `aria-pressed` sur « Pause / Reprendre », inputs `range` avec `label`/`aria-label`.

**Runtime (sandbox)**
- [ ] `rendered` reçu, zéro erreur console ; canvas couvre l'écran, HUD lisible par-dessus (verre dépoli).
- [ ] Mouvement du pointeur : répulsion douce + traînée lumineuse + liens de constellation ; clic : impulsion radiale puis retour à la dérive.
- [ ] Tactile (émulation mobile) : le glissement repousse les particules, le tap déclenche une impulsion.
- [ ] Curseurs « Intensité du champ » / « Densité » : effet visible immédiat, valeur du nombre de particules mise à jour ; navigation clavier (flèches) fonctionnelle.
- [ ] « Impulsion » déclenche une onde au centre ; « Pause / Reprendre » fige/reprend l'animation et reflète l'état via `aria-pressed`.
- [ ] Journal : 3 dernières actions horodatées, plafonné à 6 entrées, pas de défilement infini.
- [ ] Horloge locale mise à jour chaque seconde ; métriques qui varient doucement sans jamais déclencher de requête réseau (vérifier l'onglet Réseau : seuls les modules de la sandbox).
- [ ] Onglet masqué puis réactivé : la boucle se met en pause et reprend sans saut (delta borné).
- [ ] `prefers-reduced-motion: reduce` : dérive lente ou rendu statique, pas de répulsion brutale.
- [ ] FPS ≥ 55 (poste de référence), DPR ≤ 2, mémoire stable après 3 min ; reset de l'aperçu ×20 sans erreur.
- [ ] Accessibilité : contraste AA, focus visible, HUD entièrement utilisable au clavier.

**Régression / mise à jour partielle**
- [ ] Prompt de suivi « change les accents pour du rose et de l'orange et ajoute un réglage “Taille des particules” » :
      `App.tsx`, `Hud.tsx`, `ParticleField.tsx` (et éventuellement `MetricCard`) sont renvoyés ; `Sparkline` et
      `useReducedMotion` restent inchangés.

---

## Matrice de vérification transversale

| Contrôle (tous les prompts) | Automatisé | Manuel (recette) |
| --- | --- | --- |
| Sortie XML strictement parsée (`codeParser`), fichiers complets uniquement | ✅ `orchestrator.test.ts`, `codeParser.test.ts` | — |
| Validation anti-backend / anti-secrets / anti-assets | ✅ `validator.test.ts` | — |
| Rendu sandbox sans erreur (`rendered`), zéro appel réseau (`connect-src 'none'`) | — | ✅ onglet Réseau + Console du Builder |
| FPS, DPR, stabilité mémoire, `dispose` | — | ✅ §5 de `QA-ACCEPTANCE.md` |
| `prefers-reduced-motion`, clavier, contrastes | — | ✅ checklist par prompt |
| Mise à jour partielle (`modifiedPaths` = fichiers modifiés uniquement) | ✅ `orchestrator.test.ts` | ✅ prompt de suivi par template |
| Export ZIP → projet autonome fonctionnel | — | ✅ §9 de `QA-ACCEPTANCE.md` |

> **Astuce recette** : lancer les prompts 1 à 3 en mode `mock` d'abord (déterminisme, rapidité), puis avec le
> provider réel de production. Consigner pour chacun : durée totale, TTFB, premier `file_delta`, nombre de
> fichiers, avertissements de validation éventuels, FPS observé et captures (desktop + mobile).
