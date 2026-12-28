import type { World } from '@dimforge/rapier3d-compat';
import type { RapierRigidBody } from '@react-three/rapier';
import type { GameConfig } from '../data/gameConfig';
import { syncBallCollision } from '../physics/ballCollision';
import type { DuelState } from './runtime';
import type { PlayerSlot, PhysicalInboundPass } from './types';
import {
  crossesDefenderReach,
  isOnCourt,
  planInboundPass,
  sweptDistanceSquared,
  type PassCall,
  type PassCourt,
  type PassPoint,
} from './tacticalPass';

interface InboundPassOptions {
  runtime: DuelState;
  bodies: { players: (RapierRigidBody | null)[]; ball: RapierRigidBody | null };
  config: GameConfig;
  court: PassCourt;
  source: PassPoint;
  getCatchTarget: (slot: PlayerSlot, call: PassCall | null) => PassPoint;
  /** The hand the receiver is showing, or showed a moment ago. */
  getPassCall?: (slot: PlayerSlot) => PassCall | null;
  /** How far the receiver gets in `seconds` doing what he does now: the throw leads him. */
  getReceiverTravel?: (slot: PlayerSlot, seconds: number) => { x: number; z: number };
  onPossession: (slot: PlayerSlot, intercepted: boolean) => void;
  onMessage: (text: string) => void;
  onOutOfBounds: () => void;
  onLaunch?: () => void;
  onDeflection?: () => void;
}

function available(mode: string): boolean {
  return mode !== 'down' && mode !== 'stun' && mode !== 'dunk';
}

/** Owns physical inbound flights. No per-frame React state and no position/homing writes. */
export function createInboundPassController(options: InboundPassOptions) {
  const { runtime, bodies, config, court, getCatchTarget } = options;
  const settings = config.inbound.passing;
  const gravity = {
    x: config.physics.gravity[0],
    y: config.physics.gravity[1],
    z: config.physics.gravity[2],
  };
  const position = (slot: PlayerSlot): PassPoint =>
    bodies.players[slot]?.translation() ?? {
      x: runtime.players[slot].x,
      y: config.physics.bodyY,
      z: runtime.players[slot].z,
    };

  function deflect(contact: NonNullable<PhysicalInboundPass['contact']>) {
    const flight = runtime.inboundPass;
    if (!flight || runtime.ballState !== 'pass') return;
    flight.contact = contact;
    flight.outcome = contact === 'floor' ? 'missed' : 'deflected';
    runtime.passDeflections++;
    runtime.ballState = 'loose';
    runtime.looseTimer = config.ball.pickupDelay;
    // The contact solver already supplied the rebound velocity. Keep it intact.
    syncBallCollision(bodies.ball, runtime.ballState);
    options.onDeflection?.();
    options.onMessage(
      contact === 'backboard'
        ? 'LOB OFF THE GLASS. Scramble!'
        : contact === 'rim'
          ? 'LOB OFF THE IRON. Scramble!'
          : 'Pass broken up. Loose ball!',
    );
  }

  function launch(receiver: PlayerSlot): boolean {
    if (
      runtime.ballState === 'inbound' &&
      runtime.inboundOwner === receiver &&
      runtime.inboundStage === 'position'
    ) {
      options.onMessage('Hold it — positioning first.');
      return false;
    }
    if (
      runtime.ballState !== 'inbound' ||
      runtime.inboundStage !== 'pass' ||
      runtime.inboundOwner !== receiver ||
      !available(runtime.players[receiver].mode)
    )
      return false;
    const ball = bodies.ball;
    if (!ball) return false;
    const defender = (1 - receiver) as PlayerSlot;
    const receiverPosition = position(receiver);
    const defenderPosition = position(defender);
    // A hand shown out over the sideline falls back to the chest.
    let call = options.getPassCall?.(receiver) ?? null;
    let hands = getCatchTarget(receiver, call);
    if (call && !isOnCourt(hands, court)) {
      call = null;
      hands = getCatchTarget(receiver, null);
    }
    // Run up to a line, his hands reach out over it: the ball meets them on this side.
    const planTo = (travel: { x: number; z: number }) =>
      planInboundPass(
        options.source,
        { ...receiverPosition, x: receiverPosition.x + travel.x, z: receiverPosition.z + travel.z },
        travel.x === 0 && travel.z === 0
          ? hands
          : {
              ...hands,
              x: Math.min(court.maxX, Math.max(court.minX, hands.x + travel.x)),
              z: Math.min(court.maxZ, Math.max(court.minZ, hands.z + travel.z)),
            },
        defenderPosition,
        config.player[runtime.players[defender].legend].height,
        gravity,
        court,
        settings,
        call,
      );
    let plan = planTo({ x: 0, z: 0 });
    // A running receiver is thrown to where his hands will be when the ball gets there, not
    // to where they were: the flight time and his travel settle together in a few rounds.
    for (let round = 0; plan && options.getReceiverTravel && round < settings.leadRounds; round++) {
      const led = planTo(options.getReceiverTravel(receiver, plan.duration));
      if (!led) break;
      plan = led;
    }
    if (!plan) {
      options.onMessage('Get both feet and your hands on the court before the pass.');
      return false;
    }
    runtime.inboundPass = {
      ...plan,
      receiver,
      elapsed: 0,
      previousBall: { ...plan.source },
      previousReceiver: hands,
      previousDefender: defenderPosition,
      lastVelocity: { ...plan.velocity },
      enteredCourt: false,
      outcome: 'flying',
      contact: null,
    };
    runtime.ballState = 'pass';
    runtime.players[receiver].passCall = null;
    runtime.owner = -1;
    runtime.lastTouch = receiver;
    runtime.passes++;
    if (plan.type === 'lob') runtime.lobPasses++;
    else runtime.chestPasses++;
    // Set body mode before the launch impulse: a kinematic -> dynamic switch
    // invalidates any velocity written while it was still kinematic.
    syncBallCollision(ball, runtime.ballState);
    ball.setTranslation(plan.source, true);
    ball.setGravityScale(1, true);
    ball.setLinvel(plan.velocity, true);
    options.onLaunch?.();
    options.onMessage(
      plan.call === 'up' && !plan.risky
        ? 'OVER THE TOP. Hands up.'
        : plan.call === 'left' || plan.call === 'right'
          ? plan.overSpotGuard
            ? `BIG LOB to the ${plan.call} hand. Meet it.`
            : `TO THE ${plan.call.toUpperCase()} HAND. Meet it.`
          : plan.type === 'chest'
            ? 'CHEST PASS. Meet the ball.'
            : plan.risky
              ? 'TIGHT TO THE GLASS. Risky lob!'
              : plan.overSpotGuard
                ? 'BIG LOB over the top. Go get it.'
                : 'LOB PASS. Go get it.',
    );
    return true;
  }

  function afterPhysicsStep(world: World): void {
    const flight = runtime.inboundPass;
    const ball = bodies.ball;
    if (!flight || !ball || runtime.ballState !== 'pass') return;
    const dt = world.timestep;
    flight.elapsed += dt;
    const current = ball.translation();
    const velocity = ball.linvel();
    runtime.ball = { ...current };

    // Read contacts immediately after each physics step. React's collision callback
    // may arrive after several substeps, once a fast ball has already bounced away.
    let contact: PhysicalInboundPass['contact'] = null;
    const collider = ball.collider(0);
    world.contactPairsWith(collider, (other) => {
      world.contactPair(collider, other, (manifold) => {
        if (manifold.numContacts() === 0) return;
        const data = other.parent()?.userData;
        if (!data || typeof data !== 'object' || !('kind' in data)) return;
        if (data.kind === 'floor') contact = 'floor';
        if (data.kind === 'hoop') {
          contact =
            'part' in data && data.part === 'backboard'
              ? 'backboard'
              : 'part' in data && data.part === 'rim'
                ? 'rim'
                : 'structure';
        }
      });
    });
    const deltaVelocity = Math.hypot(
      velocity.x - flight.lastVelocity.x - gravity.x * dt,
      velocity.y - flight.lastVelocity.y - gravity.y * dt,
      velocity.z - flight.lastVelocity.z - gravity.z * dt,
    );
    if (contact || deltaVelocity > settings.deflectionVelocityDelta) {
      deflect(contact ?? 'structure');
      return;
    }

    const defender = (1 - flight.receiver) as PlayerSlot;
    const guard = runtime.players[defender];
    const defenderPosition = position(defender);
    const hands = getCatchTarget(flight.receiver, flight.call);
    // The imaginary inbounder throws over and around the defense from up high. Only near
    // the receiver, where the ball comes down to his hands, can a defender take it: one at
    // his side, or one who read the hand he showed and got there first.
    const nearReceiver =
      Math.min(
        Math.hypot(current.x - hands.x, current.z - hands.z),
        Math.hypot(current.x - flight.target.x, current.z - flight.target.z),
      ) <= settings.interceptZone;
    // A lob over a defender at the ball goes up over his head: only its way down is contested.
    const overHead = flight.overSpotGuard && velocity.y > 0;
    if (
      nearReceiver &&
      !overHead &&
      guard.prevR &&
      guard.interceptUntil >= runtime.time &&
      available(guard.mode) &&
      crossesDefenderReach(
        flight.previousBall,
        current,
        flight.previousDefender,
        defenderPosition,
        settings.interceptMinHeight,
        config.player[guard.legend].height + settings.interceptReachAboveHead,
        settings.interceptRadius + config.ball.radius,
      )
    ) {
      flight.outcome = 'intercepted';
      options.onPossession(defender, true);
      return;
    }

    const inside = isOnCourt(current, court);
    flight.enteredCourt ||= inside;
    if (flight.enteredCourt && !inside) {
      flight.outcome = 'out';
      options.onOutOfBounds();
      return;
    }

    const receiverPosition = position(flight.receiver);
    flight.risky ||=
      flight.type === 'lob' &&
      Math.hypot(receiverPosition.x - court.basket.x, receiverPosition.z - court.basket.z) <=
        settings.deepPaintRadius;
    const relativeStart = {
      x: flight.previousBall.x - flight.previousReceiver.x,
      y: flight.previousBall.y - flight.previousReceiver.y,
      z: flight.previousBall.z - flight.previousReceiver.z,
    };
    const relativeEnd = { x: current.x - hands.x, y: current.y - hands.y, z: current.z - hands.z };
    if (
      !flight.risky &&
      inside &&
      flight.elapsed >= settings.minFlightTime &&
      available(runtime.players[flight.receiver].mode) &&
      sweptDistanceSquared(relativeStart, relativeEnd, { x: 0, y: 0, z: 0 }) <=
        settings.catchRadius ** 2
    ) {
      flight.outcome = 'caught';
      options.onPossession(flight.receiver, false);
      return;
    }
    if (flight.elapsed > flight.duration + settings.catchGrace) {
      flight.outcome = 'missed';
      runtime.ballState = 'loose';
      runtime.looseTimer = config.ball.pickupDelay;
      // a missed catch can leave the ball inside the receiver's capsule: start it clear
      syncBallCollision(ball, runtime.ballState, {
        players: bodies.players,
        halfHeight: config.physics.halfHeight,
        radius: config.physics.radius,
        ballRadius: config.ball.radius,
      });
      options.onMessage('Pass missed. Scramble for it!');
    }
    flight.previousBall = { ...current };
    flight.previousReceiver = hands;
    flight.previousDefender = defenderPosition;
    flight.lastVelocity = { ...velocity };
  }
  return { launch, afterPhysicsStep };
}
