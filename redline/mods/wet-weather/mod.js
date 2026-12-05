// Example scripted mod: changing weather.
// Shows how to: keep mod state, change corner limits, tweak a turn,
// and show a banner to every player.

export default function register(api) {
  const cfg = (game) => game.rules.weather;
  const wet = (game) => game.modState.weather === 'wet';

  function announce(game) {
    game.setNotice('weather', wet(game) ? '🌧 Wet track: corner limits −1, draft −1' : '☀ Dry track');
  }

  api.on('raceStart', (game) => {
    game.modState.weather = game.random() < cfg(game).startWetChance ? 'wet' : 'dry';
    announce(game);
  });

  api.on('roundStart', (game) => {
    if (game.round > 1 && game.random() < cfg(game).changeChance) {
      game.modState.weather = wet(game) ? 'dry' : 'wet';
      game.logMsg(wet(game) ? '🌧 Rain starts falling!' : '☀ The track is drying out.', 'big');
      announce(game);
    }
  });

  // cornerLimit is used for both the real check and the on-screen badges.
  // Keep it free of side effects.
  api.on('cornerLimit', (game, corner, info) => {
    if (wet(game)) info.limit = Math.max(0, info.limit - cfg(game).wetCornerPenalty);
  });

  api.on('beforeMove', (game, player, turn) => {
    if (wet(game)) turn.draftBonus -= cfg(game).wetDraftPenalty;
  });
}
