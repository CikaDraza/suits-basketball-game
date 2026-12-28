import { installApp, useInstallRoute, type InstallRoute } from '../../pwa/install';

const HOW: Record<NonNullable<InstallRoute>, string> = {
  prompt: 'Add the game to your home screen.',
  mac: 'In Safari, look for File → Add to Dock.',
  ios: 'In Safari, tap Share → Add to Home Screen. Turn on Open as Web App if shown.',
  firefox: 'Firefox ⋮ → More → Add app to Home screen. Older versions may show Install.',
  samsung: 'Samsung Internet ☰ → Add page to → Home screen, or use the install icon if shown.',
  chrome: 'Chrome ⋮ → Add to Home screen → Install, if available.',
  edge: 'In Edge, open the menu and look for Add to phone or Install.',
  embedded: 'Open this page in your regular browser to check installation options.',
  menu: 'Look for Install or Add to Home screen in your browser menu. You can also play here.',
};

export function InstallCard({
  route,
  onInstall,
}: {
  readonly route: InstallRoute;
  readonly onInstall: () => void;
}) {
  if (!route) return null;
  return (
    <div className="install-banner" onPointerDown={(e) => e.stopPropagation()}>
      <img src="icon-maskable-512.png?v=suits-s-dot-1" alt="" />
      <span>
        <strong>{route === 'prompt' ? 'INSTALL SUITS.' : 'SUITS. · HOME SCREEN'}</strong>
        <small>{HOW[route]}</small>
      </span>
      {route === 'prompt' && (
        <button type="button" onClick={onInstall}>
          INSTALL
        </button>
      )}
    </div>
  );
}

export function InstallBanner() {
  const route = useInstallRoute();
  return <InstallCard route={route} onInstall={() => void installApp()} />;
}
