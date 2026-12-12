import React, { useState, useEffect } from 'react';
import { useT } from '../../i18n';
import { Lock, Mail, ArrowRight, RefreshCw, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { sendPasswordResetEmail, auth, signInWithEmailAndPassword, resolveAuthUser } from '../../services/firebase';
import type { AuthUser } from '../../types';
import { playSound } from '../../utils';
import { LanguageSwitcher } from '../layout/LanguageSwitcher';

interface LoginScreenProps {
  onLoginSuccess: (user: AuthUser) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  const t = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [fromShopLink, setFromShopLink] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);

  // Support ?email= auto-fill from direct branch login links
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const emailParam = params.get('email');
      if (emailParam) {
        setEmail(emailParam.trim());
        setFromShopLink(true);
      }
    } catch {}
  }, []);

  // Firebase emails a link where the shop sets its own password; we never see it
  // 3 wrong passwords lock this email on this device for 15 minutes; Firebase also blocks repeated tries
  const LOCK_KEY = 'methmi_login_fails';
  const readFails = (): Record<string, { count: number; until: number }> => {
    try {
      return JSON.parse(localStorage.getItem(LOCK_KEY) || '{}');
    } catch {
      return {};
    }
  };
  const writeFails = (data: Record<string, { count: number; until: number }>) => {
    try {
      localStorage.setItem(LOCK_KEY, JSON.stringify(data));
    } catch {
      // Lock only lasts for this visit
    }
  };
  const lockedUntil = (key: string) => {
    const until = readFails()[key]?.until || 0;
    return until > Date.now() ? until : 0;
  };

  const handleSendReset = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!email.trim()) {
      setErrorMsg(t('Type your email first.'));
      return;
    }
    setIsSendingReset(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setInfoMsg(t('We sent an email to {0}. Open it, set your password, then sign in here. Check the Spam folder too.', email.trim()));
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      setErrorMsg(
        code === 'auth/invalid-email'
          ? t('This email is not correct.')
          : code === 'auth/network-request-failed'
          ? t('Network error. Please check your internet connection.')
          : t('Could not send the email. Ask the main shop to check your login.')
      );
    } finally {
      setIsSendingReset(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;

    const key = email.trim().toLowerCase();
    const until = lockedUntil(key);
    if (until) {
      const minutes = Math.ceil((until - Date.now()) / 60000);
      setErrorMsg(t('Locked after 3 wrong passwords. Try again in {0} minutes, or press "Forgot password?" to get a reset email.', minutes));
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);

    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const fails = readFails();
      delete fails[key];
      writeFails(fails);
      const authUser = await resolveAuthUser(cred.user);
      playSound('success');
      onLoginSuccess(authUser);
    } catch (err: unknown) {
      console.error("Login error:", err);
      playSound('error');
      const code = (err as { code?: string })?.code;
      if (code === 'auth/too-many-requests') {
        setErrorMsg(t('Too many failed attempts. Please wait a moment and try again.'));
      } else if (code === 'auth/network-request-failed') {
        setErrorMsg(t('Network error. Please check your internet connection.'));
      } else {
        const fails = readFails();
        const count = (fails[key]?.count || 0) + 1;
        fails[key] = { count: count >= 3 ? 0 : count, until: count >= 3 ? Date.now() + 15 * 60000 : 0 };
        writeFails(fails);
        setErrorMsg(
          count >= 3
            ? t('Locked after 3 wrong passwords. Try again in {0} minutes, or press "Forgot password?" to get a reset email.', 15)
            : t('Wrong email or password. {0} tries left.', 3 - count)
        );
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Dev-only quick role switcher (hidden in production build)
  const handleDevBypass = (role: 'admin' | 'shop' | 'cashier') => {
    playSound('beep');
    onLoginSuccess({
      uid: 'dev-user-123',
      email: role === 'admin' ? 'admin@methmi.com' : role === 'cashier' ? 'cashier@methmi.com' : 'branch@methmi.com',
      displayName: role === 'admin' ? 'Admin (Methmi HQ)' : role === 'cashier' ? 'Main POS Cashier' : 'Serunuwara Branch',
      role,
      shopName: 'Methmi Mobile - Serunuwara',
    });
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="fixed top-4 right-4">
        <LanguageSwitcher />
      </div>
      <div className="w-full max-w-md glass-panel p-8 rounded-3xl shadow-2xl border border-white/80 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 bg-gradient-to-tr from-red-600 to-red-500 text-white rounded-2xl mx-auto flex items-center justify-center shadow-lg shadow-red-500/30 font-bold text-3xl">
            M
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">METHMI WORK HUB</h1>
          <p className="text-xs text-slate-500">{t('Sign in to continue')}</p>
        </div>

        {fromShopLink && (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 space-y-1">
            <div className="font-bold">{t('This is your shop login. Your email is already filled in.')}</div>
            <div>{t('Sign in with the password the main shop gave you. You will then set your own password.')}</div>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Email')}</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@methmi.com"
                className="w-full pl-9 pr-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Password')}</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex justify-end -mt-2">
            <button
              type="button"
              onClick={handleSendReset}
              disabled={isSendingReset}
              className="text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50"
            >
              {isSendingReset ? t('Sending...') : t('Forgot password?')}
            </button>
          </div>

          {infoMsg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 font-medium">{infoMsg}</div>}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-sm shadow-lg shadow-red-600/30 transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>{t('Signing in...')}</span>
              </>
            ) : (
              <>
                <span>{t('Sign in')}</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {import.meta.env.DEV && (
          <div className="pt-4 border-t border-slate-100 text-center space-y-2">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('Dev Preview Role Switcher')}</span>
            </div>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => handleDevBypass('admin')}
                className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-slate-800 transition"
              >{t('Head Office Admin')}</button>
              <button
                type="button"
                onClick={() => handleDevBypass('cashier')}
                className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg text-xs font-semibold hover:bg-red-200 transition"
              >{t('Cashier POS')}</button>
              <button
                type="button"
                onClick={() => handleDevBypass('shop')}
                className="px-3 py-1.5 bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold hover:bg-blue-200 transition"
              >{t('Branch Portal')}</button>
            </div>
          </div>
        )}

        <div className="text-center text-[11px] text-slate-400">{t('Methmi Mobile (Pvt) Ltd • Work Hub Enterprise Edition')}</div>
      </div>
    </div>
  );
};
