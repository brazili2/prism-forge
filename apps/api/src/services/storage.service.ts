import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DEFAULT_LIMITS } from '@prism-forge/shared-types';
import type { AppEnv } from '../config/env';

/* ─────────────────────────────────────────────────────────────
 * storage.service.ts — upload direct navigateur → S3/R2 via URL
 * présignée. Aucun binaire ne transite par l'API.
 * ───────────────────────────────────────────────────────────── */

export const ALLOWED_ASSET_TYPES: Readonly<Record<string, readonly string[]>> = {
  '.glb': ['model/gltf-binary', 'application/octet-stream'],
  '.gltf': ['model/gltf+json', 'application/json'],
  '.bin': ['application/octet-stream'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.webp': ['image/webp'],
  '.hdr': ['image/vnd.radiance', 'application/octet-stream'],
  '.exr': ['image/x-exr', 'application/octet-stream'],
  '.ktx2': ['image/ktx2', 'application/octet-stream'],
};

export interface AssetUploadTicket {
  assetId: string;
  filename: string;
  contentType: string;
  size: number;
  key: string;
  publicUrl: string;
  uploadUrl: string;
  expiresIn: number;
  headers: Record<string, string>;
}

export class StorageValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'StorageValidationError';
    this.code = code;
  }
}

/** Valide nom de fichier, type MIME et taille. Retourne le nom assaini. */
export function validateAssetUpload(filename: string, contentType: string, size: number): {
  safeFilename: string;
  ext: string;
  contentType: string;
} {
  if (typeof filename !== 'string') {
    throw new StorageValidationError('INVALID_ASSET_NAME', 'Nom de fichier invalide.');
  }
  const trimmed = filename.trim();
  // Tout chemin (séparateurs, lecteur Windows, traversée) est refusé tel quel :
  // on ne « répare » pas silencieusement un nom qui tente de sortir du dossier.
  if (!trimmed || trimmed.length > 120 || /[\\/:]/.test(trimmed) || trimmed.includes('..') || trimmed.includes('\0')) {
    throw new StorageValidationError('INVALID_ASSET_NAME', 'Nom de fichier invalide (120 caractères max, sans chemin).');
  }
  // Les accents et caractères non ASCII sont retirés (pas translittérés) avant l'assainissement.
  const base = trimmed.replace(/[^\x20-\x7E]/g, '').trim();
  if (!base || !/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(base)) {
    throw new StorageValidationError('INVALID_ASSET_NAME', 'Nom de fichier invalide (120 caractères max, sans chemin).');
  }
  if (base.includes('..')) {
    throw new StorageValidationError('INVALID_ASSET_NAME', 'Nom de fichier invalide.');
  }
  const ext = path.extname(base).toLowerCase();
  const allowedMimes = ALLOWED_ASSET_TYPES[ext];
  if (!allowedMimes) {
    throw new StorageValidationError(
      'UNSUPPORTED_ASSET_TYPE',
      `Extension non supportée : ${ext || '(aucune)'}. Acceptés : ${Object.keys(ALLOWED_ASSET_TYPES).join(', ')}.`,
    );
  }
  if (!Number.isInteger(size) || size <= 0 || size > DEFAULT_LIMITS.maxAssetBytes) {
    throw new StorageValidationError(
      'ASSET_TOO_LARGE',
      `Taille invalide : maximum ${Math.round(DEFAULT_LIMITS.maxAssetBytes / 1024 / 1024)} Mo.`,
    );
  }
  const normalizedMime = contentType.trim().toLowerCase();
  if (!allowedMimes.includes(normalizedMime)) {
    throw new StorageValidationError(
      'UNSUPPORTED_ASSET_TYPE',
      `Type MIME "${contentType}" incompatible avec ${ext}. Attendu : ${allowedMimes.join(' ou ')}.`,
    );
  }
  // Le SVG est volontairement refusé (vecteur XSS) ; les SVG décoratifs restent inline dans le code.
  const safeFilename = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').toLowerCase();
  return { safeFilename, ext, contentType: normalizedMime };
}

/** Construit une clé objet non devinable, sans traversée de chemin. */
export function buildAssetKey(userId: string, projectId: string, safeFilename: string): string {
  return `projects/${userId}/${projectId}/${randomUUID()}-${safeFilename}`;
}

export class StorageService {
  /** Client interne : opérations serveur → S3 (suppression d'objets). */
  private readonly client: S3Client;
  /** Client de signature : endpoint joignable par le navigateur (URLs présignées). */
  private readonly presignClient: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string;
  private readonly uploadTtlSeconds = 600;

  constructor(env: AppEnv) {
    this.bucket = env.S3_BUCKET;
    this.publicBaseUrl = env.S3_PUBLIC_BASE_URL.replace(/\/+$/, '');
    const shared = {
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
    } as const;
    this.client = new S3Client({ ...shared, endpoint: env.S3_ENDPOINT });
    this.presignClient =
      env.S3_PUBLIC_ENDPOINT && env.S3_PUBLIC_ENDPOINT !== env.S3_ENDPOINT
        ? new S3Client({ ...shared, endpoint: env.S3_PUBLIC_ENDPOINT })
        : this.client;
  }

  publicUrlFor(key: string): string {
    const encoded = key.split('/').map(encodeURIComponent).join('/');
    return `${this.publicBaseUrl}/${encoded}`;
  }

  async createUploadTicket(
    userId: string,
    projectId: string,
    input: { filename: string; contentType: string; size: number },
  ): Promise<AssetUploadTicket> {
    const { safeFilename, contentType } = validateAssetUpload(input.filename, input.contentType, input.size);
    const size = input.size;
    const key = buildAssetKey(userId, projectId, safeFilename);
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
      CacheControl: 'public, max-age=31536000, immutable',
    });
    const uploadUrl = await getSignedUrl(this.presignClient, command, {
      expiresIn: this.uploadTtlSeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return {
      assetId: randomUUID(),
      filename: safeFilename,
      contentType,
      size,
      key,
      publicUrl: this.publicUrlFor(key),
      uploadUrl,
      expiresIn: this.uploadTtlSeconds,
      headers: { 'Content-Type': contentType },
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
