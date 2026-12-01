import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts';
import './styles/tokens.css';
import './styles/base.css';
import './styles/home.css';
import './styles/dive.css';
import './styles/drawer.css';
import './styles/review.css';
import './styles/sim.css';
import { App } from './App';
import { ErrorBoundary, installGlobalErrorHandlers } from './components/ErrorBoundary';

installGlobalErrorHandlers();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* poslední záchrana: místo bílé obrazovky hlášení s Zkusit znovu / Znovu načíst / Logy */}
    <ErrorBoundary name="app" variant="screen">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
