import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { useDrivingLock } from '../app/moving';
import { storageStatus } from '../app/persistence';
import { useStore } from '../app/store';
import { Loading } from '../components/EmptyState';
import { BottomBar } from './BottomBar';
import { DrivingView } from './DrivingView';
import { SideMenu } from './SideMenu';
import { TopBar } from './TopBar';

export function AppLayout() {
  const locked = useDrivingLock();
  const { failed } = useStore(storageStatus);
  if (locked) return <DrivingView />;
  return (
    <div className="min-h-screen md:flex">
      <SideMenu />
      <div className="min-w-0 flex-1">
        <TopBar />
        <main className="mx-auto max-w-[1600px] px-4 pb-24 pt-4 md:px-6 md:pb-10">
          {failed && (
            <p className="notice bad mb-gap" role="alert">
              Saving on this device failed ({failed}), so parts of a drive may be missing. Free some space, then reopen the app.
            </p>
          )}
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <BottomBar />
    </div>
  );
}
