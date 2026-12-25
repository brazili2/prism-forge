import { describe, expect, it } from 'vitest';
import { formatSseEvent } from '../src/utils/sse';
import { StorageService, buildAssetKey, validateAssetUpload } from '../src/services/storage.service';
import { parseDurationSeconds } from '../src/utils/auth';
import { loadEnv } from '../src/config/env';

describe('formatSseEvent', () => {
  it('sérialise un événement JSON sur une seule ligne data', () => {
    const frame = formatSseEvent({ type: 'start', generationId: 'g1', mode: '3d-scene', partial: true, timestamp: 1 });
    expect(frame.startsWith('event: start\ndata: ')).toBe(true);
    expect(frame.endsWith('\n\n')).toBe(true);
    const dataLine = frame.split('\n')[1]!.slice('data: '.length);
    expect(JSON.parse(dataLine)).toMatchObject({ type: 'start', generationId: 'g1' });
    expect(dataLine).not.toContain('\n');
  });

  it('préserve les sauts de ligne dans le delta via JSON (échappés)', () => {
    const frame = formatSseEvent({
      type: 'file_delta',
      generationId: 'g1',
      artifactId: 'a1',
      path: 'src/App.tsx',
      delta: 'ligne1\nligne2\n',
    });
    expect(frame.split('\n').filter((line) => line.startsWith('data:'))).toHaveLength(1);
    const parsed = JSON.parse(frame.split('\n')[1]!.slice(6)) as { delta: string };
    expect(parsed.delta).toBe('ligne1\nligne2\n');
  });
});

describe('validateAssetUpload', () => {
  it('accepte un GLB et assainit le nom', () => {
    const result = validateAssetUpload('Mon Modèle 3D.GLB', 'model/gltf-binary', 1024);
    expect(result.safeFilename).toBe('mon-modle-3d.glb');
    expect(result.contentType).toBe('model/gltf-binary');
  });

  it.each([
    ['model.exe', 'application/octet-stream', 100],
    ['script.svg', 'image/svg+xml', 100],
    ['page.html', 'text/html', 100],
    ['model.glb', 'image/png', 100],
    ['model.glb', 'model/gltf-binary', 0],
    ['model.glb', 'model/gltf-binary', 50 * 1024 * 1024],
    ['../secret.glb', 'model/gltf-binary', 100],
  ])('refuse upload invalide %s (%s, %i octets)', (filename, mime, size) => {
    expect(() => validateAssetUpload(filename, mime, size)).toThrow();
  });
});

describe('StorageService — URLs présignées navigateur', () => {
  const baseEnv = {
    NODE_ENV: 'test',
    S3_ENDPOINT: 'http://silo:9000',
    S3_BUCKET: 'prism-assets',
    S3_ACCESS_KEY_ID: 'minioadmin',
    S3_SECRET_ACCESS_KEY: 'minioadmin',
    S3_FORCE_PATH_STYLE: 'true',
    S3_PUBLIC_BASE_URL: 'http://localhost:9000/prism-assets',
  } as const;

  it("signe l'upload avec S3_PUBLIC_ENDPOINT (endpoint joignable par le navigateur)", async () => {
    const env = loadEnv({ ...baseEnv, S3_PUBLIC_ENDPOINT: 'http://localhost:9000' });
    const storage = new StorageService(env);
    const ticket = await storage.createUploadTicket('user-1', 'project-2', {
      filename: 'Mon Modèle 3D.GLB',
      contentType: 'model/gltf-binary',
      size: 2048,
    });
    // L'API appelle silo:9000 pour ses opérations serveur, mais l'URL signée
    // envoyée au navigateur doit pointer vers l'endpoint public.
    expect(ticket.uploadUrl.startsWith('http://localhost:9000/prism-assets/projects/user-1/project-2/')).toBe(true);
    expect(ticket.uploadUrl).not.toContain('silo:9000');
    expect(ticket.uploadUrl).toContain('X-Amz-Signature=');
    expect(ticket.publicUrl).toBe(`http://localhost:9000/prism-assets/${ticket.key}`);
    expect(ticket.key.endsWith('-mon-modle-3d.glb')).toBe(true);
  });

  it('retombe sur S3_ENDPOINT quand S3_PUBLIC_ENDPOINT est vide ou absent', async () => {
    for (const S3_PUBLIC_ENDPOINT of ['', undefined]) {
      const env = loadEnv({ ...baseEnv, ...(S3_PUBLIC_ENDPOINT === undefined ? {} : { S3_PUBLIC_ENDPOINT }) });
      const storage = new StorageService(env);
      const ticket = await storage.createUploadTicket('user-1', 'project-2', {
        filename: 'crystal.glb',
        contentType: 'model/gltf-binary',
        size: 1024,
      });
      expect(ticket.uploadUrl.startsWith('http://silo:9000/prism-assets/projects/user-1/project-2/')).toBe(true);
    }
  });
});

describe('buildAssetKey & parseDurationSeconds', () => {
  it('génère une clé non devinable scopée utilisateur/projet', () => {
    const key = buildAssetKey('user-1', 'project-2', 'crystal.glb');
    expect(key).toMatch(/^projects\/user-1\/project-2\/[0-9a-f-]{36}-crystal\.glb$/);
    expect(buildAssetKey('user-1', 'project-2', 'crystal.glb')).not.toBe(key);
    expect(key).not.toContain('..');
  });

  it('convertit les durées JWT', () => {
    expect(parseDurationSeconds('15m')).toBe(900);
    expect(parseDurationSeconds('1h')).toBe(3600);
    expect(parseDurationSeconds('7d')).toBe(604800);
    expect(parseDurationSeconds('invalide', 42)).toBe(42);
  });
});
