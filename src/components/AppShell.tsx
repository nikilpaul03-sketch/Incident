import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  BrainCircuit,
  Building2,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../lib/api.ts';
import { RoleText } from './StatusText.tsx';

const PRIMARY_NAV = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/app/incidents', label: 'Incidents', icon: ShieldAlert },
  { to: '/app/investigation', label: 'AI Investigation', icon: BrainCircuit },
  { to: '/app/lessons', label: 'Past Lessons', icon: Network },
  { to: '/app/runbooks', label: 'Runbooks', icon: BookOpen },
  { to: '/app/reports', label: 'Reports', icon: BarChart3 },
  { to: '/app/team', label: 'Team & Settings', icon: Users },
];

const navPathAliases: Record<string, string[]> = {
  '/app/investigation': ['/app/investigator'],
  '/app/lessons': ['/app/memory'],
  '/app/reports': ['/app/analytics'],
};

function matchesNavigationPath(to: string, pathname: string, end = false) {
  if (to === '/app/team') {
    return (
      pathname.startsWith('/app/team') ||
      pathname.startsWith('/app/settings') ||
      pathname.startsWith('/app/security')
    );
  }
  const paths = [to, ...(navPathAliases[to] ?? [])];
  return paths.some((path) => (end ? pathname === path : pathname.startsWith(path)));
}

export function AppShell() {
  const {
    firebaseUser,
    profile,
    loading,
    authState,
    authError,
    popupBlocked,
    wsConnected,
    signIn,
    signOutUser,
  } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [orgPopoverOpen, setOrgPopoverOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const location = useLocation();
  const isAuthenticating = authState === 'authenticating';

  const closeMobileMenu = () => {
    setMobileOpen(false);
    mobileMenuButtonRef.current?.focus();
  };

  useEffect(() => {
    if (!mobileOpen) return;
    const drawer = mobileDrawerRef.current;
    const focusableElements = () =>
      Array.from(
        drawer?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    focusableElements()[0]?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMobileMenu();
        return;
      }
      if (event.key !== 'Tab') return;
      const elements = focusableElements();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  // Reuse cached dashboard query for live active-incident indicator
  const { data: dashboardData } = useQuery({
    queryKey: ['dashboard'],
    queryFn: api.getDashboardOverview,
    enabled: Boolean(firebaseUser && profile),
    staleTime: 20_000,
  });

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070B14] flex items-center justify-center text-[#9BAEC5]">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#22D3EE] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-[#9BAEC5]">
            {authState === 'logging_out'
              ? 'Signing out…'
              : 'Preparing your workspace…'}
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !profile) {
    return (
      <div className="min-h-screen hero-radial-backdrop text-[#F4F7FB] flex flex-col">
        <header className="flex items-center justify-between gap-8 px-6 md:px-10 py-4 border-b border-slate-800/70 bg-[#070B14]/80 backdrop-blur-md">
          <Link
            to="/"
            className="font-display text-base font-bold tracking-tight text-[#F4F7FB] whitespace-nowrap shrink-0"
          >
            Incident Intelligence AI
          </Link>
          <div className="flex items-center gap-4 shrink-0">
            <Link
              to="/"
              className="text-sm text-[#9BAEC5] hover:text-[#F4F7FB] transition-colors whitespace-nowrap shrink-0"
            >
              Back to Overview
            </Link>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md surface-panel rounded-2xl p-8 space-y-6">
            <div className="space-y-2.5">
              <p className="text-xs font-medium text-[#22D3EE]">Your incident workspace</p>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F7FB]">
                Sign in to continue
              </h1>
              <p className="text-sm text-[#9BAEC5] leading-relaxed">
                Use your Google account to view incidents, investigate what happened, and keep
                useful lessons with your team.
              </p>
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-500/30 text-xs text-red-200">
                {authError}
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={isAuthenticating}
                onClick={() => void signIn()}
                className="w-full min-h-[44px] py-3 px-4 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isAuthenticating ? 'Opening Google Sign-In...' : 'Continue with Google'}
              </button>
              {popupBlocked && (
                <button
                  type="button"
                  disabled={isAuthenticating}
                  onClick={() => void signIn({ forceRedirect: true })}
                  className="w-full min-h-[42px] py-2.5 px-4 rounded-lg border border-slate-700 hover:border-[#22D3EE]/50 text-[#F4F7FB] text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
                >
                  Use Redirect Sign-In Instead
                </button>
              )}
            </div>

            <p className="text-xs text-[#64748B] leading-relaxed border-t border-slate-800/80 pt-4">
              Your team’s incident information stays within its own workspace.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const activeCount = Number(dashboardData?.kpis?.activeIncidents ?? 0);
  const criticalCount = Number(dashboardData?.kpis?.criticalIncidents ?? 0);
  const canCreateIncidents = ['owner', 'admin', 'engineer'].includes(profile.membership.role);

  const currentNav =
    PRIMARY_NAV.find((item) => matchesNavigationPath(item.to, location.pathname, item.end)) ??
    (location.pathname.includes('/incidents/')
      ? { label: 'Incident Details', to: '/app/incidents' }
      : PRIMARY_NAV[0]);

  const userInitial = (profile.user.displayName || profile.user.email || 'U')
    .charAt(0)
    .toUpperCase();

  const renderSidebar = (isMobileDrawer = false) => {
    const narrow = collapsed && !isMobileDrawer;
    return (
      <div className="flex flex-col h-full bg-[#0A1020] border-r border-slate-800/70">
        {/* Brand Header */}
        <div
          className={`h-14 px-4 border-b border-slate-800/70 flex items-center ${
            narrow ? 'justify-center' : 'justify-between'
          } gap-2 shrink-0`}
        >
          {!narrow && (
            <Link
              to="/"
              className="font-display text-sm font-bold tracking-tight text-[#F4F7FB] truncate"
            >
              Incident Intelligence
            </Link>
          )}
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={closeMobileMenu}
              aria-label="Close navigation"
              className="p-1.5 rounded-lg text-[#9BAEC5] hover:text-[#F4F7FB] hover:bg-[#142033] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={narrow ? 'Expand sidebar' : 'Collapse sidebar'}
              title={narrow ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-[#64748B] hover:text-[#F4F7FB] hover:bg-[#142033] transition-colors cursor-pointer shrink-0"
            >
              {narrow ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          )}
        </div>

        {/* Organization Context Switcher / Info */}
        {!narrow && (
          <div className="px-3 pt-3 relative">
            <button
              type="button"
              onClick={() => setOrgPopoverOpen((v) => !v)}
              className="w-full px-3 py-2.5 rounded-lg bg-[#101827] hover:bg-[#142033] border border-slate-800/80 flex items-center justify-between gap-2 transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-md bg-[#22D3EE]/12 border border-[#22D3EE]/25 flex items-center justify-center shrink-0">
                  <Building2 className="w-3.5 h-3.5 text-[#22D3EE]" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#F4F7FB] truncate">
                    {profile.organization.name}
                  </p>
                  <p className="text-[11px] text-[#64748B] truncate">
                    Team workspace
                  </p>
                </div>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
            </button>

            {orgPopoverOpen && (
              <div className="absolute left-3 right-3 top-full mt-1.5 z-40 rounded-xl bg-[#111C2C] border border-slate-700/60 shadow-2xl p-3 space-y-2 text-xs">
                <div className="space-y-0.5">
                  <p className="text-[#9BAEC5] font-medium">Workspace</p>
                  <p className="text-[#F4F7FB] font-semibold truncate">
                    {profile.organization.name}
                  </p>
                  <p className="text-[11px] text-[#64748B] truncate">
                    Team workspace
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                  <RoleText role={profile.membership.role} />
                  <Link
                    to="/app/settings"
                    onClick={() => {
                      setOrgPopoverOpen(false);
                      if (isMobileDrawer) closeMobileMenu();
                    }}
                    className="text-[11px] text-[#22D3EE] hover:underline"
                  >
                    Workspace settings
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Navigation Links */}
        <nav
          id={isMobileDrawer ? 'mobile-primary-navigation' : undefined}
          className="flex-1 px-2.5 py-4 space-y-1 overflow-y-auto"
          aria-label="Primary navigation"
        >
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={narrow ? item.label : undefined}
                onClick={() => {
                  if (isMobileDrawer) closeMobileMenu();
                }}
                className={({ isActive }) => {
                  const selected =
                    isActive || matchesNavigationPath(item.to, location.pathname, item.end);
                  return `flex items-center ${
                    narrow ? 'justify-center px-2' : 'gap-3 px-3'
                  } min-h-[40px] lg:min-h-[38px] py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[#22D3EE]/12 text-[#22D3EE] border border-[#22D3EE]/25'
                      : 'text-[#9BAEC5] hover:text-[#F4F7FB] hover:bg-[#142033]/80 border border-transparent'
                  }`;
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!narrow && <span className="truncate flex-1">{item.label}</span>}
                {!narrow && item.to === '/app/incidents' && activeCount > 0 && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      criticalCount > 0 ? 'text-[#F87171]' : 'text-[#FBBF24]'
                    }`}
                  >
                    {activeCount}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* System Stream & User Footer */}
        <div className="p-3 border-t border-slate-800/70 space-y-3 shrink-0">
          <div
            className={`flex items-center ${
              narrow ? 'justify-center' : 'justify-between px-1'
            } text-xs text-[#9BAEC5]`}
            title={wsConnected ? 'Live WebSocket stream connected' : 'Stream reconnecting'}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Activity
                className={`w-3.5 h-3.5 shrink-0 ${
                  wsConnected ? 'text-[#34D399]' : 'text-[#FBBF24]'
                }`}
              />
              {!narrow && (
                <span className="truncate text-[11px]">
                  {wsConnected ? 'Live updates active' : 'Reconnecting'}
                </span>
              )}
            </span>
          </div>

          <div
            className={`flex items-center ${
              narrow ? 'flex-col gap-2' : 'justify-between gap-2'
            } pt-2 border-t border-slate-800/60`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#142033] border border-[#22D3EE]/30 flex items-center justify-center text-xs font-semibold text-[#22D3EE] shrink-0">
                {userInitial}
              </div>
              {!narrow && (
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#F4F7FB] truncate">
                    {profile.user.displayName}
                  </p>
                  <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                    <span className="capitalize">{profile.membership.role}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{profile.user.email}</span>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => void signOutUser()}
              title="Sign out"
              aria-label="Sign out"
              className="p-2 rounded-lg text-[#64748B] hover:text-[#F87171] hover:bg-[#142033] transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#070B14] text-[#F4F7FB] flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          ref={mobileDrawerRef}
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div className="w-72 max-w-[85vw] h-full">{renderSidebar(true)}</div>
          <div
            className="flex-1 bg-black/75 backdrop-blur-sm"
            aria-hidden="true"
            onClick={closeMobileMenu}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 px-4 md:px-8 bg-[#070B14]/92 backdrop-blur-md border-b border-slate-800/70 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              ref={mobileMenuButtonRef}
              onClick={() => (mobileOpen ? closeMobileMenu() : setMobileOpen(true))}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#9BAEC5] hover:bg-[#142033] cursor-pointer"
              aria-label="Toggle navigation"
              aria-expanded={mobileOpen}
              aria-controls="mobile-primary-navigation"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <Link
                to="/app"
                className="text-[#64748B] hover:text-[#9BAEC5] hidden sm:inline whitespace-nowrap"
              >
                {profile.organization.name}
              </Link>
              <span className="text-[#334155] hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-[#F4F7FB] truncate">
                {currentNav.label}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {/* Functional active-incident alert indicator linked directly to queue */}
            <Link
              to="/app/incidents?status=open"
              title={
                activeCount > 0
                  ? `${activeCount} active incident${activeCount === 1 ? '' : 's'}`
                  : 'No active incidents'
              }
              aria-label="View active incidents"
              className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[#9BAEC5] hover:text-[#F4F7FB] hover:bg-[#142033] border border-slate-800/80 transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="w-3.5 h-3.5" />
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  criticalCount > 0
                    ? 'text-[#F87171]'
                    : activeCount > 0
                      ? 'text-[#FBBF24]'
                      : 'text-[#34D399]'
                }`}
              >
                {activeCount}
              </span>
            </Link>

            {canCreateIncidents && (
              <Link
                to="/app/incidents?create=1"
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#22D3EE] text-[#070B14] hover:bg-cyan-300 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Report an Incident</span>
                <span className="sm:hidden">Report</span>
              </Link>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 lg:p-8 max-w-[1480px] w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
