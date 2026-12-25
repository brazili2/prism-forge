import type { Metadata } from 'next';
import { BuilderShell } from '@/components/builder/BuilderShell';

export const metadata: Metadata = {
  title: 'Builder',
  description: 'Générez, éditez et prévisualisez votre projet 3D ou frontend en temps réel.',
};

interface BuilderPageProps {
  searchParams: Record<string, string | string[] | undefined>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function BuilderPage({ searchParams }: BuilderPageProps) {
  return (
    <BuilderShell
      projectParam={first(searchParams.project)}
      modeParam={first(searchParams.mode)}
      templateParam={first(searchParams.template)}
      promptParam={first(searchParams.prompt)}
      newParam={first(searchParams.new)}
    />
  );
}
