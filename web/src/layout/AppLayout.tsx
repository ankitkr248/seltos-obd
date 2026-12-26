import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { useDrivingLock } from '../app/moving';
import { Loading } from '../components/EmptyState';
import { BottomBar } from './BottomBar';
import { DrivingView } from './DrivingView';
import { SideMenu } from './SideMenu';
import { TopBar } from './TopBar';

export function AppLayout() {
  const locked = useDrivingLock();
  if (locked) return <DrivingView />;
  return (
    <div className="min-h-screen md:flex">
      <SideMenu />
      <div className="min-w-0 flex-1">
        <TopBar />
        <main className="mx-auto max-w-[1600px] px-4 pb-24 pt-4 md:px-6 md:pb-10">
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <BottomBar />
    </div>
  );
}
