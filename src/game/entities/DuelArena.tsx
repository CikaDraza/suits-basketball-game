import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import {
  RigidBody,
  CapsuleCollider,
  BallCollider,
  RoundCuboidCollider,
  type RapierCollider,
  type RapierRigidBody,
  useBeforePhysicsStep,
  useAfterPhysicsStep,
} from '@react-three/rapier';
import { Mesh, Group, SRGBColorSpace } from 'three';
import { config, level } from '../data/gameConfig';
import { TEXTURE_PATHS } from '../assets/manifest';
import { isFreeMovement, isSoloPractice, useGameStore } from '../state/gameStore';
import { useHarnessStore } from '../state/harnessStore';
import { useDuelTestSeam } from '../harness/useDuelTestSeam';
import { isSimulationRunning } from '../simulation/isSimulationRunning';
import type { PlayerSlot } from '../simulation/types';
import { Character } from './Character';
import { InboundCountdown } from './InboundCountdown';
import { FootContactDebug } from './FootContactDebug';
import { duel, bodies, tickDuel, sampleDuelSkillInput, resetDuel } from './Duel';
import { afterDuelPhysicsStep } from './Duel';
import { PLAYER_COLLISION_GROUPS } from '../physics/ballCollision';
import { NO_COLLISION_GROUPS, TORSO_COLLISION_GROUPS, torsoShape } from '../physics/bodyShape';

const SPAWNS = level.spawns.map(
  (position) => [position.x, position.y, position.z] as [number, number, number],
);
const BALL_SPAWN: [number, number, number] = [
  level.spawns[0].x,
  config.ball.holdHeight,
  level.spawns[0].z,
];
const LOCKED_ROTATIONS: [boolean, boolean, boolean] = [false, false, false];
const CAPSULE_ARGS: [number, number] = [config.physics.halfHeight, config.physics.radius];
const BALL_ARGS: [number] = [config.ball.radius];
const BALL_USER_DATA = { kind: 'ball' };
const PLAYER_COLORS = ['#f1a355', '#689ab9'] as const;

function DuelPlayer({ index }: { readonly index: PlayerSlot }) {
  const legend = useGameStore((state) => state.legends[index]);
  const torso = torsoShape(legend);
  const bindBody = useCallback(
    (body: RapierRigidBody | null) => {
      bodies.players[index] = body;
    },
    [index],
  );
  const bindTorso = useCallback(
    (collider: RapierCollider | null) => {
      bodies.torsos[index] = collider;
    },
    [index],
  );
  // The held ball in front of his chest is his too: a defender cannot lean into it.
  const bindGuard = useCallback(
    (collider: RapierCollider | null) => {
      bodies.ballGuards[index] = collider;
    },
    [index],
  );

  // Rapier 2.2 does not call function refs with null when destroying a body.
  useEffect(
    () => () => {
      bodies.players[index] = null;
      bodies.torsos[index] = null;
      bodies.ballGuards[index] = null;
    },
    [index],
  );

  return (
    <RigidBody
      type="dynamic"
      ref={bindBody}
      position={SPAWNS[index]}
      colliders={false}
      enabledRotations={LOCKED_ROTATIONS}
      linearDamping={config.physics.damping}
      canSleep={false}
    >
      <CapsuleCollider
        key={legend}
        args={CAPSULE_ARGS}
        mass={config.player[legend].mass}
        friction={0}
        collisionGroups={PLAYER_COLLISION_GROUPS}
      />
      {/* After the capsule: collider 0 stays the capsule the rest of the game measures. */}
      <RoundCuboidCollider
        key={`torso-${legend}`}
        ref={bindTorso}
        args={[torso.halfX, torso.halfY, torso.halfZ, torso.round]}
        position={[0, torso.centerY, 0]}
        density={0}
        friction={0}
        collisionGroups={TORSO_COLLISION_GROUPS}
      />
      <BallCollider
        key={`guard-${legend}`}
        ref={bindGuard}
        args={BALL_ARGS}
        density={0}
        friction={0}
        collisionGroups={NO_COLLISION_GROUPS}
      />
      <Character index={index} legend={legend} />
    </RigidBody>
  );
}

function bindBall(body: RapierRigidBody | null): void {
  bodies.ball = body;
}
function bindBallMesh(mesh: Mesh | null): void {
  bodies.ballMesh = mesh;
}

function DuelBall() {
  const texture = useTexture(TEXTURE_PATHS.basketball);
  useEffect(
    () => () => {
      bodies.ball = null;
      bodies.ballMesh = null;
    },
    [],
  );

  useLayoutEffect(() => {
    if (texture.colorSpace !== SRGBColorSpace) {
      texture.colorSpace = SRGBColorSpace;
      texture.needsUpdate = true;
    }
  }, [texture]);

  return (
    <RigidBody
      ref={bindBall}
      colliders={false}
      userData={BALL_USER_DATA}
      position={BALL_SPAWN}
      ccd
      restitution={config.physics.ballRestitution}
      friction={0.4}
    >
      <BallCollider args={BALL_ARGS} sensor />
      <mesh ref={bindBallMesh}>
        <sphereGeometry args={[config.ball.radius, 20, 12]} />
        <meshStandardMaterial map={texture} color="#ffb171" roughness={0.78} />
      </mesh>
    </RigidBody>
  );
}

export function DuelArena() {
  const movement = useGameStore((s) => isFreeMovement(s.session));
  const solo = useGameStore((s) => isSoloPractice(s.session));
  const revision = useGameStore((s) => s.revision);
  const rings = useRef<Group>(null);
  const burst = useRef<Mesh>(null);
  useDuelTestSeam();
  // Child Rapier effects create/remove bodies before session initialization.
  useEffect(() => {
    if (duel.revision !== revision) resetDuel(useHarnessStore.getState().seed);
  }, [revision]);
  useFrame(sampleDuelSkillInput, -110);
  useBeforePhysicsStep(() => tickDuel(1 / config.physics.timestep));
  useAfterPhysicsStep(afterDuelPhysicsStep);

  useFrame(() => {
    if (!isSimulationRunning()) return;

    if (rings.current) {
      for (let index = 0; index < rings.current.children.length; index++) {
        const player = duel.players[index];
        rings.current.children[index].position.set(player.x, 0.024, player.z);
      }
    }

    if (burst.current) {
      const progress = (duel.time - duel.event.t) / config.effects.impactDuration;
      burst.current.visible = progress >= 0 && progress < 1;
      if (burst.current.visible) {
        burst.current.position.set(duel.event.x, 0.07, duel.event.z);
        burst.current.scale.setScalar((0.6 + progress * 2) * duel.event.size);
      }
    }
  });

  return (
    <>
      <DuelPlayer index={0} />
      {!movement && !solo && <DuelPlayer index={1} />}
      {!movement && <DuelBall />}
      <group ref={rings}>
        {PLAYER_COLORS.slice(0, movement || solo ? 1 : 2).map((color) => (
          <mesh key={color} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.68, 0.73, 32]} />
            <meshBasicMaterial color={color} transparent opacity={0.85} depthWrite={false} />
          </mesh>
        ))}
      </group>
      {!movement && !solo && <InboundCountdown />}
      <FootContactDebug />
      <mesh ref={burst} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <ringGeometry args={[0.4, 0.44, 24]} />
        <meshBasicMaterial color="#ffd697" transparent opacity={0.8} depthWrite={false} />
      </mesh>
    </>
  );
}
