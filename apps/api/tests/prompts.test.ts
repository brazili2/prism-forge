import { describe, expect, it } from 'vitest';
import { createStarterFiles, GENERATION_MODES } from '@prism-forge/shared-types';
import {
  buildSystemPrompt,
  buildUserPrompt,
  serializeProjectContext,
} from '../src/prompts/system.prompt';

describe('buildSystemPrompt', () => {
  it.each(GENERATION_MODES)('inclut le contrat XML strict et les règles de sécurité pour %s', (mode) => {
    const prompt = buildSystemPrompt({ mode });
    expect(prompt).toContain(`MODE DEMANDÉ : ${mode}`);
    expect(prompt).toContain('<artifact type="code"');
    expect(prompt).toContain('AUCUN TEXTE AUTOUR');
    expect(prompt).toContain('Mise à jour partielle');
    expect(prompt).toContain('Aucun backend');
    expect(prompt).toContain('fetch()');
    expect(prompt).toContain('process.env');
    expect(prompt).toContain('dpr={[1, 2]}');
    expect(prompt).toContain('dispose()');
    expect(prompt).toContain('delta');
    expect(prompt).toContain('prefers-reduced-motion');
    expect(prompt).toContain('Aucune ressource externe');
  });

  it('adapte le guide au mode 3d-scene', () => {
    const prompt = buildSystemPrompt({ mode: '3d-scene' });
    expect(prompt).toContain('MODE SCÈNE 3D');
    expect(prompt).toContain('OrbitControls');
    expect(prompt).toContain('Géométries procédurales');
    expect(prompt).toContain('AUCUN asset externe');
    expect(prompt).not.toContain('MODE UI 2D —');
  });

  it('adapte le guide au mode ui-2d', () => {
    const prompt = buildSystemPrompt({ mode: 'ui-2d' });
    expect(prompt).toContain('MODE UI 2D');
    expect(prompt).toContain('Tailwind');
    expect(prompt).toContain('aria-pressed');
    expect(prompt).not.toContain('MODE SCÈNE 3D —');
  });

  it('adapte le guide au mode motion-landing', () => {
    const prompt = buildSystemPrompt({ mode: 'motion-landing' });
    expect(prompt).toContain('MODE LANDING ANIMÉE');
    expect(prompt).toContain('ScrollTrigger');
    expect(prompt).toContain('gsap.context');
    expect(prompt).toContain('reduced-motion');
    expect(prompt).not.toContain('MODE UI 2D —');
  });

  it('rejette un mode inconnu', () => {
    expect(() => buildSystemPrompt({ mode: 'backend' as never })).toThrow(/inconnu/);
  });
});

describe('serializeProjectContext & buildUserPrompt', () => {
  it('priorise les fichiers ouverts puis App.tsx et respecte le budget', () => {
    const files = createStarterFiles('3d-scene');
    const context = serializeProjectContext(files, ['src/scenes/HeroScene.tsx'], 2600);
    expect(context.included[0]).toBe('src/scenes/HeroScene.tsx');
    expect(context.omitted.length).toBeGreaterThan(0);
    expect(context.text.length).toBeLessThanOrEqual(3200);
    expect(context.text).toContain('<existing_file path="src/scenes/HeroScene.tsx">');
  });

  it('construit un prompt utilisateur de mise à jour partielle avec le contexte', () => {
    const files = createStarterFiles('ui-2d');
    const prompt = buildUserPrompt({
      prompt: 'Ajoute un mode sombre au tableau de bord.',
      mode: 'ui-2d',
      existingFiles: files,
    });
    expect(prompt).toContain('<user_request>\nAjoute un mode sombre au tableau de bord.\n</user_request>');
    expect(prompt).toContain('Mise à jour partielle');
    expect(prompt).toContain('<existing_file path="src/App.tsx">');
    expect(prompt).toContain('Renvoie uniquement les fichiers COMPLETS');
    expect(prompt).toContain('<artifact type="code" mode="ui-2d"');
    expect(prompt).toContain('Aucun texte avant');
  });

  it('demande une création initiale quand aucun fichier n’existe', () => {
    const prompt = buildUserPrompt({ prompt: 'Crée une landing de montre connectée.', mode: 'motion-landing' });
    expect(prompt).toContain("Création initiale");
    expect(prompt).not.toContain('<existing_file');
  });
});
