'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@prism-forge/ui';
import { Icon } from '@/components/builder/Icon';
import { authApi, errorMessage } from '@/lib/api';

export interface AuthFormProps {
  mode: 'login' | 'register';
  /** Chemin interne vers lequel rediriger après succès. */
  next?: string;
}

function safeNext(value: string | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/dashboard';
  if (value.startsWith('/login') || value.startsWith('/register')) return '/dashboard';
  return value;
}

const inputClass =
  'h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3.5 text-sm text-zinc-100 placeholder:text-zinc-600 transition-colors focus:border-violet-400/60 focus:bg-black/45 focus:outline-none focus:ring-2 focus:ring-violet-500/20';

export function AuthForm({ mode, next }: AuthFormProps) {
  const router = useRouter();
  const isRegister = mode === 'register';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Saisissez une adresse e-mail valide.');
      return;
    }
    if (password.length < (isRegister ? 10 : 1)) {
      setError(
        isRegister
          ? 'Le mot de passe doit contenir au moins 10 caractères.'
          : 'Saisissez votre mot de passe.',
      );
      return;
    }

    setBusy(true);
    try {
      if (isRegister) {
        await authApi.register({
          email: cleanEmail,
          password,
          ...(name.trim().length > 0 ? { name: name.trim() } : {}),
        });
      } else {
        await authApi.login({ email: cleanEmail, password });
      }
      const destination = safeNext(next);
      router.replace(destination);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
      {isRegister ? (
        <div className="space-y-1.5">
          <label htmlFor="pf-name" className="block text-[12px] font-medium text-zinc-300">
            Nom <span className="font-normal text-zinc-500">(optionnel)</span>
          </label>
          <input
            id="pf-name"
            name="name"
            type="text"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Camille Dupont"
            className={inputClass}
          />
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label htmlFor="pf-email" className="block text-[12px] font-medium text-zinc-300">
          Adresse e-mail
        </label>
        <input
          id="pf-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="vous@exemple.fr"
          aria-invalid={error ? true : undefined}
          className={inputClass}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="pf-password" className="block text-[12px] font-medium text-zinc-300">
            Mot de passe
          </label>
          {isRegister ? <span className="text-[11px] text-zinc-500">10 caractères minimum</span> : null}
        </div>
        <div className="relative">
          <input
            id="pf-password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            minLength={isRegister ? 10 : 1}
            maxLength={128}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={isRegister ? 'Choisissez un mot de passe solide' : 'Votre mot de passe'}
            aria-invalid={error ? true : undefined}
            className={`${inputClass} pr-11`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
            aria-pressed={showPassword}
            className="absolute right-1.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <Icon name="eye" size={15} />
          </button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2.5 text-[12px] leading-relaxed text-rose-100"
        >
          <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      ) : null}

      <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
        {busy ? 'Un instant…' : isRegister ? 'Créer mon compte' : 'Se connecter'}
      </Button>

      <p className="text-center text-[11px] leading-relaxed text-zinc-600">
        En continuant, vous acceptez que votre session soit stockée dans un cookie httpOnly sécurisé. Aucune
        donnée n’est revendue.
      </p>
    </form>
  );
}
