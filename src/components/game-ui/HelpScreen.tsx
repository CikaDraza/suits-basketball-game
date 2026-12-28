import { config } from '../../game/data/gameConfig';

const helpSections = [
  {
    title: '01 / OWN THE PAINT',
    description:
      'Joystick, WASD or arrows to move. Q / L1-LB or touch L1 / △ toggles stance. F / Triangle-Y makes a small jump. Jump can also be assigned to a touch face button in Controls. Push toward the hoop to back down. Left/right + Q while posting spins toward the rim.',
  },
  {
    title: '02 / CASH THE SHOT',
    description:
      'Hold □ / R / Space to raise the ball. Release when the marker is GREEN at forehead level; let go before the green and it is only a shot fake. Close to the rim? It becomes a heavy dunk. Shaq also shoots on a held right stick: toward the rim the jump shot, left or right a hook with that hand, away from the rim a floater in the paint or a dribble and two steps back from outside it. Dribbling on a held sprint (R1 / RB), □ or the right stick held toward the rim takes two steps: a layup in the paint, the jump shot from outside it. Away from the rim it is a floater: a one-hand running floater if the stick began to hold outside the paint. On a held or locked sprint, the stick held left or right of the rim takes the two steps that way along the baseline, even from the post with your back to the rim, and he turns to face the rim for the shot. Layups go up on a lower arc. Triple quick taps smash the ball into your rival.',
  },
  {
    title: '03 / DIRTY DEFENSE',
    description:
      'Hold □ / R to contest. The right stick (RS on touch) controls defensive arms. Hold forward next to your rival to keep pushing with one forearm. Farther away, or against a shot, forward raises both arms. Two quick forward flicks shove with both arms. Hold back to brace with one forearm. Return to neutral between flicks. Q or touch L1 toggles low stance. Hold ○ / B or V to set for a charge. Double-tap the same control to flop backward. Mash Q, R or flick the stick to get up faster.',
  },
  {
    title: '04 / KNOW WHEN TO REST',
    description:
      'Moving and pushing drain energy. Stop to catch your breath. An empty tank means no sprint and no jump until you catch your breath; you still walk, shoot and use your hands as always. Move near a loose ball to recover it.',
  },
  {
    title: `05 / NO FOULS. FIRST TO ${config.score.winTarget}.`,
    description:
      'One point in close, two beyond the arc. The scorer keeps possession. Every start and restart uses the left sideline. Out of bounds awards the opponent of the last player to touch the ball. Q / L1-LB seals; Cross / A / E passes in the inbound window.',
  },
  {
    title: '06 / LOCAL DUEL',
    description:
      'Left stick moves. The right stick follows the body through the camera: ball side gives two quick bounces, opposite side crosses over, forward chains three quick crossovers, back crosses behind the back. Two quick back flicks chain three behind-back transfers. Return to neutral between flicks; a stick held on is a shot. Z/C select hands on keyboard. Change bindings in timeout → Controls. A second active controller takes over CPU.',
  },
];

export function HelpScreen({ onBack }: { onBack: () => void }) {
  return (
    <div className="full-panel help-panel">
      <span className="eyebrow">THE EMPLOYEE HANDBOOK</span>
      <h2>
        HOW TO
        <br />
        BRAWL<span>.</span>
      </h2>
      <div className="help-list">
        {helpSections.map((section) => (
          <section key={section.title}>
            <b>{section.title}</b>
            <p>{section.description}</p>
          </section>
        ))}
      </div>
      <button type="button" className="game-btn game-btn--primary" onClick={onBack}>
        GOT IT ↗
      </button>
    </div>
  );
}
