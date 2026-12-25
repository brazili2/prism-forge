import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthForm } from '@/components/auth/AuthForm';
import { AuthShell } from '@/components/auth/AuthShell';

export const metadata: Metadata = {
  title: 'Connexion',
  description: 'Connectez-vous à votre espace Prism Forge pour générer et prévisualiser vos projets 3D et frontend.',
};

interface LoginPageProps {
  searchParams: Record<string, string | string[] | undefined>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function LoginPage({ searchParams }: LoginPageProps) {
  const next = first(searchParams.next);
  const registerHref = next ? `/register?next=${encodeURIComponent(next)}` : '/register';

  return (
    <AuthShell
      title="Bon retour sur Prism Forge"
      subtitle="Connectez-vous pour retrouver vos projets, reprendre une génération et exporter votre code."
      footer={
        <>
          Pas encore de compte ?{' '}
          <Link href={registerHref} className="font-medium text-violet-300 underline-offset-4 hover:underline">
            Créer un compte gratuitement
          </Link>
        </>
      }
    >
      <AuthForm mode="login" next={next} />
    </AuthShell>
  );
}
