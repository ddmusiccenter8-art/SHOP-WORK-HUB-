import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, X } from 'lucide-react';
import { changeOwnPassword } from '../../services/firebase';
import type { AuthUser } from '../../types';
import { useT } from '../../i18n';
import { playSound } from '../../utils';
import { LanguageSwitcher } from '../layout/LanguageSwitcher';

interface ChangePasswordFormProps {
  user: AuthUser;
  /** First login with the starting password from Head Office: no way past this screen except setting a new one */
  forced: boolean;
  onDone: () => void;
  onCancel?: () => void;
  onLogout?: () => void;
}

const MIN_LENGTH = 8;

export const ChangePasswordForm: React.FC<ChangePasswordFormProps> = ({ user, forced, onDone, onCancel, onLogout }) => {
  const t = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < MIN_LENGTH) return setError(t('The new password needs at least {0} characters.', MIN_LENGTH));
    if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) return setError(t('Use both letters and numbers in the new password.'));
    if (next !== confirm) return setError(t('The two new passwords are not the same.'));
    if (next === current) return setError(t('The new password must be different from the old one.'));
    setBusy(true);
    try {
      await changeOwnPassword(current, next, user.shopId);
      playSound('success');
      alert(t('Password changed. Use the new password from now on.'));
      onDone();
    } catch (err: unknown) {
      playSound('error');
      const code = (err as { code?: string })?.code;
      setError(
        code === 'auth/wrong-password' || code === 'auth/invalid-credential'
          ? t('The current password is wrong.')
          : code === 'auth/too-many-requests'
          ? t('Too many failed attempts. Please wait a moment and try again.')
          : code === 'auth/weak-password'
          ? t('This password is too easy to guess. Choose a stronger one.')
          : code === 'auth/network-request-failed'
          ? t('Network error. Please check your internet connection.')
          : t('Could not change the password: {0}', err instanceof Error ? err.message : String(err))
      );
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500';

  const form = (
    <form onSubmit={handleSubmit} className="w-full max-w-md glass-panel bg-white p-7 rounded-3xl shadow-2xl border border-white/80 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-red-600" />
            {forced ? t('Set your own password') : t('Change password')}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {forced ? t('You signed in with the starting password from the main shop. Set your own password to continue.') : user.email}
          </p>
        </div>
        {onCancel && (
          <button type="button" onClick={onCancel} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <label className="block">
        <span className="text-xs font-semibold text-slate-600 block mb-1">{forced ? t('Starting password from the main shop') : t('Current password')}</span>
        <input type={show ? 'text' : 'password'} required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} />
      </label>
      <label className="block">
        <span className="text-xs font-semibold text-slate-600 block mb-1">{t('New password')}</span>
        <input type={show ? 'text' : 'password'} required autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
        <span className="text-[11px] text-slate-500">{t('At least {0} characters, with letters and numbers.', MIN_LENGTH)}</span>
      </label>
      <label className="block">
        <span className="text-xs font-semibold text-slate-600 block mb-1">{t('New password again')}</span>
        <input type={show ? 'text' : 'password'} required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
      </label>
      <button type="button" onClick={() => setShow(!show)} className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
        {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        {show ? t('Hide passwords') : t('Show passwords')}
      </button>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium">{error}</div>}

      <button type="submit" disabled={busy} className="w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-sm disabled:opacity-50">
        {busy ? t('Saving...') : t('Save new password')}
      </button>
      {forced && onLogout && (
        <button type="button" onClick={onLogout} className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800">
          <LogOut className="w-4 h-4" /> {t('Sign out')}
        </button>
      )}
    </form>
  );

  if (forced) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="fixed top-4 right-4">
          <LanguageSwitcher />
        </div>
        {form}
      </div>
    );
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">{form}</div>;
};
