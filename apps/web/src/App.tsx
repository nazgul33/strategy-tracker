// Tiny hash router, strategy first: #/dashboard (also the empty hash), #/mr, #/mr/:id[?tab=orders|pending|fills|history|notifications, the last with &notice=:n], #/mr/pending, #/mr/vision-review, #/mr/sim, #/mr/sim/:id,
// #/vr, #/vr/:id[?tab=pending], #/vr/pending, #/vr/vision-review, #/ib, #/ib/:id[?tab=pending], #/ib/pending, #/ib/vision-review, #/ib/sim, #/ib/sim?again=:id, #/ib/sim/:id, #/settings (also #/settings/vision, /telegram, /market, /accounts), #/login. An address that
// is not a page, the old flat ones (#/runs, ...) included, is replaced by #/dashboard (see
// useHashRoute). Auth = a token in sessionStorage; without one every page (except login) redirects
// to #/login. A render error in a page is caught under the menu (PageErrorBoundary), which stays; the next address clears it.
import { useEffect } from 'react';
import type { ComponentProps, ReactNode } from 'react';

import { useHashRoute, requireAuth } from './components/hooks';
import type { PageRoute } from './routes';
import { Layout } from './components/Layout';
import { PageErrorBoundary } from './components/PageErrorBoundary';
import type { NavSection } from './components/Layout';
import { LoginPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { MrRunsPage } from './pages/MrRuns';
import { MrRunPage } from './pages/MrRun';
import { VrRunsPage } from './pages/VrRuns';
import { VrRunPage } from './pages/VrRun';
import { VrPendingPage } from './pages/VrPending';
import { IbRunsPage } from './pages/IbRuns';
import { IbRunPage } from './pages/IbRun';
import { IbPendingPage } from './pages/IbPending';
import { IbSimPage } from './pages/IbSim';
import { IbSimRunPage } from './pages/IbSimRun';
import { MrPendingPage } from './pages/MrPending';
import { NotAvailablePage } from './pages/NotAvailable';
import { VisionReviewPage } from './pages/VisionReview';
import { MrSimPage } from './pages/MrSim';
import { MrSimRunPage } from './pages/MrSimRun';
import { SettingsPage } from './pages/Settings';
import { VISION_REVIEW_OF } from './visionreviewsources';

interface Placed {
  node: ReactNode;
  nav: ComponentProps<typeof Layout>['active'];
  section?: NavSection;
}

function pageFor(route: Exclude<PageRoute, { page: 'login' }>): Placed {
  switch (route.page) {
    case 'dashboard':
      return { node: <DashboardPage />, nav: 'dashboard' };
    case 'mrRuns':
      return { node: <MrRunsPage />, nav: 'mr', section: 'runs' };
    case 'mrRun':
      return {
        node: (
          // Keyed by the run alone: a change of tab or notice must not remount the page.
          <MrRunPage key={route.id} id={route.id} tab={route.tab} highlightNoticeId={route.notice} />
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
      return {
        node: <IbRunPage key={`${route.id}:${route.tab ?? ''}`} id={route.id} initialTab={route.tab} />,
        nav: 'ib',
        section: 'runs',
      };
    case 'mrPending':
      return { node: <MrPendingPage />, nav: 'mr', section: 'pending' };
    case 'visionReview':
      return {
        node: <VisionReviewPage key={route.strategy} {...VISION_REVIEW_OF[route.strategy]} />,
        nav: route.strategy,
        section: 'visionReview',
      };
    case 'mrSim':
      return { node: <MrSimPage />, nav: 'mr', section: 'sim' };
    case 'mrSimRun':
      return { node: <MrSimRunPage id={route.id} />, nav: 'mr', section: 'sim' };
    case 'ibSim':
      return { node: <IbSimPage key={route.again ?? ''} again={route.again} />, nav: 'ib', section: 'sim' };
    case 'ibSimRun':
      return { node: <IbSimRunPage key={route.id} id={route.id} />, nav: 'ib', section: 'sim' };
    case 'unavailable':
      return {
        node: <NotAvailablePage strategy={route.strategy} section={route.section} />,
        nav: route.strategy,
        section: route.section,
      };
    case 'settings':
      return { node: <SettingsPage section={route.section} />, nav: 'settings' };
    case 'vrPending':
      return { node: <VrPendingPage />, nav: 'vr', section: 'pending' };
    case 'ibPending':
      return { node: <IbPendingPage />, nav: 'ib', section: 'pending' };
  }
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
      <PageErrorBoundary resetOn={route}>{node}</PageErrorBoundary>
    </Layout>
  );
}
