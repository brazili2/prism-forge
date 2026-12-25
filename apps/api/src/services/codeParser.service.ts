import {
  ALLOWED_FILE_EXTENSIONS,
  ALLOWED_ROOT_FILES,
  DEFAULT_LIMITS,
  FORBIDDEN_PATH_SEGMENTS,
  GENERATION_MODES,
  languageFromPath,
  type CodeParserEvent,
  type FileLanguage,
  type GenerationMode,
  type ParsedArtifact,
  type VirtualFile,
} from '@prism-forge/shared-types';

/* ─────────────────────────────────────────────────────────────
 * codeParser.service.ts
 *
 * Parseur incrémental tolérant au streaming de la sortie LLM :
 *
 *   <artifact type="code" mode="3d-scene" title="...">
 *     <file path="src/App.tsx">
 *       ...code complet...
 *     </file>
 *   </artifact>
 *
 * Choix de conception :
 *  - Le contenu d'un fichier est du texte brut (TSX non échappé accepté)
 *    jusqu'à la rencontre littérale de </file>. On ne parse PAS le code
 *    comme du XML : les `<div>` & `<mesh>` restent intacts.
 *  - Les entités XML (&lt; &gt; &amp; &quot; &apos; &#...;) sont tout de
 *    même décodées, y compris lorsqu'elles sont coupées entre deux chunks.
 *  - Toute sortie hors balises est ignorée (le prompt l'interdit, mais le
 *    parseur ne doit jamais planter pour autant).
 *  - Les chemins sont normalisés puis validés (anti-traversée, allowlist
 *    d'extensions / racines), avec limites de taille et de nombre.
 *  - Toute anomalie structurelle lève CodeParserError : le flux SSE émet
 *    alors un événement `error` et rien n'est persisté.
 * ───────────────────────────────────────────────────────────── */

export type CodeParserErrorCode =
  | 'MISSING_FILE_PATH'
  | 'INVALID_PATH'
  | 'DUPLICATE_FILE'
  | 'TOO_MANY_FILES'
  | 'FILE_TOO_LARGE'
  | 'TOTAL_TOO_LARGE'
  | 'UNCLOSED_FILE'
  | 'UNCLOSED_ARTIFACT'
  | 'INVALID_LIMITS'
  | 'INVALID_PATCH';

export class CodeParserError extends Error {
  readonly code: CodeParserErrorCode;

  constructor(code: CodeParserErrorCode, message: string) {
    super(message);
    this.name = 'CodeParserError';
    this.code = code;
  }
}

export interface ParserLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_PARSER_LIMITS: ParserLimits = {
  maxFiles: DEFAULT_LIMITS.maxFilesPerGeneration,
  maxFileBytes: DEFAULT_LIMITS.maxFileBytes,
  maxTotalBytes: DEFAULT_LIMITS.maxTotalBytes,
};

const NAMED_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

const MAX_ENTITY_LENGTH = 16;
const CLOSE_TAG_LOOKBEHIND = 16;
const ARTIFACT_OPEN_LOOKBEHIND = 12;

/** Décode les entités XML connues en une seule passe (pas de double décodage). */
export function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return match;
      // Interdit les substituts isolés et les caractères de contrôle non XML.
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) return match;
      if (codePoint < 0x20 && codePoint !== 0x9 && codePoint !== 0xa && codePoint !== 0xd) return match;
      return String.fromCodePoint(codePoint);
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

/**
 * Décode un morceau de texte brut en retenant une entité éventuellement
 * coupée à la fin (ex: "&am" puis "p;"). `final=true` vide le reliquat.
 */
export function decodeXmlEntitiesIncremental(
  input: string,
  final: boolean,
): { decoded: string; carry: string } {
  if (final) return { decoded: decodeXmlEntities(input), carry: '' };

  const lastAmp = input.lastIndexOf('&');
  if (lastAmp === -1) return { decoded: decodeXmlEntities(input), carry: '' };

  const tail = input.slice(lastAmp);
  if (tail.length <= MAX_ENTITY_LENGTH && /^&(?:#x?[0-9a-fA-F]*|[a-zA-Z][a-zA-Z0-9]*)?$/.test(tail)) {
    return { decoded: decodeXmlEntities(input.slice(0, lastAmp)), carry: tail };
  }
  return { decoded: decodeXmlEntities(input), carry: '' };
}

function parseAttributes(tagBody: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tagBody)) !== null) {
    const key = match[1]?.toLowerCase();
    if (!key) continue;
    attrs[key] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/**
 * Normalise et valide un chemin de fichier virtuel.
 * Lève CodeParserError('INVALID_PATH') si le chemin sort du cadre autorisé.
 */
export function sanitizeVirtualPath(rawPath: string): string {
  let path = decodeXmlEntities(rawPath).trim().replace(/\\/g, '/');
  path = path.replace(/^\.\//, '').replace(/\/{2,}/g, '/');

  if (!path || path.length > 160) {
    throw new CodeParserError('INVALID_PATH', 'Chemin de fichier vide ou trop long.');
  }
  if (path.startsWith('/') || path.endsWith('/') || path.includes('\0') || path.includes(':')) {
    throw new CodeParserError('INVALID_PATH', `Chemin absolu ou interdit : ${path}`);
  }
  if (!/^[A-Za-z0-9._@/-]+$/.test(path)) {
    throw new CodeParserError('INVALID_PATH', `Caractères non autorisés dans le chemin : ${path}`);
  }

  const segments = path.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new CodeParserError('INVALID_PATH', `Traversée de répertoire refusée : ${path}`);
    }
    const lower = segment.toLowerCase();
    if ((FORBIDDEN_PATH_SEGMENTS as readonly string[]).includes(lower) || lower.startsWith('.env')) {
      throw new CodeParserError('INVALID_PATH', `Segment interdit dans le chemin : ${path}`);
    }
    if (segment.startsWith('.') && segment !== '.gitkeep') {
      throw new CodeParserError('INVALID_PATH', `Fichier caché refusé : ${path}`);
    }
  }

  const isSrc = path.startsWith('src/');
  const isPublic = path.startsWith('public/');
  const isAllowedRoot = (ALLOWED_ROOT_FILES as readonly string[]).includes(path);
  if (!isSrc && !isPublic && !isAllowedRoot) {
    throw new CodeParserError('INVALID_PATH', `Chemin hors des racines autorisées (src/, public/, config) : ${path}`);
  }

  const lowerPath = path.toLowerCase();
  const hasAllowedExtension = ALLOWED_FILE_EXTENSIONS.some((ext) => lowerPath.endsWith(ext));
  if (!hasAllowedExtension) {
    throw new CodeParserError(
      'INVALID_PATH',
      `Extension non autorisée (binaires et modèles 3D non générables inline) : ${path}`,
    );
  }
  return path;
}

function sanitizeTitle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, 120) : undefined;
}

function parseMode(raw: string | undefined): GenerationMode | undefined {
  return (GENERATION_MODES as readonly string[]).includes(raw ?? '') ? (raw as GenerationMode) : undefined;
}

function validateLimits(partial?: Partial<ParserLimits>): ParserLimits {
  const merged = { ...DEFAULT_PARSER_LIMITS, ...partial };
  if (
    !Number.isInteger(merged.maxFiles) ||
    !Number.isInteger(merged.maxFileBytes) ||
    !Number.isInteger(merged.maxTotalBytes) ||
    merged.maxFiles <= 0 ||
    merged.maxFileBytes <= 0 ||
    merged.maxTotalBytes <= 0
  ) {
    throw new CodeParserError('INVALID_LIMITS', 'Limites du parseur invalides.');
  }
  return merged;
}

interface CurrentFile {
  artifactId: string;
  path: string;
  language: FileLanguage;
  content: string;
  entityCarry: string;
  atFileStart: boolean;
  bytes: number;
}

interface CurrentArtifact {
  id: string;
  title?: string;
  mode?: GenerationMode;
  files: VirtualFile[];
}

type ParserState = 'outside' | 'in_artifact' | 'in_file' | 'skipping_artifact';

export class ArtifactStreamParser {
  private readonly limits: ParserLimits;
  private buffer = '';
  private state: ParserState = 'outside';
  private artifact: CurrentArtifact | null = null;
  private file: CurrentFile | null = null;
  private artifactCounter = 0;
  private fileCount = 0;
  private totalBytes = 0;
  private artifacts: ParsedArtifact[] = [];
  private seenPaths = new Set<string>();
  private ignoredTextWarned = false;
  private unsupportedWarned = false;
  private finished = false;
  private totalChars = 0;

  constructor(limits?: Partial<ParserLimits>) {
    this.limits = validateLimits(limits);
  }

  /** Alimente le parseur et retourne les événements prêts à être émis en SSE. */
  push(chunk: string): CodeParserEvent[] {
    if (this.finished) throw new CodeParserError('INVALID_PATH', 'Parseur déjà finalisé.');
    if (!chunk) return [];
    const events: CodeParserEvent[] = [];
    this.totalChars += chunk.length;
    this.buffer += chunk;
    this.process(events, false);
    return events;
  }

  /** Finalise le flux. Lève une erreur si un fichier ou artefact reste ouvert. */
  finish(): CodeParserEvent[] {
    if (this.finished) return [];
    const events: CodeParserEvent[] = [];
    this.process(events, true);

    if (this.state === 'in_file') {
      const path = this.file?.path ?? 'inconnu';
      throw new CodeParserError(
        'UNCLOSED_FILE',
        `Le fichier ${path} n'a pas été fermé par </file> (réponse LLM tronquée ?).`,
      );
    }
    if (this.state === 'in_artifact') {
      throw new CodeParserError(
        'UNCLOSED_ARTIFACT',
        'Artefact non fermé par </artifact> (réponse LLM tronquée ?).',
      );
    }
    if (this.state === 'skipping_artifact') {
      this.state = 'outside';
    }
    this.finished = true;
    this.buffer = '';
    return events;
  }

  getArtifacts(): ParsedArtifact[] {
    return this.artifacts;
  }

  getWarnings(): string[] {
    const warnings: string[] = [];
    if (this.ignoredTextWarned) warnings.push('Texte hors balises ignoré.');
    if (this.unsupportedWarned) warnings.push('Artefact non-code ignoré.');
    return warnings;
  }

  private warn(events: CodeParserEvent[], code: string, message: string): void {
    events.push({ type: 'warning', warning: { code, message } });
  }

  private process(events: CodeParserEvent[], final: boolean): void {
    // Chaque itération consomme soit un tag, soit un préfixe sûr, soit s'arrête.
    let guard = 0;
    while (guard++ < 100_000) {
      switch (this.state) {
        case 'outside':
          if (!this.stepOutside(events, final)) return;
          break;
        case 'skipping_artifact':
          if (!this.stepSkipping(events, final)) return;
          break;
        case 'in_artifact':
          if (!this.stepInArtifact(events, final)) return;
          break;
        case 'in_file':
          if (!this.stepInFile(events, final)) return;
          break;
      }
    }
    throw new CodeParserError('UNCLOSED_ARTIFACT', 'Boucle de parsing anormalement longue.');
  }

  private discardStrayText(text: string, events: CodeParserEvent[]): void {
    if (!this.ignoredTextWarned && text.trim().length > 0) {
      this.ignoredTextWarned = true;
      this.warn(events, 'IGNORED_TEXT', 'Texte hors balises <artifact> ignoré.');
    }
  }

  private stepOutside(events: CodeParserEvent[], final: boolean): boolean {
    const match = /<artifact(?=[\s>])/.exec(this.buffer);
    if (!match) {
      if (final) {
        this.discardStrayText(this.buffer, events);
        this.buffer = '';
        return false;
      }
      const keep = Math.min(this.buffer.length, ARTIFACT_OPEN_LOOKBEHIND);
      this.discardStrayText(this.buffer.slice(0, this.buffer.length - keep), events);
      this.buffer = this.buffer.slice(this.buffer.length - keep);
      return false;
    }

    const start = match.index;
    this.discardStrayText(this.buffer.slice(0, start), events);
    const tagEnd = this.buffer.indexOf('>', start + match[0].length);
    if (tagEnd === -1) {
      if (final) {
        this.buffer = '';
        return false;
      }
      this.buffer = this.buffer.slice(start);
      return false;
    }

    const tagBody = this.buffer.slice(start + match[0].length, tagEnd);
    const attrs = parseAttributes(tagBody);
    const type = (attrs.type ?? 'code').toLowerCase();
    this.buffer = this.buffer.slice(tagEnd + 1);

    if (type !== 'code') {
      this.unsupportedWarned = true;
      this.warn(events, 'UNSUPPORTED_ARTIFACT', `Artefact de type "${type}" ignoré (seul "code" est accepté).`);
      this.state = 'skipping_artifact';
      return true;
    }

    this.artifactCounter += 1;
    const rawId = attrs.id?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    this.artifact = {
      id: rawId && rawId.length > 0 ? rawId : `artifact-${this.artifactCounter}`,
      title: sanitizeTitle(attrs.title),
      mode: parseMode(attrs.mode),
      files: [],
    };
    this.state = 'in_artifact';
    this.seenPaths = new Set<string>();
    events.push({
      type: 'artifact_start',
      artifactId: this.artifact.id,
      title: this.artifact.title,
      mode: this.artifact.mode,
    });
    return true;
  }

  private stepSkipping(events: CodeParserEvent[], final: boolean): boolean {
    const close = /<\/artifact\s*>/.exec(this.buffer);
    if (close) {
      this.buffer = this.buffer.slice(close.index + close[0].length);
      this.state = 'outside';
      return true;
    }
    if (final) {
      this.buffer = '';
      this.state = 'outside';
      return false;
    }
    const keep = Math.min(this.buffer.length, CLOSE_TAG_LOOKBEHIND);
    this.buffer = this.buffer.slice(this.buffer.length - keep);
    return false;
  }

  private stepInArtifact(events: CodeParserEvent[], final: boolean): boolean {
    if (!this.artifact) {
      this.state = 'outside';
      return true;
    }

    const fileOpen = /<file(?=[\s>])/.exec(this.buffer);
    const artifactClose = /<\/artifact\s*>/.exec(this.buffer);

    const fileIndex = fileOpen?.index ?? -1;
    const closeIndex = artifactClose?.index ?? -1;

    // Fermeture d'artefact avant toute nouvelle ouverture de fichier.
    if (closeIndex !== -1 && (fileIndex === -1 || closeIndex < fileIndex)) {
      if (fileIndex === -1) {
        this.discardStrayText(this.buffer.slice(0, closeIndex), events);
      }
      this.buffer = this.buffer.slice(closeIndex + (artifactClose?.[0].length ?? 0));
      this.closeArtifact(events);
      return true;
    }

    if (fileIndex === -1) {
      if (final) {
        this.discardStrayText(this.buffer, events);
        this.buffer = '';
        return false;
      }
      // Ne jeter que le texte qui ne peut pas être le début d'une balise.
      const keep = Math.min(this.buffer.length, ARTIFACT_OPEN_LOOKBEHIND);
      const safe = this.buffer.slice(0, this.buffer.length - keep);
      // On conserve tout depuis le dernier '<' pour ne pas casser une balise partielle.
      const lastLt = this.buffer.lastIndexOf('<');
      if (lastLt === -1) {
        this.discardStrayText(this.buffer, events);
        this.buffer = '';
      } else if (lastLt > 0) {
        this.discardStrayText(this.buffer.slice(0, lastLt), events);
        this.buffer = this.buffer.slice(lastLt);
      }
      void safe;
      return false;
    }

    this.discardStrayText(this.buffer.slice(0, fileIndex), events);
    const tagStart = fileIndex;
    const tagClose = this.buffer.indexOf('>', tagStart + 5);
    if (tagClose === -1) {
      if (final) {
        throw new CodeParserError('UNCLOSED_ARTIFACT', 'Balise ouvrante <file> incomplète.');
      }
      this.buffer = this.buffer.slice(tagStart);
      return false;
    }

    const tagBody = this.buffer.slice(tagStart + 5, tagClose);
    const attrs = parseAttributes(tagBody);
    if (!attrs.path) {
      throw new CodeParserError('MISSING_FILE_PATH', 'Balise <file> sans attribut path.');
    }

    const path = sanitizeVirtualPath(attrs.path);
    if (this.seenPaths.has(path)) {
      throw new CodeParserError('DUPLICATE_FILE', `Fichier dupliqué dans le même artefact : ${path}`);
    }
    if (this.fileCount + 1 > this.limits.maxFiles) {
      throw new CodeParserError('TOO_MANY_FILES', `Limite de ${this.limits.maxFiles} fichiers dépassée.`);
    }

    this.seenPaths.add(path);
    this.buffer = this.buffer.slice(tagClose + 1);
    const language = languageFromPath(path);
    this.file = {
      artifactId: this.artifact.id,
      path,
      language,
      content: '',
      entityCarry: '',
      atFileStart: true,
      bytes: 0,
    };
    this.state = 'in_file';
    events.push({ type: 'file_start', artifactId: this.artifact.id, path, language });
    return true;
  }

  private appendDecoded(decoded: string, events: CodeParserEvent[], finalFlush: boolean): void {
    const file = this.file;
    if (!file || decoded.length === 0) return;
    let text = decoded;
    if (file.atFileStart) {
      if (text.length === 0) return;
      if (text.startsWith('\r\n')) text = text.slice(2);
      else if (text.startsWith('\n')) text = text.slice(1);
      // Si le premier chunk est un simple "\r" isolé, on attend le chunk suivant.
      if (text === '\r') {
        file.entityCarry = '\r' + file.entityCarry;
        return;
      }
      if (text.length > 0) file.atFileStart = false;
    }
    if (text.length === 0) return;

    file.content += text;
    file.bytes += Buffer.byteLength(text, 'utf8');

    if (file.bytes > this.limits.maxFileBytes) {
      throw new CodeParserError(
        'FILE_TOO_LARGE',
        `Le fichier ${file.path} dépasse ${this.limits.maxFileBytes} octets.`,
      );
    }
    if (this.totalBytes + file.bytes > this.limits.maxTotalBytes) {
      throw new CodeParserError('TOTAL_TOO_LARGE', 'Le projet généré dépasse la taille totale autorisée.');
    }
    void finalFlush;
    events.push({ type: 'file_delta', artifactId: file.artifactId, path: file.path, delta: text });
  }

  private flushRaw(raw: string, final: boolean, events: CodeParserEvent[]): void {
    const file = this.file;
    if (!file) return;
    const combined = file.entityCarry + raw;
    file.entityCarry = '';
    const { decoded, carry } = decodeXmlEntitiesIncremental(combined, final);
    file.entityCarry = carry;
    if (decoded.length > 0) this.appendDecoded(decoded, events, final);
  }

  private stepInFile(events: CodeParserEvent[], final: boolean): boolean {
    const file = this.file;
    if (!file) {
      this.state = 'in_artifact';
      return true;
    }

    const close = /<\/file\s*>/.exec(this.buffer);
    if (close) {
      const raw = this.buffer.slice(0, close.index);
      this.buffer = this.buffer.slice(close.index + close[0].length);
      // On décode le reliquat (entité coupée) puis on ferme.
      if (file.atFileStart && file.entityCarry === '\r' && raw.startsWith('\n')) {
        // Cas rare : "\r" puis "\n" → nouvelle ligne initiale.
        file.entityCarry = '';
        this.appendDecoded(raw, events, true);
      } else {
        this.flushRaw(raw, true, events);
      }
      if (file.entityCarry) {
        // Ne devrait jamais arriver avec final=true, mais on garantit la complétude.
        const rest = decodeXmlEntities(file.entityCarry);
        file.entityCarry = '';
        this.appendDecoded(rest, events, true);
      }
      if (file.atFileStart) {
        // Fichier vide : on force la fin sans delta.
        file.atFileStart = false;
      }
      this.finishFile(events);
      return true;
    }

    if (final) {
      throw new CodeParserError(
        'UNCLOSED_FILE',
        `Le fichier ${file.path} n'a pas été fermé par </file> (réponse LLM tronquée ?).`,
      );
    }

    // Pas de balise fermante complète : on émet tout sauf une petite queue
    // susceptible de contenir le début de </file> ou une entité coupée.
    if (this.buffer.length > CLOSE_TAG_LOOKBEHIND) {
      const safeEnd = this.buffer.length - CLOSE_TAG_LOOKBEHIND;
      const raw = this.buffer.slice(0, safeEnd);
      this.buffer = this.buffer.slice(safeEnd);
      this.flushRaw(raw, false, events);
    }
    return false;
  }

  private finishFile(events: CodeParserEvent[]): void {
    const file = this.file;
    if (!file) return;
    const artifact = this.artifact;
    if (!artifact) {
      throw new CodeParserError('UNCLOSED_ARTIFACT', 'Fichier hors artefact.');
    }
    this.totalBytes += file.bytes;
    if (this.totalBytes > this.limits.maxTotalBytes) {
      throw new CodeParserError('TOTAL_TOO_LARGE', 'Le projet généré dépasse la taille totale autorisée.');
    }
    this.fileCount += 1;
    const virtualFile: VirtualFile = {
      path: file.path,
      content: file.content,
      language: file.language,
    };
    artifact.files.push(virtualFile);
    events.push({
      type: 'file_end',
      artifactId: file.artifactId,
      path: file.path,
      content: file.content,
      language: file.language,
    });
    this.file = null;
    this.state = 'in_artifact';
  }

  private closeArtifact(events: CodeParserEvent[]): void {
    const artifact = this.artifact;
    if (!artifact) return;
    const parsed: ParsedArtifact = {
      id: artifact.id,
      type: 'code',
      title: artifact.title,
      mode: artifact.mode,
      files: artifact.files,
    };
    this.artifacts.push(parsed);
    events.push({
      type: 'artifact_end',
      artifactId: artifact.id,
      files: artifact.files.map((f) => ({ ...f })),
    });
    this.artifact = null;
    this.seenPaths = new Set<string>();
    this.state = 'outside';
  }
}

/** Utilitaire non-streaming (tests, outils CLI). */
export function parseArtifactsFromText(
  text: string,
  limits?: Partial<ParserLimits>,
): { artifacts: ParsedArtifact[]; events: CodeParserEvent[]; parser: ArtifactStreamParser } {
  const parser = new ArtifactStreamParser(limits);
  const events: CodeParserEvent[] = [];
  events.push(...parser.push(text));
  events.push(...parser.finish());
  return { artifacts: parser.getArtifacts(), events, parser };
}
