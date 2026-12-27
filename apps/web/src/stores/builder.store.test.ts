import { describe, expect, it } from 'vitest';
import { useBuilderStore } from './builder.store';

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
