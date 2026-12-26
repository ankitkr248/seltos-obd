import { useState } from 'react';
import { sessionStore } from '../app/app';
import { useStore } from '../app/store';
import { useMoving } from './common';
import { Compatibility } from './Compatibility';
import { Connect } from './Connect';
import { Dashboard } from './Dashboard';
import { Faults } from './Faults';
import { SettingsScreen } from './Settings';
import { Trips } from './Trips';

export type Screen = 'connect' | 'compat' | 'dashboard' | 'faults' | 'trips' | 'settings';

const TABS: { id: Screen; label: string }[] = [
  { id: 'connect', label: 'Connect' },
  { id: 'compat', label: 'Compatibility' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'faults', label: 'Faults' },
  { id: 'trips', label: 'Trips' },
  { id: 'settings', label: 'Settings' },
];

const STATUS_TEXT: Record<string, string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  ready: 'Connected',
  checking: 'Checking…',
  live: 'Live',
  ignitionOff: 'Ignition off',
  recovering: 'Reconnecting…',
  lost: 'Connection lost',
};

export function App() {
  const [screen, setScreen] = useState<Screen>('connect');
  const view = useStore(sessionStore);
  const moving = useMoving();

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          Seltos OBD
          {view.simulator && <span className="badge sim">Simulator</span>}
        </div>
        <div className={`status status-${view.status}`} title={view.detail}>
          <span className="dot" />
          {STATUS_TEXT[view.status]}
          {view.readingsPerSecond !== null && view.status === 'live' && <span className="muted"> · {view.readingsPerSecond}/s</span>}
        </div>
      </header>

      <nav className="tabs" aria-label="Screens">
        {TABS.map((t) => {
          const locked = moving && t.id === 'settings';
          return (
            <button
              key={t.id}
              className={screen === t.id ? 'active' : ''}
              disabled={locked}
              title={locked ? 'Locked while moving' : undefined}
              onClick={() => setScreen(t.id)}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      <main>
        {screen === 'connect' && <Connect onConnected={() => setScreen('compat')} />}
        {screen === 'compat' && <Compatibility onOpenDashboard={() => setScreen('dashboard')} onConnect={() => setScreen('connect')} />}
        {screen === 'dashboard' && <Dashboard onCompat={() => setScreen('compat')} />}
        {screen === 'faults' && <Faults />}
        {screen === 'trips' && <Trips />}
        {screen === 'settings' && (moving ? <p className="card">Settings are locked while the car is moving.</p> : <SettingsScreen />)}
      </main>

      <footer className="foot muted">Read-only. Everything stays on this device. Set up while parked; a passenger handles the phone.</footer>
    </div>
  );
}
