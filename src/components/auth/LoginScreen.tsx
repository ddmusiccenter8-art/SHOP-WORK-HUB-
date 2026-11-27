import React, { useState, useEffect } from 'react';
import { Lock, Mail, ArrowRight, RefreshCw, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { auth, signInWithEmailAndPassword, resolveAuthUser } from '../../services/firebase';
import type { AuthUser } from '../../types';
import { playSound } from '../../utils';

interface LoginScreenProps {
  onLoginSuccess: (user: AuthUser) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Support ?email= auto-fill from direct branch login links
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const emailParam = params.get('email');
      if (emailParam) setEmail(emailParam.trim());
    } catch {}
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;

    setIsLoading(true);
    setErrorMsg(null);

    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const authUser = await resolveAuthUser(cred.user);
      playSound('success');
      onLoginSuccess(authUser);
    } catch (err: unknown) {
      console.error("Login error:", err);
      playSound('error');
      const code = (err as { code?: string })?.code;
      if (code === 'auth/too-many-requests') {
        setErrorMsg('Too many failed attempts. Please wait a moment and try again.');
      } else if (code === 'auth/network-request-failed') {
        setErrorMsg('Network error. Please check your internet connection.');
      } else {
        setErrorMsg('විද්‍යුත් තැපෑල හෝ මුරපදය වැරදියි. (Invalid email or password)');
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
      <div className="w-full max-w-md glass-panel p-8 rounded-3xl shadow-2xl border border-white/80 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 bg-gradient-to-tr from-red-600 to-red-500 text-white rounded-2xl mx-auto flex items-center justify-center shadow-lg shadow-red-500/30 font-bold text-3xl">
            M
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">METHMI WORK HUB</h1>
          <p className="text-xs text-slate-500">
            Enter your credentials to access the portal<br />
            <span className="opacity-80">(පද්ධතියට ඇතුළත් වීමට ලොග් වන්න)</span>
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-slate-600 block mb-1">Email Address (විද්‍යුත් තැපෑල)</label>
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
            <label className="text-xs font-semibold text-slate-600 block mb-1">Password (මුරපදය)</label>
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

          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-sm shadow-lg shadow-red-600/30 transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Authenticating...</span>
              </>
            ) : (
              <>
                <span>Login to Work Hub</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {import.meta.env.DEV && (
          <div className="pt-4 border-t border-slate-100 text-center space-y-2">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Dev Preview Role Switcher</span>
            </div>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => handleDevBypass('admin')}
                className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-slate-800 transition"
              >
                Head Office Admin
              </button>
              <button
                type="button"
                onClick={() => handleDevBypass('cashier')}
                className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg text-xs font-semibold hover:bg-red-200 transition"
              >
                Cashier POS
              </button>
              <button
                type="button"
                onClick={() => handleDevBypass('shop')}
                className="px-3 py-1.5 bg-blue-100 text-blue-700 rounded-lg text-xs font-semibold hover:bg-blue-200 transition"
              >
                Branch Portal
              </button>
            </div>
          </div>
        )}

        <div className="text-center text-[11px] text-slate-400">
          Methmi Mobile (Pvt) Ltd &bull; Work Hub Enterprise Edition
        </div>
      </div>
    </div>
  );
};
