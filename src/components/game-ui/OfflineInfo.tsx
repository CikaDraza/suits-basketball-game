import { deviceHelp } from '../../pwa/install';
import { useEffect } from 'react';
import { checkOffline, useOfflineStatus } from '../../pwa/register';
import { previousLaunch } from '../../pwa/launch';

const labels = {
  checking: 'Checking offline support…',
  unsupported: 'Offline play is unavailable here.',
  active: 'Checking game files…',
  missing: 'Game files are missing from this device.',
  saving: 'Saving game files…',
  ready: 'Ready offline',
  reload: 'Close all SUITS windows and reopen to finish updating.',
  error: 'Offline check failed. Check your connection and available storage.',
};
export function OfflineInfo() {
  const status = useOfflineStatus();
  useEffect(() => {
    checkOffline();
  }, []);
  const previous = previousLaunch();
  const controlled =
    typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
  return (
    <section className="offline-info">
      <strong role="status">{labels[status]}</strong>
      {status === 'missing' && (
        <div>
          <button type="button" className="text-button" onClick={() => checkOffline(true)}>
            SAVE FOR OFFLINE PLAY
          </button>
          <small>May use mobile data.</small>
        </div>
      )}
      {status === 'error' && (
        <button
          type="button"
          className="text-button"
          onClick={() => (controlled ? checkOffline() : location.reload())}
        >
          RETRY
        </button>
      )}
      <details>
        <summary>Startup &amp; device help</summary>
        <p>Service worker {controlled ? 'active on this page' : 'not controlling this page'}.</p>
        {previous && <p>Previous launch · {previous}</p>}
        <p>
          Missing an install option? Try a regular tab.{' '}
          {deviceHelp(typeof navigator === 'undefined' ? '' : navigator.userAgent)} Your device or
          administrator may restrict installation.
        </p>
      </details>
    </section>
  );
}
