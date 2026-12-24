import { useEffect, useState } from 'react';
import { motionAudit } from '../diagnostics/motionAudit';
import { stickWords, type StickReading } from '../diagnostics/stickDirections';
import type { SkillVector } from '../input/skillGesture';

const RADIUS = 46;
/** How long the last recognized RS flick stays drawn, in simulation seconds. */
const FLICK_TRAIL = 1;
const point = (direction: SkillVector, length: number) =>
  `${(direction.x * length).toFixed(2)} ${(-direction.z * length).toFixed(2)}`;

function Arrow({ direction, className }: { direction: SkillVector; className: string }) {
  const x = direction.x * RADIUS,
    y = -direction.z * RADIUS;
  const angle = (Math.atan2(y, x) * 180) / Math.PI;
  return (
    <g className={className}>
      <line x1="0" y1="0" x2={x} y2={y} />
      <path d="M0 0 L-12 -6 L-12 6 Z" transform={`translate(${x} ${y}) rotate(${angle})`} />
    </g>
  );
}

/** The 90° zone that counts as "forward"; back, left and right are the other quarters. */
function BodyZone({ forward: { x, z } }: { forward: SkillVector }) {
  const edge = Math.SQRT1_2;
  const from = point({ x: (x - z) * edge, z: (x + z) * edge }, RADIUS);
  const to = point({ x: (x + z) * edge, z: (z - x) * edge }, RADIUS);
  return <path className="stick-body" d={`M0 0 L${from} A${RADIUS} ${RADIUS} 0 0 1 ${to} Z`} />;
}

function Dial({
  name,
  reading,
  flick,
}: {
  name: 'LS' | 'RS';
  reading: StickReading | null;
  flick?: SkillVector;
}) {
  const [direction, side] = stickWords(reading);
  return (
    <figure data-testid={`stick-${name.toLowerCase()}`}>
      <svg viewBox="-56 -56 112 112" role="img" aria-label={`${name} direction`}>
        <circle r={RADIUS} className="stick-rim" />
        {reading && (
          <>
            <BodyZone forward={reading.bodyForward} />
            <circle r={RADIUS * reading.threshold} className="stick-threshold" />
            {reading.opponent && (
              <circle
                r="7"
                cx={reading.opponent.x * RADIUS}
                cy={-reading.opponent.z * RADIUS}
                className="stick-opponent"
              />
            )}
            {flick && <Arrow direction={flick} className="stick-flick" />}
            {reading.magnitude > 0.01 && <Arrow direction={reading} className="stick-input" />}
          </>
        )}
      </svg>
      <figcaption>
        <b>{name}</b> {direction}
        {side && <span>, {side}</span>}
      </figcaption>
    </figure>
  );
}

/** Live LS and RS directions against the body and the opponent. Reads diagnostics only. */
export function StickDials({ slot }: { slot: 0 | 1 }) {
  const [{ left, right, flick, time }, setSticks] = useState(() => motionAudit.sticks(slot));
  useEffect(() => {
    const update = () => setSticks(motionAudit.sticks(slot));
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [slot]);
  return (
    <section className="stick-dials" aria-label="Stick directions">
      <div>
        <Dial name="LS" reading={left} />
        <Dial
          name="RS"
          reading={right}
          flick={flick && time - flick.at < FLICK_TRAIL ? flick.vector : undefined}
        />
      </div>
      <p className="stick-legend">
        <span className="stick-input">stick</span>
        <span className="stick-body">body forward</span>
        <span className="stick-opponent">opponent</span>
      </p>
      <p data-testid="stick-flick">
        RS flick: {flick?.action ?? 'none'}
        {flick && flick.interval !== null && ` · ${flick.interval.toFixed(2)} s after previous`}
      </p>
    </section>
  );
}
