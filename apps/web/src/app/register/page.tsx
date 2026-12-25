import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthForm } from '@/components/auth/AuthForm';
import { AuthShell } from '@/components/auth/AuthShell';

export const metadata: Metadata = {
  title: 'Créer un compte',
  description: 'Créez votre compte Prism Forge et générez des scènes 3D temps réel, landings animées et interfaces React.',
};

interface RegisterPageProps {
  searchParams: Record<string, string | string[] | undefined>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function RegisterPage({ searchParams }: RegisterPageProps) {
  const next = first(searchParams.next);
  const loginHref = next ? `/login?next=${encodeURIComponent(next)}` : '/login';

  return (
    <AuthShell
      title="Créez votre compte Prism Forge"
      subtitle="Trois modes de génération, une prévisualisation temps réel et un export ZIP prêt à déployer. Sans carte bancaire."
      footer={
        <>
          Déjà inscrit ?{' '}
          <Link href={loginHref} className="font-medium text-violet-300 underline-offset-4 hover:underline">
            Se connecter
          </Link>
        </>
      }
    >
      <AuthForm mode="register" next={next} />
    </AuthShell>
  );
}
