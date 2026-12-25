import { describe, expect, it } from 'vitest';
import {
  ArtifactStreamParser,
  CodeParserError,
  decodeXmlEntities,
  decodeXmlEntitiesIncremental,
  parseArtifactsFromText,
  sanitizeVirtualPath,
  type ParserLimits,
} from '../src/services/codeParser.service';

function streamInChunks(xml: string, size: number): { parser: ArtifactStreamParser; content: string } {
  const parser = new ArtifactStreamParser();
  let streamed = '';
  for (let i = 0; i < xml.length; i += size) {
    for (const event of parser.push(xml.slice(i, i + size))) {
      if (event.type === 'file_delta' && event.path === 'src/App.tsx') streamed += event.delta;
    }
  }
  for (const event of parser.finish()) {
    if (event.type === 'file_delta' && event.path === 'src/App.tsx') streamed += event.delta;
  }
  return { parser, content: streamed };
}

describe('decodeXmlEntities', () => {
  it('décode les entités nommées, décimales et hexadécimales en une passe', () => {
    expect(decodeXmlEntities('&lt;div&gt; &amp; &quot;x&quot; &#39;y&#x27;')).toBe('<div> & "x" \'y\'');
    // Pas de double décodage : &amp;lt; devient &lt; et non <
    expect(decodeXmlEntities('&amp;lt;')).toBe('&lt;');
  });

  it('laisse intacts les & bruts du TSX et les entités inconnues', () => {
    expect(decodeXmlEntities('a && b ? <div> : &unknown; &#xZZ;')).toBe('a && b ? <div> : &unknown; &#xZZ;');
  });

  it('retient une entité coupée puis la décode au chunk suivant', () => {
    const first = decodeXmlEntitiesIncremental('hello &am', false);
    expect(first).toEqual({ decoded: 'hello ', carry: '&am' });
    const second = decodeXmlEntitiesIncremental('p; world &', false);
    expect(second).toEqual({ decoded: 'p; world ', carry: '&' });
    const third = decodeXmlEntitiesIncremental('& fin', false);
    expect(third).toEqual({ decoded: '& fin', carry: '' });
    expect(decodeXmlEntitiesIncremental('&am', true)).toEqual({ decoded: '&am', carry: '' });
  });
});

describe('sanitizeVirtualPath', () => {
  it('normalise les chemins relatifs autorisés', () => {
    expect(sanitizeVirtualPath('./src\\\\components\\\\Hero.tsx')).toBe('src/components/Hero.tsx');
    expect(sanitizeVirtualPath('src//scenes/Scene.tsx')).toBe('src/scenes/Scene.tsx');
    expect(sanitizeVirtualPath('package.json')).toBe('package.json');
    expect(sanitizeVirtualPath('public/models/README.md')).toBe('public/models/README.md');
  });

  it.each([
    '../etc/passwd.ts',
    'src/../../secret.ts',
    '/src/App.tsx',
    'src/.env.ts',
    'node_modules/react/index.js',
    'public/models/model.glb',
    'server/index.ts',
    'src/payload.exe',
    'src/App.tsx\u0000.ts',
    'C:/Windows/system32.ts',
    'src/fichier avec espace.ts',
  ])('refuse le chemin dangereux %s', (path) => {
    expect(() => sanitizeVirtualPath(path)).toThrow(CodeParserError);
  });
});

describe('ArtifactStreamParser — extraction', () => {
  const xml = `<artifact type="code" mode="3d-scene" title="Cristal &amp; lumière">
<file path="src/App.tsx">
import { Canvas } from '@react-three/fiber';

export default function App() {
  return (
    <main aria-label="Scène">
      <Canvas dpr={[1, 2]}>{/* a && b */}</Canvas>
    </main>
  );
}
</file>
<file path="src/components/Hud.tsx">
export function Hud() {
  return <p>HUD &lt;3 &amp; &quot;ok&quot;</p>;
}
</file>
</artifact>`;

  it('extrait artefact, titre décodé, chemins, langages et contenus bruts', () => {
    const { artifacts, events } = parseArtifactsFromText(xml);
    expect(artifacts).toHaveLength(1);
    const artifact = artifacts[0]!;
    expect(artifact.title).toBe('Cristal & lumière');
    expect(artifact.mode).toBe('3d-scene');
    expect(artifact.files.map((file) => file.path)).toEqual(['src/App.tsx', 'src/components/Hud.tsx']);
    expect(artifact.files[0]?.language).toBe('tsx');
    const app = artifact.files[0]!.content;
    expect(app).toContain('<main aria-label="Scène">');
    expect(app).toContain('{/* a && b */}');
    expect(app).not.toContain('</file>');
    const hud = artifact.files[1]!.content;
    expect(hud).toContain('<p>HUD <3 & "ok"</p>;');
    expect(events.map((event) => event.type)).toEqual([
      'artifact_start',
      'file_start',
      'file_delta',
      'file_end',
      'file_start',
      'file_delta',
      'file_end',
      'artifact_end',
    ]);
    const end = events.at(-1);
    expect(end?.type === 'artifact_end' && end.files).toHaveLength(2);
  });

  it('produit le même contenu quel que soit le découpage en chunks (1, 2, 3, 7, 64 octets)', () => {
    const whole = parseArtifactsFromText(xml).artifacts[0]!;
    for (const size of [1, 2, 3, 7, 64]) {
      const { parser, content } = streamInChunks(xml, size);
      const artifact = parser.getArtifacts()[0]!;
      expect(content).toBe(artifact.files[0]!.content);
      expect(artifact.files).toEqual(whole.files);
    }
  });

  it('gère les entités coupées entre chunks sans perte ni double décodage', () => {
    const source = `<artifact type="code"><file path="src/App.tsx">const x = "&lt;a&gt; &amp;amp; &#39;ok&#x27;";\nexport default function App(){ return <div>{x} &amp;&amp; x</div>; }</file></artifact>`;
    const whole = parseArtifactsFromText(source).artifacts[0]!.files[0]!.content;
    expect(whole).toContain(`"<a> &amp; 'ok'"`);
    for (const size of [1, 2, 3, 5]) {
      const { parser, content } = streamInChunks(source, size);
      expect(content).toBe(whole);
      expect(parser.getArtifacts()[0]!.files[0]!.content).toBe(whole);
    }
  });

  it('ignore le texte hors balises, les fences Markdown et les artefacts non-code', () => {
    const noisy = `Voici le résultat :\n\`\`\`xml\n<artifact type="html"><div>ignore</div></artifact>\n<artifact type="code" title="OK">\n<file path="src/App.tsx">\nexport default function App(){ return <div>ok</div>; }\n</file>\n</artifact>\nMerci !`;
    const { artifacts } = parseArtifactsFromText(noisy);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.title).toBe('OK');
    expect(artifacts[0]?.files[0]?.content).toContain('<div>ok</div>');
  });

  it('supporte plusieurs artefacts successifs', () => {
    const multi = [
      '<artifact type="code" title="A"><file path="src/App.tsx">\nconst a = 1;\n</file></artifact>',
      '<artifact type="code" title="B"><file path="src/components/B.tsx">\nconst b = 2;\n</file></artifact>',
    ].join('\n');
    const { artifacts } = parseArtifactsFromText(multi);
    expect(artifacts.map((artifact) => artifact.title)).toEqual(['A', 'B']);
    expect(artifacts[1]?.files[0]?.path).toBe('src/components/B.tsx');
  });

  it('supprime un unique saut de ligne initial sans toucher au reste', () => {
    const source = '<artifact type="code"><file path="src/App.tsx">\r\nligne1\r\nligne2\r\n</file></artifact>';
    const content = parseArtifactsFromText(source).artifacts[0]!.files[0]!.content;
    expect(content).toBe('ligne1\r\nligne2\r\n');
  });

  it('accepte un fichier vide sans delta', () => {
    const source = '<artifact type="code"><file path="src/empty.ts">\n</file></artifact>';
    const { artifacts } = parseArtifactsFromText(source);
    expect(artifacts[0]?.files[0]?.content).toBe('');
  });
});

describe('ArtifactStreamParser — garde-fous', () => {
  it('refuse un chemin hors allowlist', () => {
    const bad = '<artifact type="code"><file path="../evil.ts">x</file></artifact>';
    expect(() => parseArtifactsFromText(bad)).toThrowError(/Chemin|Traversée|refusé/i);
  });

  it('refuse un fichier dupliqué dans le même artefact', () => {
    const dup =
      '<artifact type="code"><file path="src/App.tsx">a</file><file path="src/App.tsx">b</file></artifact>';
    try {
      parseArtifactsFromText(dup);
      expect.unreachable('aurait dû lever');
    } catch (error) {
      expect(error).toBeInstanceOf(CodeParserError);
      expect((error as CodeParserError).code).toBe('DUPLICATE_FILE');
    }
  });

  it('refuse une balise <file> sans path', () => {
    const bad = '<artifact type="code"><file>contenu</file></artifact>';
    expect(() => parseArtifactsFromText(bad)).toThrowError(/sans attribut path/);
  });

  it('lève UNCLOSED_FILE si la réponse est tronquée avant </file>', () => {
    const truncated = '<artifact type="code"><file path="src/App.tsx">\nexport default function App() {';
    const parser = new ArtifactStreamParser();
    parser.push(truncated);
    try {
      parser.finish();
      expect.unreachable('aurait dû lever');
    } catch (error) {
      expect(error).toBeInstanceOf(CodeParserError);
      expect((error as CodeParserError).code).toBe('UNCLOSED_FILE');
    }
  });

  it('lève UNCLOSED_ARTIFACT si </artifact> manque après un fichier fermé', () => {
    const parser = new ArtifactStreamParser();
    parser.push('<artifact type="code"><file path="src/App.tsx">ok</file>');
    try {
      parser.finish();
      expect.unreachable('aurait dû lever');
    } catch (error) {
      expect((error as CodeParserError).code).toBe('UNCLOSED_ARTIFACT');
    }
  });

  it('applique les limites de nombre de fichiers, de taille fichier et de taille totale', () => {
    const limits: Partial<ParserLimits> = { maxFiles: 1, maxFileBytes: 10, maxTotalBytes: 15 };
    expect(() =>
      parseArtifactsFromText(
        '<artifact type="code"><file path="src/a.ts">1</file><file path="src/b.ts">2</file></artifact>',
        limits,
      ),
    ).toThrowError(/Limite de 1 fichiers/);
    expect(() =>
      parseArtifactsFromText('<artifact type="code"><file path="src/a.ts">0123456789AB</file></artifact>', limits),
    ).toThrowError(/dépasse 10 octets/);
    expect(() =>
      parseArtifactsFromText(
        '<artifact type="code"><file path="src/a.ts">123456789</file><file path="src/b.ts">123456789</file></artifact>',
        limits,
      ),
    ).toThrowError(/Limite de 1 fichiers|taille totale/);
  });

  it('ignore une balise ouvrante partielle non terminée en fin de flux', () => {
    const { artifacts } = parseArtifactsFromText('texte <artifact type="code"');
    expect(artifacts).toEqual([]);
  });
});
