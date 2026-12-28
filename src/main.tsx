import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { runningInstalled, watchInstallOffer } from './pwa/install';
import { registerServiceWorker } from './pwa/register';
import { markLaunch } from './pwa/launch';
import { lockLandscape } from './game/input/orientation';
import './index.css';

// The system font paints the launch screen even if the external font service is slow.
const fonts = document.createElement('link');
fonts.rel = 'stylesheet';
fonts.href =
  'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700;800;900&family=DM+Sans:wght@400;500;600;700&display=swap';
document.head.appendChild(fonts);
watchInstallOffer();
registerServiceWorker();
const button = document.querySelector<HTMLButtonElement>('#boot-action')!;
const status = document.getElementById('boot-state')!;
async function start() {
  button.hidden = true;
  status.textContent = 'Opening the court…';
  markLaunch('Loading game code');
  try {
    const { default: App } = await import('./App');
    markLaunch('Starting the scene');
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (error) {
    markLaunch('Game code failed');
    console.error('SUITS startup failed', error);
    status.textContent = 'Unable to load the game. Check your connection.';
    button.textContent = 'RETRY';
    button.onclick = () => location.reload();
    button.hidden = false;
  }
}

if (runningInstalled() && window.matchMedia('(pointer: coarse)').matches) {
  markLaunch('Waiting for tap');
  status.textContent = 'Play in landscape';
  button.onclick = () => {
    void lockLandscape();
    void start();
  };
  button.hidden = false;
} else void start();
