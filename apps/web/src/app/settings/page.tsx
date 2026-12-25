'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API_BASE } from '@/lib/api';

type Provider = { name: string; guide: string; models: Array<{ id: string; cost: string }> };
type Usage = { inputTokens: number; outputTokens: number; tokensSaved?: number; tokenCountsEstimated?: boolean; estimatedRemaining: number | null; resetAt: string | null; quotaStatus: string; estimated?: boolean };
const defaultBudget = 100_000;

export default function SettingsPage() {
  const [providers, setProviders] = useState<Record<string, Provider>>({});
  const [provider, setProvider] = useState('openai');
  const [key, setKey] = useState('');
  const [model, setModel] = useState('gpt-4o-mini');
  const [fallbackProvider, setFallbackProvider] = useState('');
  const [fallbackKey, setFallbackKey] = useState('');
  const [economy, setEconomy] = useState(true);
  const [budget, setBudget] = useState(defaultBudget);
  const [status, setStatus] = useState('');
  const [usage, setUsage] = useState<Usage | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    void fetch(`${API_BASE}/v1/llm/providers`, { credentials: 'include' }).then((r) => r.json()).then((d) => setProviders(d.providers ?? {})).catch(() => undefined);
    void fetch(`${API_BASE}/v1/llm/settings`, { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then((saved) => { if (!saved) return; setEconomy(saved.economy !== false); setBudget(saved.estimatedQuotaLimit ?? defaultBudget); if (saved.primary) { setProvider(saved.primary.provider); setModel(saved.primary.model); } if (saved.fallback?.length) setFallbackProvider(saved.fallback[0].provider); }).catch(() => undefined);
    void fetch(`${API_BASE}/v1/llm/usage`, { credentials: 'include' }).then((r) => r.ok ? r.json() : null).then(setUsage).catch(() => setUsage(null));
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const save = async () => {
    setStatus('Enregistrement…');
    const response = await fetch(`${API_BASE}/v1/llm/key`, {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ primary: { provider, key, model }, fallback: fallbackProvider && fallbackKey ? [{ provider: fallbackProvider, key: fallbackKey, model: providers[fallbackProvider]?.models[0]?.id ?? 'llama-3.1-8b-instant' }] : [], economy, estimatedQuotaLimit: budget }),
    });
    setStatus(response.ok ? 'Clé enregistrée chiffrée sur le serveur.' : 'Échec de l’enregistrement.');
    if (response.ok) {
      setKey(''); setFallbackKey('');
      const refreshed = await fetch(`${API_BASE}/v1/llm/usage`, { credentials: 'include' });
      if (refreshed.ok) setUsage(await refreshed.json());
    }
  };

  const test = async () => {
    setStatus('Test en cours…');
    const response = await fetch(`${API_BASE}/v1/llm/key/test`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, key, model }) });
    const result = await response.json();
    if (result.error?.code === 'INVALID_API_KEY' || result.error?.code === 'QUOTA_EXCEEDED') window.dispatchEvent(new CustomEvent('prism:quota-error', { detail: { code: result.error.code } }));
    setStatus(response.ok ? `Clé valide · ${result.latencyMs} ms · ${result.model}` : result.error?.message ?? 'Test impossible.');
  };

  const savePreferences = async () => {
    setStatus('Préférences enregistrées.');
    const response = await fetch(`${API_BASE}/v1/llm/settings`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ economy, estimatedQuotaLimit: budget }) });
    setStatus(response.ok ? 'Préférences enregistrées.' : 'Enregistrez d’abord une clé API pour activer ces préférences.');
  };

  const countdown = usage?.resetAt ? Math.max(0, new Date(usage.resetAt).getTime() - now) : 0;
  const timeLeft = `${Math.floor(countdown / 3_600_000).toString().padStart(2, '0')}:${Math.floor((countdown % 3_600_000) / 60_000).toString().padStart(2, '0')}:${Math.floor((countdown % 60_000) / 1000).toString().padStart(2, '0')}`;

  return <main className="min-h-dvh bg-[#09090f] px-4 py-10 text-zinc-100"><div className="mx-auto max-w-3xl">
    <Link href="/dashboard" className="text-sm text-violet-300">← Tableau de bord</Link>
    <h1 className="mt-6 text-2xl font-semibold">Clés API, quota & économie</h1>
    <p className="mt-2 text-sm text-zinc-400">Les clés sont chiffrées côté serveur et ne sont jamais conservées dans le navigateur.</p>
    <section className="mt-6 space-y-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <label className="block text-sm">Fournisseur primaire<select value={provider} onChange={(e) => { setProvider(e.target.value); setModel(providers[e.target.value]?.models[0]?.id ?? ''); }} className="mt-2 block w-full rounded-lg border border-white/10 bg-[#11111b] p-3">{Object.entries(providers).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}</select></label>
      {providers[provider] && <p className="text-xs text-zinc-400">Obtenir une clé : <a className="text-violet-300 underline" href={`https://${providers[provider].guide}`} target="_blank" rel="noreferrer">{providers[provider].guide}</a></p>}
      <label className="block text-sm">Modèle<select value={model} onChange={(e) => setModel(e.target.value)} className="mt-2 block w-full rounded-lg border border-white/10 bg-[#11111b] p-3">{(providers[provider]?.models ?? []).map((item) => <option key={item.id} value={item.id}>{item.id} · {item.cost}</option>)}</select></label>
      <label className="block text-sm">Clé API primaire<input type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} className="mt-2 block w-full rounded-lg border border-white/10 bg-[#11111b] p-3" placeholder="Saisie uniquement, jamais préremplie" /></label>
      <div className="flex gap-3"><button onClick={() => void test()} disabled={!key} className="rounded-lg border border-white/15 px-4 py-2 text-sm disabled:opacity-40">Tester la clé</button><button onClick={() => void save()} disabled={!key} className="rounded-lg bg-violet-600 px-4 py-2 text-sm disabled:opacity-40">Enregistrer</button></div>
      <fieldset className="border-t border-white/10 pt-4"><legend className="px-1 text-sm font-medium">Clé de secours</legend><div className="mt-3 grid gap-3 sm:grid-cols-2"><select value={fallbackProvider} onChange={(e) => setFallbackProvider(e.target.value)} className="rounded-lg border border-white/10 bg-[#11111b] p-3"><option value="">Aucun secours</option>{Object.entries(providers).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}</select><input type="password" autoComplete="new-password" value={fallbackKey} onChange={(e) => setFallbackKey(e.target.value)} placeholder="Clé de secours" className="rounded-lg border border-white/10 bg-[#11111b] p-3" /></div></fieldset>
      <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={economy} onChange={(e) => setEconomy(e.target.checked)} />Mode Économie de tokens (activé par défaut)</label>
      <label className="block text-sm">Budget quotidien estimé (tokens)<input type="number" min={1000} max={100000000} step={1000} value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="mt-2 block w-full rounded-lg border border-white/10 bg-[#11111b] p-3" /><span className="mt-1 block text-xs text-zinc-500">Utilisé uniquement comme estimation locale lorsque le fournisseur ne retourne pas son quota.</span></label>
      <button type="button" onClick={() => void savePreferences()} className="rounded-lg border border-white/15 px-4 py-2 text-sm">Enregistrer économie & budget</button>
      {status && <p role="status" className="text-sm text-violet-200">{status}</p>}
    </section>
    <section className="mt-5 rounded-2xl border border-white/10 p-5"><h2 className="font-medium">Usage & quota estimé</h2>
      {usage ? <><p className="mt-2 text-sm text-zinc-300">{usage.inputTokens.toLocaleString('fr-FR')}{usage.tokenCountsEstimated ? ' ~' : ''} tokens entrée · {usage.outputTokens.toLocaleString('fr-FR')}{usage.tokenCountsEstimated ? ' ~' : ''} tokens sortie</p><p className="mt-1 text-sm text-emerald-300">Environ {usage.tokensSaved?.toLocaleString('fr-FR') ?? 0} tokens économisés par le pruning</p><p className="mt-2 text-sm text-zinc-400">Restant : {usage.estimatedRemaining === null ? 'inconnu' : usage.estimatedRemaining.toLocaleString('fr-FR')} tokens {usage.estimated ? '(estimation selon le budget configuré)' : '(en-tête du fournisseur)'}</p><p className="mt-1 text-xs text-zinc-500">État : {usage.quotaStatus}{usage.resetAt ? ` · renouvellement dans ${timeLeft}` : ''}</p></> : <p className="mt-2 text-sm text-zinc-400">Aucune statistique disponible.</p>}
    </section>
  </div></main>;
}
