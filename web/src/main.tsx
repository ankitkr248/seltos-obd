import '@fontsource-variable/inter';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Start collecting live history before any page opens.
import './app/liveHistory';
import './app/moving';
import { startRecorder } from './app/app';
import { AppRoutes } from './app/routes';
import './styles.css';

startRecorder();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppRoutes />
  </StrictMode>,
);
