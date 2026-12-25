'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

type QuotaCode = 'INVALID_API_KEY' | 'QUOTA_EXCEEDED';
export function QuotaBanner() {
  const [code, setCode] = useState<QuotaCode | null>(null);
  useEffect(() => {
    const onQuota = (event: Event) => {
      const detail = (event as CustomEvent<{ code?: string }>).detail;
      if (detail?.code === 'INVALID_API_KEY' || detail?.code === 'QUOTA_EXCEEDED') setCode(detail.code);
    };
    window.addEventListener('prism:quota-error', onQuota);
    return () => window.removeEventListener('prism:quota-error', onQuota);
  }, []);
  if (!code) return null;
  return <aside role="alert" className="fixed inset-x-0 top-0 z-[100] flex min-h-12 items-center justify-center gap-3 bg-rose-700 px-4 py-2 text-center text-sm font-semibold text-white shadow-xl">
    <span>{code === 'INVALID_API_KEY' ? 'Clé invalide' : 'Tokens épuisés'} — Changer de clé ou activer un secours</span>
    <Link href="/settings" className="rounded-md bg-white px-3 py-1 text-xs font-bold text-rose-800">Ouvrir les réglages</Link>
    <button type="button" aria-label="Fermer la bannière" onClick={() => setCode(null)} className="ml-1 rounded px-2 py-1 hover:bg-rose-600">×</button>
  </aside>;
}
