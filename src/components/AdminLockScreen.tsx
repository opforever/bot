import { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { botApi } from '../api/client';
import { BOT_EMBLEM_URL } from '../bot/seed';

interface AdminLockScreenProps {
  needsSetup: boolean;
  onAuthenticated: (token: string) => void;
}

export function AdminLockScreen({ needsSetup, onAuthenticated }: AdminLockScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsSetup) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Enter your admin password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = needsSetup
        ? await botApi.setupAdminPassword(password)
        : await botApi.login(password);
      onAuthenticated(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#131722] border border-slate-800 rounded-2xl p-7 shadow-2xl space-y-6">
        <div className="flex items-center gap-3">
          <img
            src={BOT_EMBLEM_URL}
            alt="VeilGuard Confessions"
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded-xl object-cover border border-slate-700 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-display font-bold text-white truncate">
                VeilGuard Admin Console
              </h1>
            </div>
            <p className="text-xs text-slate-400">
              {needsSetup
                ? 'Set the initial console password to lock web access.'
                : 'Protected workspace — enter your admin password to continue.'}
            </p>
          </div>
        </div>

        <div className="bg-[#0B0E14] border border-slate-800 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-slate-300">
          <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>
            Discord slash commands, confession modals, and thread replies remain live for your
            server members while the web audit console stays locked.
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="admin-password-input"
              className="block text-xs font-medium text-slate-300"
            >
              {needsSetup ? 'Create Admin Password' : 'Admin Password'}
            </label>
            <div className="relative">
              <input
                id="admin-password-input"
                type={showPassword ? 'text' : 'password'}
                autoFocus
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'Minimum 8 characters...' : 'Enter password...'}
                className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {needsSetup && (
            <div className="space-y-1.5">
              <label
                htmlFor="admin-password-confirm"
                className="block text-xs font-medium text-slate-300"
              >
                Confirm Admin Password
              </label>
              <input
                id="admin-password-confirm"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password..."
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 bg-rose-500/10 border border-rose-500/30 rounded-lg text-xs text-rose-300"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors disabled:opacity-50"
          >
            <Lock className="h-4 w-4" />
            {submitting
              ? needsSetup
                ? 'Securing Console...'
                : 'Verifying...'
              : needsSetup
                ? 'Set Password & Unlock Console'
                : 'Unlock Admin Console'}
          </button>
        </form>
      </div>
    </div>
  );
}
