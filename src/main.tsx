import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { watchInstallOffer } from './pwa/install';
import { registerServiceWorker } from './pwa/register';
import './index.css';

watchInstallOffer();
registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
