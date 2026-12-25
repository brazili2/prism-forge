import type { GenerationMode } from '@prism-forge/shared-types';

/* ─────────────────────────────────────────────────────────────
 * templates.ts — 3 prompts de référence Prism Forge.
 * Utilisés dans le Builder (prompts pré-remplis), le Dashboard
 * (création depuis un modèle) et la documentation QA.
 * ───────────────────────────────────────────────────────────── */

export interface PromptTemplate {
  id: string;
  mode: GenerationMode;
  title: string;
  tagline: string;
  description: string;
  /** Points clés affichés dans l'UI (pas envoyés au modèle). */
  highlights: string[];
  prompt: string;
}

export const PROMPT_TEMPLATES: readonly PromptTemplate[] = [
  {
    id: 'saas-3d-scroll',
    mode: 'motion-landing',
    title: 'SaaS sombre 3D + GSAP scroll',
    tagline: 'Landing narrative, canvas WebGL fixe, ScrollTrigger scrub',
    description:
      'Landing page de produit SaaS analytique : un cristal de données low-poly tourne en fond, la caméra évolue au scroll et les sections se révèlent au fil de la lecture.',
    highlights: ['Canvas R3F fixe en arrière-plan', 'ScrollTrigger + scrub', 'Sections features, pricing, CTA'],
    prompt: `Crée une landing page SaaS sombre et premium pour « Nebula Analytics », un produit d'observabilité de données en temps réel.

Direction artistique : fond nuit #06060a, accents violet/indigo, typographie sans-serif géométrique, beaucoup d'espace, dégradés radiaux subtils, aucun emoji. La page doit être en français, responsive et accessible.

Structure (dans l'ordre) :
1. Barre de navigation translucide (logo texte « Nebula », liens Fonctionnalités / Tarifs / FAQ, bouton « Essayer gratuitement »).
2. Hero plein écran : titre « Vos données, enfin lisibles. », sous-titre, deux boutons. En arrière-plan, un canvas Three.js (@react-three/fiber) fixe (position: fixed, inset: 0, -z-10) qui affiche un cristal low-poly procédural (IcosahedronGeometry + MeshStandardMaterial physique) entouré d'un anneau de particules et de deux lumières (ambiante froide + directionnelle violette). Le canvas utilise dpr={[1, 2]}, un shader ou material simple, et un léger parallaxe à la souris. Aucun modèle GLB externe : tout est procédural.
3. Section « Fonctionnalités » : 3 cartes en verre dépoli (icônes SVG inline) révélées en stagger avec GSAP + ScrollTrigger.
4. Section « Pipeline » : un diagramme en 4 étapes (Ingestion → Traitement → Alertes → Rapports) dont la ligne de progression se dessine avec ScrollTrigger (scrub: true) piloté par une timeline GSAP.
5. Section « Tarifs » : 3 offres (Starter, Scale, Enterprise), l'offre Scale mise en avant.
6. Témoignages (2 citations) puis FAQ (details/summary stylés) et footer.

Animation : utilise gsap et ScrollTrigger (import { ScrollTrigger } from 'gsap/ScrollTrigger'), enregistrés dans un useEffect avec gsap.registerPlugin et impérativement nettoyés via gsap.context(() => { ... }, ref) puis ctx.revert() dans le cleanup. Respecte prefers-reduced-motion (via window.matchMedia) : si réduit, tout doit être visible sans animation. Le canvas 3D doit être dans un composant séparé src/scenes/BackgroundScene.tsx avec un fallback si WebGL est indisponible et un usage propre de useFrame((state, delta) => ...) basé sur delta.

Contraintes techniques : React 18 + TypeScript + Tailwind, fichiers src/App.tsx (assemble la page), src/scenes/BackgroundScene.tsx, src/components/ (Nav, Reveal, PricingCard, StepPipeline), src/animations/useScrollReveal.ts. Aucun appel réseau, aucun asset externe, aucun backend. Vérifie que tout compile en TypeScript strict.`,
  },
  {
    id: 'product-card-3d',
    mode: '3d-scene',
    title: 'Carte produit 3D interactive + Framer Motion',
    tagline: 'Configurateur produit procédural, hotspots, panneau animé',
    description:
      'Fiche produit immersive : un objet 3D procédural (casque audio) que l’on orbite, avec choix de coloris, hotspots techniques et panneau d’achat animé avec Framer Motion.',
    highlights: ['Géométries 100 % procédurales', 'OrbitControls bornés + hotspots', 'Framer Motion pour le panneau'],
    prompt: `Crée une fiche produit immersive pour un casque audio haut de gamme nommé « Aura One », en français, dans une interface sombre élégante (fond #08080d, accents ambre et violet).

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

Fichiers attendus : src/App.tsx, src/scenes/HeadphonesScene.tsx, src/scenes/HeadphonesModel.tsx, src/components/ProductPanel.tsx, src/components/Hotspot.tsx, src/components/ColorSwatches.tsx. Aucun appel réseau, aucun asset externe. TypeScript strict.`,
  },
  {
    id: 'particles-hud',
    mode: 'ui-2d',
    title: 'Particules réactives au curseur + HUD Tailwind',
    tagline: 'Canvas 2D temps réel, champ de particules, tableau de bord live',
    description:
      'Écran de contrôle futuriste : un champ de particules 2D réagit au curseur (répulsion, traînée, clic = impulsion) sous un HUD Tailwind affichant des métriques simulées en temps réel.',
    highlights: ['Canvas 2D + requestAnimationFrame delta', 'HUD verre dépoli accessible', 'Contrôles intensité / densité'],
    prompt: `Crée une interface de contrôle futuriste nommée « Flux » : un champ de particules 2D réactif au curseur, surmonté d'un HUD en Tailwind. Interface en français, sombre (fond #05060a), accents cyan et violet.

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

Fichiers attendus : src/App.tsx, src/components/ParticleField.tsx, src/components/Hud.tsx, src/components/MetricCard.tsx, src/components/Sparkline.tsx, src/hooks/useReducedMotion.ts. Aucun appel réseau, aucun asset externe, TypeScript strict.`,
  },
];

export function getTemplateById(id: string | null | undefined): PromptTemplate | null {
  if (!id) return null;
  return PROMPT_TEMPLATES.find((template) => template.id === id) ?? null;
}

export function templatesForMode(mode: GenerationMode): PromptTemplate[] {
  return PROMPT_TEMPLATES.filter((template) => template.mode === mode);
}
