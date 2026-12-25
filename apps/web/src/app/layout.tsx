import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { QuotaBanner } from '@/components/QuotaBanner';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: {
    default: 'Prism Forge — AI Builder 3D, shaders & interfaces',
    template: '%s · Prism Forge',
  },
  description:
    'Plateforme SaaS 100 % frontend pour générer des scènes WebGL temps réel, animations avancées et interfaces React/Tailwind prêtes pour la production.',
  applicationName: 'Prism Forge',
  icons: { icon: '/favicon.svg' },
  authors: [{ name: 'Prism Forge' }],
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Prism Forge — AI Builder 3D & Frontend',
    description:
      'Décrivez une scène 3D, une landing animée ou une interface : obtenez du code React/Three.js/GSAP complet, sécurisé et exportable.',
    type: 'website',
    locale: 'fr_FR',
    siteName: 'Prism Forge',
  },
};

export const viewport: Viewport = {
  themeColor: '#06060a',
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" className="dark">
      <body className="min-h-dvh bg-ink-950 font-sans text-zinc-100 antialiased"><QuotaBanner />{children}</body>
    </html>
  );
}
