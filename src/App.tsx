import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext.tsx';
import { ToastProvider } from './components/ToastProvider.tsx';
import { AppShell } from './components/AppShell.tsx';
import { LandingPage } from './pages/LandingPage.tsx';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage })),
);
const IncidentsPage = lazy(() =>
  import('./pages/IncidentsPage.tsx').then((m) => ({ default: m.IncidentsPage })),
);
const IncidentDetailPage = lazy(() =>
  import('./pages/IncidentDetailPage.tsx').then((m) => ({ default: m.IncidentDetailPage })),
);
const InvestigatorWorkspacePage = lazy(() =>
  import('./pages/InvestigatorWorkspacePage.tsx').then((m) => ({
    default: m.InvestigatorWorkspacePage,
  })),
);
const DemoPage = lazy(() =>
  import('./pages/DemoPage.tsx').then((m) => ({ default: m.DemoPage })),
);
const RunbooksPage = lazy(() =>
  import('./pages/RunbooksPage.tsx').then((m) => ({ default: m.RunbooksPage })),
);
const TeamPage = lazy(() =>
  import('./pages/TeamPage.tsx').then((m) => ({ default: m.TeamPage })),
);
const SecurityPage = lazy(() =>
  import('./pages/SecurityPage.tsx').then((m) => ({ default: m.SecurityPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })),
);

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
    <div className="min-h-screen bg-[#FAF8F4] p-6 space-y-6 animate-pulse">
      <div className="h-8 w-64 rounded-lg bg-[#E7E5E4]" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="h-64 rounded-xl bg-white border border-[#DCD7CC]" />
        <div className="h-64 rounded-xl bg-white border border-[#DCD7CC]" />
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
            <Suspense fallback={<RouteSkeleton />}>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/app" element={<AppShell />}>
                  <Route index element={<DashboardPage />} />
                  <Route path="incidents" element={<IncidentsPage />} />
                  <Route path="incidents/:id" element={<IncidentDetailPage />} />
                  <Route path="investigator" element={<InvestigatorWorkspacePage />} />
                  <Route path="investigation" element={<InvestigatorWorkspacePage />} />
                  <Route path="memory" element={<MemoryExplorerPage />} />
                  <Route path="lessons" element={<MemoryExplorerPage />} />
                  <Route path="demo" element={<DemoPage />} />
                  <Route path="runbooks" element={<RunbooksPage />} />
                  <Route path="analytics" element={<AnalyticsPage />} />
                  <Route path="reports" element={<AnalyticsPage />} />
                  <Route path="team" element={<TeamPage />} />
                  <Route path="security" element={<SecurityPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
