import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext.tsx';
import { ToastProvider } from './components/ToastProvider.tsx';
import { AppShell } from './components/AppShell.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { IncidentsPage } from './pages/IncidentsPage.tsx';
import { IncidentDetailPage } from './pages/IncidentDetailPage.tsx';
import { InvestigatorWorkspacePage } from './pages/InvestigatorWorkspacePage.tsx';
import { DemoPage } from './pages/DemoPage.tsx';
import { RunbooksPage } from './pages/RunbooksPage.tsx';
import { TeamPage } from './pages/TeamPage.tsx';
import { SecurityPage } from './pages/SecurityPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';

const MemoryExplorerPage = lazy(() =>
  import('./pages/MemoryExplorerPage.tsx').then((m) => ({ default: m.MemoryExplorerPage })),
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage.tsx').then((m) => ({ default: m.AnalyticsPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15000,
      retry: 1,
    },
  },
});

function RouteSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 w-64 rounded-lg bg-[#111C2C]" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="h-64 rounded-xl bg-[#111C2C] border border-slate-800/60" />
        <div className="h-64 rounded-xl bg-[#111C2C] border border-slate-800/60" />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/app" element={<AppShell />}>
                <Route index element={<DashboardPage />} />
                <Route path="incidents" element={<IncidentsPage />} />
                <Route path="incidents/:id" element={<IncidentDetailPage />} />
                <Route path="investigator" element={<InvestigatorWorkspacePage />} />
                <Route path="investigation" element={<InvestigatorWorkspacePage />} />
                <Route
                  path="memory"
                  element={
                    <Suspense fallback={<RouteSkeleton />}>
                      <MemoryExplorerPage />
                    </Suspense>
                  }
                />
                <Route
                  path="lessons"
                  element={
                    <Suspense fallback={<RouteSkeleton />}>
                      <MemoryExplorerPage />
                    </Suspense>
                  }
                />
                <Route path="demo" element={<DemoPage />} />
                <Route path="runbooks" element={<RunbooksPage />} />
                <Route
                  path="analytics"
                  element={
                    <Suspense fallback={<RouteSkeleton />}>
                      <AnalyticsPage />
                    </Suspense>
                  }
                />
                <Route
                  path="reports"
                  element={
                    <Suspense fallback={<RouteSkeleton />}>
                      <AnalyticsPage />
                    </Suspense>
                  }
                />
                <Route path="team" element={<TeamPage />} />
                <Route path="security" element={<SecurityPage />} />
                <Route path="settings" element={<SettingsPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
