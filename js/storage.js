// The only file that touches localStorage (Architecture 5.4)
const KEY = 'drillion.v1';
const SCHEMA = 1;

const fresh = () => ({ schema: SCHEMA, playerId: null, history: {}, settings: { reducedMotion: false } });

let data = null; // kept in memory too, so the game works when storage does not

function load() {
  if (data) return data;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved?.schema === SCHEMA) data = saved;
  } catch { /* unavailable or damaged: start fresh */ }
  data ||= fresh();
  return data;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch { /* progress just won't be remembered */ }
}

export function getPlayerId() {
  const state = load();
  if (!state.playerId) {
    state.playerId = crypto.randomUUID();
    save();
  }
  return state.playerId;
}