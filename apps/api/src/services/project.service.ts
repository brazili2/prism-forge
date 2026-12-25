import type { Prisma, Project, ProjectAsset } from '@prisma/client';
import {
  DEFAULT_LIMITS,
  GENERATION_MODES,
  type GenerationMode,
  type ProjectAssetDto,
  type ProjectDetail,
  type ProjectSummary,
} from '@prism-forge/shared-types';

export const MAX_PROJECTS_PER_USER = DEFAULT_LIMITS.maxProjectsPerUser;

export function normalizeMode(value: string): GenerationMode {
  return (GENERATION_MODES as readonly string[]).includes(value) ? (value as GenerationMode) : 'ui-2d';
}

/** Les fichiers sont stockés en Json ; on ne fait confiance qu'aux paires string→string. */
export function normalizeStoredFiles(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const files: Record<string, string> = {};
  for (const [key, content] of Object.entries(value as Record<string, unknown>)) {
    if (typeof content === 'string') files[key] = content;
  }
  return files;
}

export function toProjectSummary(project: Project): ProjectSummary {
  const files = normalizeStoredFiles(project.files);
  return {
    id: project.id,
    title: project.title,
    mode: normalizeMode(project.mode),
    fileCount: Object.keys(files).length,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

export function toProjectDetail(project: Project): ProjectDetail {
  const files = normalizeStoredFiles(project.files);
  return { ...toProjectSummary(project), files };
}

export function toProjectAssetDto(asset: ProjectAsset): ProjectAssetDto {
  return {
    id: asset.id,
    projectId: asset.projectId,
    filename: asset.filename,
    key: asset.key,
    url: asset.url,
    contentType: asset.contentType,
    size: asset.size,
    createdAt: asset.createdAt.toISOString(),
  };
}

export function filesToJson(files: Record<string, string>): Prisma.InputJsonValue {
  return files as Prisma.InputJsonObject;
}
