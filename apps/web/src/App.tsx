// Tiny hash router, strategy first: #/dashboard (also the empty hash), #/mr, #/mr/:id, #/mr/pending, #/mr/vision-review, #/mr/sim, #/mr/sim/:id,
// #/vr, #/vr/:id[?tab=pending], #/vr/pending, #/ib, #/ib/:id, #/settings, #/login. The old flat
// addresses (#/runs, #/pending, ...) are rewritten to #/mr/... (see routes.ts). Auth = a token in
// sessionStorage; without one every page (except login) redirects to #/login.
import { useEffect } from 'react';
import type { ComponentProps, ReactNode } from 'react';

import { useT } from './i18n';
import { useHashRoute, requireAuth } from './components/hooks';
import type { Route } from './components/hooks';
import { Layout } from './components/Layout';
import type { NavSection } from './components/Layout';
import { LoginPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { RunsListPage } from './pages/RunsList';
import { RunDetailPage } from './pages/RunDetail';
import { VrRunsPage } from './pages/VrRuns';
import { VrRunPage } from './pages/VrRun';
import { VrPendingPage } from './pages/VrPending';
import { IbRunsPage } from './pages/IbRuns';
import { IbRunPage } from './pages/IbRun';
import { PendingPage } from './pages/Pending';
import { NotAvailablePage } from './pages/NotAvailable';
import { VisionReviewPage } from './pages/VisionReview';
import { SimPage } from './pages/Sim';
import { SimRunPage } from './pages/SimRun';
import { SettingsPage } from './pages/Settings';

interface Placed {
  node: ReactNode;
  nav: ComponentProps<typeof Layout>['active'];
  section?: NavSection;
}

function pageFor(route: Route): Placed {
  switch (route.page) {
    case 'dashboard':
      return { node: <DashboardPage />, nav: 'dashboard' };
    case 'runs':
      return { node: <RunsListPage />, nav: 'mr', section: 'runs' };
    case 'run':
      return {
        node: (
          <RunDetailPage
            key={`${route.id}:${route.tab ?? ''}:${route.notice ?? ''}`}
            id={route.id}
            initialTab={route.tab}
            highlightNoticeId={route.notice}
          />
        ),
        nav: 'mr',
        section: 'runs',
      };
    case 'vrRuns':
      return { node: <VrRunsPage />, nav: 'vr', section: 'runs' };
    case 'vrRun':
      return {
        node: <VrRunPage key={`${route.id}:${route.tab ?? ''}`} id={route.id} initialTab={route.tab} />,
        nav: 'vr',
        section: 'runs',
      };
    case 'ibRuns':
      return { node: <IbRunsPage />, nav: 'ib', section: 'runs' };
    case 'ibRun':
      return { node: <IbRunPage key={route.id} id={route.id} />, nav: 'ib', section: 'runs' };
    case 'pending':
      return { node: <PendingPage />, nav: 'mr', section: 'pending' };
    case 'visionReview':
      return { node: <VisionReviewPage />, nav: 'mr', section: 'visionReview' };
    case 'sim':
      return { node: <SimPage />, nav: 'mr', section: 'sim' };
    case 'simRun':
      return { node: <SimRunPage id={route.id} />, nav: 'mr', section: 'sim' };
    case 'unavailable':
      return {
        node: <NotAvailablePage strategy={route.strategy} section={route.section} />,
        nav: route.strategy,
        section: route.section,
      };
    case 'settings':
      return { node: <SettingsPage />, nav: 'settings' };
    case 'vrPending':
      return { node: <VrPendingPage />, nav: 'vr', section: 'pending' };
    default:
      return { node: <NotFound />, nav: 'dashboard' };
  }
}

function NotFound() {
  const t = useT();
  return (
    <div className="py-10 text-center text-sm text-muted-foreground">
      {t('routeNotFound')}
      <a href="#/dashboard" className="ml-2 text-primary underline">
        {t('navDashboard')}
      </a>
    </div>
  );
}

export function App() {
  const route = useHashRoute();
  const needsAuth = requireAuth(route);

  useEffect(() => {
    if (needsAuth) window.location.hash = '#/login';
  }, [needsAuth]);

  if (route.page === 'login') return <LoginPage />;
  if (needsAuth) return null;

  const { node, nav, section } = pageFor(route);
  return (
    <Layout active={nav} section={section}>
      {node}
    </Layout>
  );
}
