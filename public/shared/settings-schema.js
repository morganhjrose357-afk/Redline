// Quick lobby settings. Each entry maps a form field onto a rules path.
// An empty field means "use whatever the mods say". The host can still
// override anything else with the Advanced JSON box.
//
// To expose a new rule in the lobby form, add a line here. Nothing else.

export const SETTINGS_SCHEMA = [
  { group: 'Race', key: 'laps', label: 'Laps', type: 'number', path: 'laps', min: 1, max: 20, help: 'Blank = the track’s default.' },
  { group: 'Race', key: 'planTimer', label: 'Plan timer (sec)', type: 'number', path: 'timers.plan', min: 0, max: 600, help: '0 = no timer. When it runs out, autopilot picks for you.' },
  { group: 'Race', key: 'reactTimer', label: 'Turn timer (sec)', type: 'number', path: 'timers.react', min: 0, max: 600, help: 'Time for boost / cool / draft / discard. 0 = no timer.' },
  { group: 'Race', key: 'endWhen', label: 'Race ends', type: 'select', path: 'finish.endWhen', options: [['allFinished', 'When everyone finishes'], ['firstFinisherRound', 'End of the round the leader finishes']] },
  { group: 'Race', key: 'tiebreak', label: 'Same-round finishers', type: 'select', path: 'finish.tiebreak', options: [['distance', 'Ranked by distance past the line'], ['order', 'Ranked by order of crossing']] },

  { group: 'Planning', key: 'lockMode', label: 'Card lock-in', type: 'select', path: 'planning.lockMode', options: [['instant', 'Locks as soon as enough cards are placed'], ['confirm', 'Press Confirm to lock'], ['untilAll', 'Can change until everyone is ready'], ['untilFirstMove', 'Can change until the first car moves']] },
  { group: 'Planning', key: 'graceSeconds', label: 'Grace before first car moves (sec)', type: 'number', path: 'planning.graceSeconds', min: 0, max: 30, help: 'Only for “until the first car moves”.' },
  { group: 'Cars', key: 'handSize', label: 'Hand size', type: 'number', path: 'handSize', min: 3, max: 12 },
  { group: 'Cars', key: 'engineSmoke', label: 'Starting Smoke in engine', type: 'number', path: 'engineSmoke', min: 0, max: 30 },
  { group: 'Cars', key: 'startGear', label: 'Starting gear', type: 'number', path: 'startGear', min: 1, max: 9 },
  { group: 'Cars', key: 'freeShift', label: 'Free gear shift (gears)', type: 'number', path: 'shifting.freeShift', min: 0, max: 9 },
  { group: 'Cars', key: 'maxShift', label: 'Max gear shift (gears)', type: 'number', path: 'shifting.maxShift', min: 1, max: 9 },
  { group: 'Cars', key: 'smokePerExtraGear', label: 'Smoke per extra gear shifted', type: 'number', path: 'shifting.smokePerExtraGear', min: 0, max: 9 },

  { group: 'Corners', key: 'smokePerExcess', label: 'Smoke per 1 over the limit', type: 'number', path: 'corners.smokePerExcess', min: 0, max: 5, step: 0.5 },
  { group: 'Corners', key: 'failPay', label: 'Can’t pay: dump what you have', type: 'bool', path: 'overspeedFail.payWhatYouCan' },
  { group: 'Corners', key: 'failMoveBack', label: 'Can’t pay: car goes', type: 'select', path: 'overspeedFail.moveBack', options: [['beforeCorner', 'Back to just before the corner'], ['turnStart', 'Back to where it started the turn'], ['none', 'Nowhere (stays put)']] },
  { group: 'Corners', key: 'failExtraBack', label: 'Can’t pay: extra spaces back', type: 'number', path: 'overspeedFail.extraSpacesBack', min: 0, max: 20 },
  { group: 'Corners', key: 'failShaken', label: 'Can’t pay: penalty cards per gear', type: 'gearlist', path: 'overspeedFail.shakenCards', help: 'Comma list for gears 1,2,3,4… e.g. 1,1,2,2' },
  { group: 'Corners', key: 'failShakenTo', label: 'Penalty cards go to', type: 'select', path: 'overspeedFail.shakenTo', options: [['hand', 'Hand'], ['discard', 'Discard pile'], ['deck', 'Shuffled into deck']] },
  { group: 'Corners', key: 'failResetGear', label: 'Can’t pay: drop to gear', type: 'number', path: 'overspeedFail.resetGear', min: 0, max: 9, help: '0 = keep current gear.' },
  { group: 'Corners', key: 'failSkip', label: 'Can’t pay: rounds sat out', type: 'number', path: 'overspeedFail.skipTurns', min: 0, max: 10 },
  { group: 'Corners', key: 'failRetire', label: 'Can’t pay: car is out of the race', type: 'bool', path: 'overspeedFail.retire' },

  { group: 'Tactics', key: 'boostEnabled', label: 'Boost allowed', type: 'bool', path: 'boost.enabled' },
  { group: 'Tactics', key: 'boostCost', label: 'Boost Smoke cost', type: 'number', path: 'boost.smokeCost', min: 0, max: 9 },
  { group: 'Tactics', key: 'boostMax', label: 'Boosts per turn', type: 'number', path: 'boost.maxPerTurn', min: 0, max: 9 },
  { group: 'Tactics', key: 'draftEnabled', label: 'Drafting allowed', type: 'bool', path: 'draft.enabled' },
  { group: 'Tactics', key: 'draftDistance', label: 'Draft distance', type: 'number', path: 'draft.distance', min: 0, max: 9 },
  { group: 'Tactics', key: 'draftRange', label: 'Draft range (spaces ahead)', type: 'number', path: 'draft.range', min: 0, max: 5 },
  { group: 'Tactics', key: 'underdogEnabled', label: 'Last-place bonus', type: 'bool', path: 'underdog.enabled' },
  { group: 'Tactics', key: 'underdogMode', label: 'Last-place bonus is', type: 'select', path: 'underdog.mode', options: [['choice', 'Optional: the player turns it on or off'], ['auto', 'Automatic: always applied']] },
  { group: 'Tactics', key: 'underdogMove', label: 'Last-place +speed', type: 'number', path: 'underdog.bonusMove', min: 0, max: 9 },
  { group: 'Tactics', key: 'underdogCool', label: 'Last-place +cool', type: 'number', path: 'underdog.bonusCool', min: 0, max: 9 },
];

export function readPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function writePath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys[keys.length - 1]] = value;
}

export function gearListToObj(text) {
  const out = {};
  String(text)
    .split(',')
    .map((s) => s.trim())
    .forEach((s, i) => {
      if (s !== '' && !Number.isNaN(Number(s))) out[i + 1] = Number(s);
    });
  return out;
}

export function objToGearList(obj) {
  if (!obj) return '';
  const keys = Object.keys(obj).filter((k) => /^\d+$/.test(k)).map(Number);
  if (!keys.length) return '';
  const max = Math.max(...keys);
  return Array.from({ length: max }, (_, i) => obj[i + 1] ?? '').join(',');
}

/** Turn the lobby's quick values into a rules patch. */
export function quickToOverrides(quick = {}) {
  const out = {};
  for (const f of SETTINGS_SCHEMA) {
    const v = quick[f.key];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'number') {
      const n = Number(v);
      if (!Number.isNaN(n)) writePath(out, f.path, n);
    } else if (f.type === 'bool') writePath(out, f.path, v === true || v === 'true');
    else if (f.type === 'gearlist') writePath(out, f.path, gearListToObj(v));
    else writePath(out, f.path, v);
  }
  return out;
}

/** Format an effective rule value for a placeholder. */
export function displayDefault(f, rules) {
  const v = readPath(rules, f.path);
  if (f.type === 'gearlist') return objToGearList(v);
  if (f.type === 'bool') return !!v;
  if (v == null) return f.key === 'laps' ? 'track default' : '';
  return String(v);
}
