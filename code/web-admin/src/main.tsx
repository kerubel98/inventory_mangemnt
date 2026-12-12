import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App.tsx';
import { ComponentErrorBoundary } from './components/ui/ErrorBoundary.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ComponentErrorBoundary componentName="EIMPS Merchant Admin">
      <App />
    </ComponentErrorBoundary>
  </StrictMode>
);
