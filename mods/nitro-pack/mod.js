// Example custom card effect. Any card can use it with
//   "effects": [{ "type": "doubleOrNothing", "threshold": 3 }]

export default function register(api) {
  api.effect('doubleOrNothing', (game, { player, turn, params }) => {
    const card = game.draw(player);
    if (!card) return;
    turn.revealed.push(card.id);
    const def = game.cards[card.id];
    if (def.kind === 'throttle' && (def.value || 0) >= (params.threshold ?? 3)) {
      turn.cardSpeed += def.value * 2;
      game.logMsg(`🎲 ${player.name} flips ${def.name}: double! +${def.value * 2}`);
    } else {
      game.gainSmoke(player, 1);
      game.logMsg(`🎲 ${player.name} flips ${def.name}: nothing (+1 Smoke).`);
    }
    player.discard.push(card);
  });
}
