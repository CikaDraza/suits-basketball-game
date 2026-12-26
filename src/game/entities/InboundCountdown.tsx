import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { Group } from 'three';
import { level } from '../data/gameConfig';
import { duel } from './Duel';

const RING_COLOR = '#ee5948';
/** Radians per second: one slow turn every ~7 s. */
const SPIN_SPEED = 0.9;
const ARCS = 3;
const ARC_LENGTH = (Math.PI * 2) / ARCS - 0.7;
const RING_INNER = 0.3;
const RING_OUTER = 0.4;

/**
 * Sideline throw-in marker: a slowly turning ring on the parquet around the parked ball
 * and a countdown above it. POSITIONING counts 5 → 0, then PASS_WINDOW counts 5 → 0.
 * Updated imperatively every frame (no React re-render).
 */
export function InboundCountdown() {
  const group = useRef<Group>(null);
  const spinner = useRef<Group>(null);
  const box = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const num = useRef<HTMLElement>(null);
  const last = useRef('');
  const visible = useRef(false);

  useFrame((_, dt) => {
    const on = duel.ballState === 'inbound';
    if (!box.current || !label.current || !num.current) return;
    if (on !== visible.current) {
      visible.current = on;
      if (group.current) group.current.visible = on;
      box.current.style.display = on ? 'flex' : 'none';
    }
    if (!on) {
      last.current = '';
      return;
    }
    if (spinner.current)
      spinner.current.rotation.y =
        (spinner.current.rotation.y + Math.min(dt, 0.1) * SPIN_SPEED) % (Math.PI * 2);
    const pass = duel.inboundStage === 'pass';
    const n = String(Math.max(0, Math.ceil(duel.inboundClock)));
    const who = duel.inboundOwner === 0 ? 'YOU' : 'CPU';
    const key = `${pass}|${n}|${who}`;
    if (key === last.current) return;
    last.current = key;
    box.current.className = 'inbound-countdown ' + (pass ? 'is-pass' : 'is-position');
    label.current.textContent = pass ? `${who} · PASS IN` : 'POSITION';
    num.current.textContent = n;
  });

  const { x, z } = level.inbound;
  return (
    <>
      <group ref={group} position={[x, 0.012, z]} visible={false} name="inbound-ring">
        {/* the track: a faint full ring the arcs turn along */}
        <mesh rotation-x={-Math.PI / 2}>
          <ringGeometry args={[RING_INNER, RING_OUTER, 48]} />
          <meshBasicMaterial color={RING_COLOR} transparent opacity={0.22} depthWrite={false} />
        </mesh>
        <group ref={spinner} name="inbound-spinner">
          {Array.from({ length: ARCS }, (_, arc) => (
            <mesh key={arc} rotation-x={-Math.PI / 2} position-y={0.001}>
              <ringGeometry
                args={[RING_INNER, RING_OUTER, 16, 1, (arc * Math.PI * 2) / ARCS, ARC_LENGTH]}
              />
              <meshBasicMaterial color={RING_COLOR} transparent opacity={0.9} depthWrite={false} />
            </mesh>
          ))}
        </group>
      </group>
      {/* above the ball that waits on the floor */}
      <Html position={[x, 0.85, z]} center zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
        <div ref={box} className="inbound-countdown is-position" style={{ display: 'none' }}>
          <span ref={label}>POSITION</span>
          <b ref={num}>5</b>
        </div>
      </Html>
    </>
  );
}
