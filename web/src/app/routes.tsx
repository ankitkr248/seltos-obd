// One address per page, e.g. #/fuel/mileage, so pages can be bookmarked and Back works.
// Hash addresses keep working on GitHub Pages, which cannot rewrite unknown paths to index.html.
import { lazy } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '../layout/AppLayout';
import { ALL_ITEMS, HOME_PATH } from './menu';

const ConnectPage = lazy(() => import('../pages/system/ConnectPage'));
const MorePage = lazy(() => import('../pages/system/MorePage'));
const ReportPage = lazy(() => import('../pages/system/ReportPage'));

export function AppRoutes() {
  return (
    <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to={HOME_PATH} replace />} />
          {ALL_ITEMS.map((i) => (
            <Route key={i.path} path={i.path} element={<i.page />} />
          ))}
          <Route path="/connect" element={<ConnectPage />} />
          <Route path="/more" element={<MorePage />} />
          <Route path="/report" element={<ReportPage />} />
          <Route path="*" element={<Navigate to={HOME_PATH} replace />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
