import { REQUIRED_DIRS } from '@prism-forge/shared-types';

/* ─────────────────────────────────────────────────────────────
 * Export ZIP 100 % client (JSZip chargé à la demande).
 * Ajoute des .gitkeep dans les dossiers requis restés vides pour que
 * l'arborescence src/scenes, src/components, src/animations et
 * public/models survive au zip et à git.
 * ───────────────────────────────────────────────────────────── */

function safeRelativePath(path: string): string | null {
  const clean = path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!clean || clean.length > 240) return null;
  const parts = clean.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null;
  if (/^[A-Za-z]:/.test(clean) || clean.includes('\0')) return null;
  return clean;
}

export function slugifyFilename(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'prism-forge-project';
}

export async function buildProjectZip(files: Record<string, string>): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const date = new Date();
  const paths: string[] = [];

  for (const [rawPath, content] of Object.entries(files)) {
    const path = safeRelativePath(rawPath);
    if (!path) continue;
    paths.push(path);
    zip.file(path, content, { date, unixPermissions: '644' });
  }

  // Dossiers requis toujours présents, même vides.
  for (const dir of REQUIRED_DIRS) {
    const prefix = dir.endsWith('/') ? dir : `${dir}/`;
    if (!paths.some((path) => path.startsWith(prefix))) {
      zip.file(`${prefix}.gitkeep`, '', { date, unixPermissions: '644' });
    }
  }

  // Un zip sans aucun fichier reste valide ; on garantit au minimum le README.
  if (paths.length === 0) {
    zip.file('README.md', '# Projet Prism Forge\n\nProjet vide.\n', { date });
  }

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    mimeType: 'application/zip',
  });
}

export async function downloadProjectZip(files: Record<string, string>, title: string): Promise<void> {
  const blob = await buildProjectZip(files);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${slugifyFilename(title)}.zip`;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Laisse au navigateur le temps de démarrer le téléchargement avant révocation.
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}
