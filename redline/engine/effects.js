// Built-in card effects. A card lists effects in its "effects" array, e.g.
//   { "type": "cool", "amount": 1 }
// Every effect runs when the card is revealed, before the car moves.
// Mods can add new effect types with api.effect(name, fn) — see MODDING.md.
//
// Signature: (game, { player, turn, card, def, params }) => void

export const builtinEffects = {
  /** Add raw speed. */
  speed(game, { turn, params }) {
    turn.cardSpeed += params.amount ?? 0;
  },

  /** Raise this turn's cooling allowance. */
  cool(game, { turn, params }) {
    turn.cool += params.amount ?? 1;
  },

  /** Take Smoke from the engine into the discard pile (a cost). */
  smoke(game, { player, params }) {
    game.gainSmoke(player, params.amount ?? 1);
  },

  /** Flip cards off the deck until one of `kind` (default throttle) appears, and add its value. */
  reveal(game, { player, turn, params }) {
    const times = params.count ?? 1;
    for (let i = 0; i < times; i++) {
      const found = game.revealUntil(player, turn, (d) => d.kind === (params.kind || 'throttle'));
      if (found) turn.cardSpeed += (game.cards[found.id].value || 0) * (params.multiplier ?? 1);
    }
  },

  /** Extra spaces when drafting this turn. */
  draftBonus(game, { turn, params }) {
    turn.draftBonus += params.amount ?? 1;
  },

  /** Change the speed used for corner checks only (negative = braking). */
  cornerSpeed(game, { turn, params }) {
    turn.cornerSpeedMod += params.amount ?? 0;
  },

  /** Draw extra cards straight into hand. */
  draw(game, { player, params }) {
    for (let i = 0; i < (params.amount ?? 1); i++) {
      const c = game.draw(player);
      if (c) player.hand.push(c);
    }
  },
};
