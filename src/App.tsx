import { UpdateBanner } from './components/common/UpdateBanner';
import { HeadOfficeQuestionsBar } from './components/common/HeadOfficeQuestionsBar';
import { WarrantyCenter } from './components/warranty/WarrantyCenter';
import { WarrantyTrackPage } from './components/warranty/WarrantyTrackPage';

const trackToken = (() => {
  try {
    return new URLSearchParams(window.location.search).get('track') || '';
  } catch {
    return '';
  }
})();
import React, { useState, useEffect, useMemo } from 'react';
import {
  Smartphone,
  Package,
  Building2,
  ClipboardCheck,
  Store,
  Users,
  FileCheck2,
  ShieldCheck,
  LayoutDashboard,
  LogOut,
  KeyRound,
  UserCircle2
} from 'lucide-react';
import { auth, onAuthStateChanged, signOut, resolveAuthUser } from './services/firebase';
import type { AuthUser } from './types';
import { LoginScreen } from './components/auth/LoginScreen';
import { CashierPos } from './components/pos/CashierPos';
import { InventoryManager } from './components/inventory/InventoryManager';
import { BranchDashboard } from './components/branch/BranchDashboard';
import { AdminSubmissionsManager } from './components/admin/AdminSubmissionsManager';
import { OwnerDashboard } from './components/admin/OwnerDashboard';
import { ShopDirectory } from './components/admin/ShopDirectory';
import { StaffManager } from './components/staff/StaffManager';
import { NicClearTracker } from './components/nic/NicClearTracker';
import { LanguageSwitcher } from './components/layout/LanguageSwitcher';
import { ChangePasswordForm } from './components/auth/ChangePasswordForm';
import { ConnectionNotice } from './components/layout/ConnectionNotice';
import { stopLiveData } from './services/liveData';
import { useT } from './i18n';

export type ActiveTab = 'pos' | 'inventory' | 'branch' | 'submissions' | 'profit' | 'shops' | 'staff' | 'nic' | 'warranty';

const homeTabFor = (role: AuthUser['role']): ActiveTab =>
  role === 'shop' ? 'branch' : role === 'admin' ? 'profit' : 'pos';

export const App: React.FC = () => {
  const t = useT();
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('pos');
  const [isInitializing, setIsInitializing] = useState(true);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        const resolved = await resolveAuthUser(firebaseUser);
        setCurrentUser(resolved);
        setActiveTab(homeTabFor(resolved.role));
      } else {
        setCurrentUser((prev) => (prev?.uid === 'dev-user-123' ? prev : null));
        stopLiveData();
      }
      setIsInitializing(false);
    });
    return () => unsub();
  }, []);

  const handleLoginSuccess = (u: AuthUser) => {
    setCurrentUser(u);
    setActiveTab(homeTabFor(u.role));
  };

  const handleLogout = async () => {
    stopLiveData();
    try {
      await signOut(auth);
      setCurrentUser(null);
    } catch {
      setCurrentUser(null);
    }
  };

  // Filter Navigation Items based on authenticated role
  const navItems = useMemo(() => {
    const allItems = [
      { id: 'profit' as const, label: t('Dashboard'), icon: LayoutDashboard, roles: ['admin'] },
      { id: 'pos' as const, label: t('New Sale (POS)'), icon: Smartphone, roles: ['admin', 'cashier'] },
      { id: 'submissions' as const, label: t('Branch Sales'), icon: ClipboardCheck, roles: ['admin'] },
      { id: 'inventory' as const, label: t('Stock'), icon: Package, roles: ['admin', 'cashier'] },
      { id: 'branch' as const, label: t('Branch Portal'), icon: Building2, roles: ['admin', 'shop'] },
      { id: 'shops' as const, label: t('Shops & Commission'), icon: Store, roles: ['admin'] },
      { id: 'staff' as const, label: t('Staff'), icon: Users, roles: ['admin'] },
      { id: 'nic' as const, label: t('NIC Clearance'), icon: FileCheck2, roles: ['admin', 'cashier', 'shop'] },
      { id: 'warranty' as const, label: t('Warranty'), icon: ShieldCheck, roles: ['admin', 'cashier', 'shop'] },
    ];
    if (!currentUser) return [];
    return allItems.filter(item => item.roles.includes(currentUser.role));
  }, [currentUser, t]);

  // A customer's repair tracking link works without logging in
  if (trackToken) {
    return <WarrantyTrackPage token={trackToken} />;
  }

  if (isInitializing) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-red-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!currentUser) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
  }

  // A new shop login must replace the starting password from Head Office before anything else
  if (currentUser.mustChangePassword) {
    return (
      <ChangePasswordForm
        user={currentUser}
        forced
        onDone={() => setCurrentUser({ ...currentUser, mustChangePassword: false })}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <UpdateBanner />
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-slate-200/80 shadow-xs print:hidden">
        <div className="max-w-7xl mx-auto px-4">
          {/* Top Row: Brand & User */}
          <div className="h-14 flex items-center justify-between gap-4 border-b border-slate-100">
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-9 h-9 bg-red-600 text-white rounded-xl flex items-center justify-center font-bold text-lg shadow-md shadow-red-500/20">
                M
              </div>
              <div className="hidden min-[400px]:block">
                <div className="font-bold text-slate-900 text-sm leading-tight">METHMI WORK HUB</div>
                <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Enterprise Edition</div>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <LanguageSwitcher />
              <div className="hidden sm:flex items-center gap-2 text-right">
                <UserCircle2 className="w-7 h-7 text-slate-400" />
                <div>
                  <div className="text-xs font-bold text-slate-900">{currentUser.displayName || currentUser.email}</div>
                  <div className="text-[10px] text-red-600 font-bold ">{currentUser.role === 'admin' ? t('Owner / Admin') : currentUser.role === 'cashier' ? t('Cashier') : t('Branch')}</div>
                </div>
              </div>

              {currentUser.uid !== 'dev-user-123' && (
                <button
                  type="button"
                  onClick={() => setIsChangingPassword(true)}
                  className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition"
                  title={t('Change password')}
                  aria-label={t('Change password')}
                >
                  <KeyRound className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition"
                title={t('Sign out')}
                aria-label={t('Sign out')}
              >
                <LogOut className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Second Row: Full-Width Clean Navigation Tabs (scroll-friendly on narrow phones) */}
          <nav className="flex items-center gap-1.5 py-2 overflow-x-auto sm:flex-wrap">
            {navItems.map(item => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-red-600 text-white shadow-sm shadow-red-600/30'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {currentUser.role !== 'admin' && <HeadOfficeQuestionsBar currentUser={currentUser} onOpen={(tab) => setActiveTab(tab)} />}

      {/* Preview Mode Notice (when launched via Dev Preview without Firebase login) */}
      {currentUser.uid === 'dev-user-123' && (
        <div className="max-w-7xl w-full mx-auto px-4 pt-4 print:hidden">
          <div className="px-4 py-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Preview Mode (UI Shell):</strong> Sign in with your Firebase email &amp; password to sync live Firestore records.
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold transition"
            >
              Go to Sign In
            </button>
          </div>
        </div>
      )}

      {isChangingPassword && (
        <ChangePasswordForm user={currentUser} forced={false} onDone={() => setIsChangingPassword(false)} onCancel={() => setIsChangingPassword(false)} />
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-6 lg:p-8 overflow-x-hidden">
        <ConnectionNotice />
        {activeTab === 'pos' && <CashierPos cashierName={currentUser.displayName || 'Cashier'} />}
        {activeTab === 'profit' && <OwnerDashboard onNavigate={setActiveTab} />}
        {activeTab === 'inventory' && <InventoryManager />}
        {activeTab === 'branch' && (
          <BranchDashboard
            currentShopName={currentUser.shopName || currentUser.displayName || undefined}
            currentUserEmail={currentUser.email || undefined}
            isHeadOfficeAdminView={currentUser.role === 'admin'}
          />
        )}
        {activeTab === 'submissions' && <AdminSubmissionsManager />}
        {activeTab === 'shops' && <ShopDirectory />}
        {activeTab === 'staff' && <StaffManager />}
        {activeTab === 'nic' && <NicClearTracker currentUser={currentUser} />}
        {activeTab === 'warranty' && <WarrantyCenter currentUser={currentUser} />}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200/80 bg-white/60 py-4 text-center text-xs text-slate-400 print:hidden">
        Methmi Mobile (Pvt) Ltd &bull; Work Hub System &bull; Periyapalam, Serunuwara
      </footer>
    </div>
  );
};

export default App;
