import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // `standalone` est la cible de production (image Docker). Sur Windows sans
  // privilège de création de liens symboliques, le build échoue à l'étape de
  // copie des fichiers tracés : définir NEXT_STANDALONE=0 pour un build local.
  output: process.env.NEXT_STANDALONE === '0' ? undefined : 'standalone',
  transpilePackages: ['@prism-forge/ui', '@prism-forge/shared-types'],
  experimental: {
    outputFileTracingRoot: path.join(__dirname, '../..'),
    optimizePackageImports: ['@prism-forge/ui'],
  },
  async rewrites() {
    // En dev, Next proxifie /api/* vers Fastify (même origine → cookies same-site).
    // En prod derrière Nginx, /api/* est routé directement vers l'API par Nginx.
    // Sur Render (sans API_INTERNAL_URL), les routes /api/v1/* et /api/agent/*
    // doivent atteindre l'API Render en conservant leur préfixe /api.
    const api = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
    const renderApi = 'https://prism-forge-api.onrender.com';
    return [
      ...(process.env.NODE_ENV === 'production'
        ? [
            { source: '/api/v1/:path*', destination: `${renderApi}/api/v1/:path*` },
            { source: '/api/agent/:path*', destination: `${renderApi}/api/agent/:path*` },
          ]
        : []),
      {
        source: '/api/:path*',
        destination: `${api.replace(/\/+$/, '')}/:path*`,
      },
    ];
  },
  async headers() {
    // Les en-têtes de sécurité des pages (CSP, X-Frame-Options, nosniff…)
    // sont posés par src/middleware.ts. Ici, uniquement les exceptions :
    //  - /sandbox/* doit rester encadrable same-origin (iframe du Builder)
    //    et ne doit pas hériter de la CSP des pages (sa meta CSP autorise esm.sh) ;
    //  - /monaco/* est un actif statique immuable servi same-origin.
    return [
      {
        source: '/sandbox/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
      {
        source: '/monaco/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
