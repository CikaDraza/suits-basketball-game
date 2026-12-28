import {
  installApp,
  installRoute,
  isIOS,
  runningInstalled,
  useInstallOffer,
  type InstallRoute,
} from '../../pwa/install';

const HOW: Record<NonNullable<InstallRoute>, string> = {
  prompt: 'Home screen, fullscreen, plays offline.',
  ios: 'Tap Share, then Add to Home Screen.',
  menu: 'Browser menu ⋮, then Install app.',
};

/** The banner as `route` has it: a button where the browser offers, the way to it elsewhere. */
export function InstallCard({
  route,
  onInstall,
}: {
  readonly route: InstallRoute;
  readonly onInstall: () => void;
}) {
  if (!route) return null;
  return (
    <div className="install-banner">
      <img src="icon-maskable-512.png?v=suits-s-dot-1" alt="" />
      <span>
        <strong>INSTALL SUITS.</strong>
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

/** Puts the game on the phone's home screen; gone once it runs from there. */
export function InstallBanner() {
  const offered = useInstallOffer();
  const route = installRoute({ offered, installed: runningInstalled(), ios: isIOS() });
  return <InstallCard route={route} onInstall={() => void installApp()} />;
}
