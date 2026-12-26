/**
 * A plain HTML/CSS ring over the canvas, in the style of the sideline countdown, so it shows
 * even while WebGL is still compiling. The court is drawn behind it as soon as it is built.
 */
export function SceneLoader() {
  return (
    <div className="scene-loader" role="status" aria-live="polite">
      <div className="scene-loader__ring" aria-hidden="true">
        <svg viewBox="0 0 100 100">
          <circle className="scene-loader__track" cx="50" cy="50" r="44" />
          <circle className="scene-loader__arcs" cx="50" cy="50" r="44" pathLength="300" />
        </svg>
      </div>
      <p className="scene-loader__text">The game is about to start…</p>
    </div>
  );
}
