import { describe, expect, it } from 'vitest';
import type { ProjectDetail } from '@prism-forge/shared-types';
import { useBuilderStore } from './builder.store';

describe('builder.store — Agent Continue', () => {
  it('active Agent Continue par défaut et le resynchronise avec le projet', () => {
    const initial = useBuilderStore.getState();
    expect(initial.useAgentContinue).toBe(true);

    initial.setUseAgentContinue(false);
    expect(useBuilderStore.getState().useAgentContinue).toBe(false);

    useBuilderStore.getState().newProject('ui-2d');
    expect(useBuilderStore.getState().useAgentContinue).toBe(true);

    useBuilderStore.getState().setUseAgentContinue(false);
    const project: ProjectDetail = {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Projet test',
      mode: 'motion-landing',
      updatedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      fileCount: 1,
      files: { 'src/App.tsx': 'export default function App() { return null; }\n' },
    };
    useBuilderStore.getState().loadProject(project);
    expect(useBuilderStore.getState().useAgentContinue).toBe(true);
  });
});

describe('builder.store — applyAgentFiles', () => {
  it('rafraîchit les fichiers modifiés par Agent Continue et relance l’aperçu', () => {
    const before = useBuilderStore.getState();
    const nextFiles = {
      ...before.files,
      'src/App.tsx': 'export default function App() { return <main>Agent</main>; }\n',
      'src/agent-note.ts': 'export const fromAgent = true;\n',
    };

    before.applyAgentFiles(nextFiles, ['src/App.tsx', 'src/agent-note.ts', ' src/App.tsx ', '']);

    const after = useBuilderStore.getState();
    expect(after.files).toEqual(nextFiles);
    expect(after.selectedPath).toBe('src/App.tsx');
    expect(after.modifiedPaths).toEqual(['src/agent-note.ts', 'src/App.tsx']);
    expect(after.dirty).toBe(true);
    expect(after.previewNonce).toBe(before.previewNonce + 1);
    expect(after.statusMessage).toContain('Agent Continue');
    expect(after.logs.at(-1)?.text).toContain('src/agent-note.ts');
  });

  it('ignore un lot sans fichier modifié', () => {
    const before = useBuilderStore.getState();
    before.applyAgentFiles(before.files, []);
    expect(useBuilderStore.getState().previewNonce).toBe(before.previewNonce);
  });
});
