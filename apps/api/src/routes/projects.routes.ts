import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  DEFAULT_LIMITS,
  createStarterFiles,
  type GenerationMode,
} from '@prism-forge/shared-types';
import { HttpError, parseOrThrow, sendError } from '../utils/http';
import {
  MAX_PROJECTS_PER_USER,
  filesToJson,
  normalizeMode,
  normalizeStoredFiles,
  toProjectAssetDto,
  toProjectDetail,
  toProjectSummary,
} from '../services/project.service';
import { StorageValidationError } from '../services/storage.service';
import { validateProjectFiles } from '../services/validator.service';

const modeSchema = z.enum(['ui-2d', '3d-scene', 'motion-landing']);
const idParamsSchema = z.object({ id: z.string().uuid('Identifiant de projet invalide.') });

const filesSchema = z
  .record(z.string().min(1).max(200), z.string().max(DEFAULT_LIMITS.maxFileBytes * 2))
  .refine((files) => Object.keys(files).length <= 120, { message: 'Trop de fichiers (120 max).' })
  .refine(
    (files) => Object.values(files).reduce((total, content) => total + content.length, 0) <= 2_400_000,
    { message: 'Projet trop volumineux.' },
  );

const createProjectSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  mode: modeSchema.default('3d-scene'),
  files: filesSchema.optional(),
});

const updateProjectSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    mode: modeSchema.optional(),
    files: filesSchema.optional(),
  })
  .refine((body) => body.title !== undefined || body.mode !== undefined || body.files !== undefined, {
    message: 'Aucun champ à mettre à jour.',
  });

const presignSchema = z.object({
  filename: z.string().min(1).max(160),
  contentType: z.string().min(1).max(120),
  size: z.number().int().positive(),
});

const assetParamsSchema = z.object({
  id: z.string().uuid('Identifiant de projet invalide.'),
  assetId: z.string().uuid('Identifiant d’asset invalide.'),
});

function defaultTitle(mode: GenerationMode): string {
  return mode === 'ui-2d' ? 'Nouvelle interface' : mode === '3d-scene' ? 'Nouvelle scène 3D' : 'Nouvelle landing animée';
}

export async function registerProjectRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };

  fastify.get('/projects', auth, async (request, reply) => {
    const projects = await fastify.prisma.project.findMany({
      where: { userId: request.user.sub },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return reply.send({ projects: projects.map(toProjectSummary) });
  });

  fastify.post('/projects', auth, async (request, reply) => {
    const body = parseOrThrow(createProjectSchema, request.body);
    const userId = request.user.sub;
    const count = await fastify.prisma.project.count({ where: { userId } });
    if (count >= MAX_PROJECTS_PER_USER) {
      throw new HttpError(409, 'PROJECT_LIMIT', `Limite de ${MAX_PROJECTS_PER_USER} projets atteinte.`);
    }
    const files = body.files ?? createStarterFiles(body.mode);
    if (body.files) {
      const validation = validateProjectFiles(files, { mode: body.mode });
      if (!validation.ok) {
        throw new HttpError(422, 'VALIDATION_FAILED', 'Le projet contient des erreurs bloquantes.', {
          issues: validation.issues,
        });
      }
    }
    const project = await fastify.prisma.project.create({
      data: {
        userId,
        title: body.title ?? defaultTitle(body.mode),
        mode: body.mode,
        files: filesToJson(files),
      },
    });
    return reply.code(201).send({ project: toProjectDetail(project) });
  });

  fastify.get('/projects/:id', auth, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const project = await fastify.prisma.project.findFirst({ where: { id, userId: request.user.sub } });
    if (!project) return sendError(reply, 404, 'PROJECT_NOT_FOUND', 'Projet introuvable.');
    const assets = await fastify.prisma.projectAsset.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'desc' },
    });
    return reply.send({
      project: toProjectDetail(project),
      assets: assets.map(toProjectAssetDto),
    });
  });

  fastify.patch('/projects/:id', auth, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateProjectSchema, request.body);
    const existing = await fastify.prisma.project.findFirst({ where: { id, userId: request.user.sub } });
    if (!existing) return sendError(reply, 404, 'PROJECT_NOT_FOUND', 'Projet introuvable.');

    const nextMode = body.mode ?? normalizeMode(existing.mode);
    let files: Record<string, string> | undefined;
    if (body.files) {
      const validation = validateProjectFiles(body.files, { mode: nextMode });
      if (!validation.ok) {
        throw new HttpError(422, 'VALIDATION_FAILED', 'Le projet contient des erreurs bloquantes.', {
          issues: validation.issues,
        });
      }
      files = body.files;
    }

    const project = await fastify.prisma.project.update({
      where: { id: existing.id },
      data: {
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.mode !== undefined ? { mode: body.mode } : {}),
        ...(files ? { files: filesToJson(files) } : {}),
      },
    });
    return reply.send({ project: toProjectDetail(project) });
  });

  fastify.delete('/projects/:id', auth, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const existing = await fastify.prisma.project.findFirst({
      where: { id, userId: request.user.sub },
      include: { assets: { select: { key: true } } },
    });
    if (!existing) return sendError(reply, 404, 'PROJECT_NOT_FOUND', 'Projet introuvable.');

    await fastify.prisma.project.delete({ where: { id: existing.id } });
    // Nettoyage best-effort des objets S3/R2 ; une file de retry peut être ajoutée en ops.
    await Promise.allSettled(existing.assets.map((asset) => fastify.storage.deleteObject(asset.key)));
    return reply.code(204).send();
  });

  /* ── Assets (modèles, textures) : upload direct S3/R2 ────── */

  fastify.get('/projects/:id/assets', auth, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const project = await fastify.prisma.project.findFirst({
      where: { id, userId: request.user.sub },
      select: { id: true },
    });
    if (!project) return sendError(reply, 404, 'PROJECT_NOT_FOUND', 'Projet introuvable.');
    const assets = await fastify.prisma.projectAsset.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'desc' },
    });
    return reply.send({ assets: assets.map(toProjectAssetDto) });
  });

  fastify.post('/projects/:id/assets/presign', auth, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(presignSchema, request.body);
    const userId = request.user.sub;
    const project = await fastify.prisma.project.findFirst({ where: { id, userId }, select: { id: true } });
    if (!project) return sendError(reply, 404, 'PROJECT_NOT_FOUND', 'Projet introuvable.');

    try {
      const ticket = await fastify.storage.createUploadTicket(userId, project.id, body);
      const asset = await fastify.prisma.projectAsset.create({
        data: {
          id: ticket.assetId,
          projectId: project.id,
          filename: ticket.filename,
          key: ticket.key,
          url: ticket.publicUrl,
          contentType: ticket.contentType,
          size: ticket.size,
        },
      });
      return reply.code(201).send({
        assetId: asset.id,
        uploadUrl: ticket.uploadUrl,
        key: ticket.key,
        publicUrl: ticket.publicUrl,
        expiresIn: ticket.expiresIn,
        headers: ticket.headers,
      });
    } catch (error) {
      if (error instanceof StorageValidationError) {
        throw new HttpError(400, error.code, error.message);
      }
      throw error;
    }
  });

  fastify.delete('/projects/:id/assets/:assetId', auth, async (request, reply) => {
    const { id, assetId } = parseOrThrow(assetParamsSchema, request.params);
    const asset = await fastify.prisma.projectAsset.findFirst({
      where: { id: assetId, projectId: id, project: { userId: request.user.sub } },
    });
    if (!asset) return sendError(reply, 404, 'ASSET_NOT_FOUND', 'Asset introuvable.');
    await fastify.prisma.projectAsset.delete({ where: { id: asset.id } });
    await fastify.storage.deleteObject(asset.key).catch(() => undefined);
    return reply.code(204).send();
  });
}
