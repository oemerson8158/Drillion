// ================= SETTINGS =================
const POINTS = { pebble: 10, copper: 15, iron: 30, gold: 60, diamond: 85, mythic: 100 };
const TIER_MINIMUMS = { pebble: 3, copper: 4, iron: 6, gold: 6, diamond: 5, mythic: 3 };
const MIN_ANSWERS = 30;
const MAX_INPUT = 80;
const CATEGORIES = ['Animals', 'Geography', 'Science', 'History', 'Food', 'Sports', 'Entertainment',
  'Technology', 'Nature', 'General Knowledge', 'Literature', 'Mathematics'];
const QUESTIONS_PER_DAY = 7;
const QUESTION_MS = 25_000;
const MAX_GUESSES = 10;                // the tenth wrong guess closes the question
const GRACE_MS = 1_500;                // extra time allowed for network delay
const FINISH_WINDOW_MS = 30 * 60_000;  // yesterday's run can be finished this long after reset
const CACHE_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ================= HELPERS =================
class HttpError extends Error {
  constructor(status, error, message, extra = {}) {
    super(message);
    this.status = status;
    this.body = { error, message, ...extra };
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const utcDate = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

const isDate = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s)) && utcDate(Date.parse(s)) === s;

const isText = (s) => typeof s === 'string' && s.trim() !== '';

async function readBody(request) {
  try {
    const body = await request.json();
    if (body && typeof body === 'object') return body;
  } catch { /* handled below */ }
  throw new HttpError(400, 'bad_json', 'The request body must be JSON.');
}

// ================= CORS =================
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, ''));
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Player-Id',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

// ================= CONTENT =================
const dayCache = new Map(); // date -> { day, loadedAt }

async function loadDay(env, date) {
  const hit = dayCache.get(date);
  if (hit && Date.now() - hit.loadedAt < CACHE_MS) return hit.day;
  const day = await env.QUESTIONS.get(`day:${date}`, 'json');
  if (!day) return null; // misses are not cached, so a late publish shows up at once
  if (dayCache.size >= 3) dayCache.clear();
  dayCache.set(date, { day, loadedAt: Date.now() });
  return day;
}

async function requireDay(env, date) {
  const day = await loadDay(env, date);
  if (!day) throw new HttpError(404, 'no_content', 'The mine is closed today.');
  return day;
}

// ================= MATCHER (pure) =================
export function normalize(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/&/g, ' and ')
    .replace(/[\p{Pd}]/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');
}

const squash = (s) => s.replace(/ /g, '');

const allowedEdits = (length) => (length < 5 ? 0 : length <= 8 ? 1 : 2);

// Damerau-Levenshtein (adjacent swaps count as one edit)
function distance(a, b) {
  let prev2 = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, prev2[j - 2] + 1);
      }
      row[j] = d;
    }
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

// Which letters a word uses, as bits. Words within n edits differ in at most 2n bits.
const letterMask = (s) => {
  let mask = 0;
  for (let i = 0; i < s.length; i++) mask |= 1 << (s.charCodeAt(i) & 31);
  return mask;
};

function tooManyBits(x, limit) {
  let n = 0;
  for (; x && n <= limit; n++) x &= x - 1;
  return n > limit;
}

// Normalized once per question, then reused
const cache = new WeakMap();
function prepare(question) {
  let data = cache.get(question);
  if (!data) {
    const names = [];
    for (const answer of question.answers) {
      for (const raw of [answer.name, ...(answer.aliases || [])]) {
        const norm = normalize(raw);
        if (norm) names.push({ norm, tight: squash(norm), answer });
      }
    }
    data = { names, reject: new Set((question.reject || []).map(normalize)) };
    cache.set(question, data);
  }
  return data;
}

const pluralForms = (s) => {
  const forms = [s + 's', s + 'es'];
  if (s.endsWith('s')) forms.push(s.slice(0, -1));
  if (s.endsWith('es')) forms.push(s.slice(0, -2));
  return forms;
};

export function matchAnswer(question, text) {
  const miss = (how) => ({ valid: false, answer: null, rarity: null, how });
  const input = normalize(text);
  if (!input) return miss('empty');

  const { names, reject } = prepare(question);
  if (reject.has(input)) return miss('reject');

  const tight = squash(input);
  const plurals = pluralForms(tight);
  const steps = [
    ['exact', (n) => n.norm === input],
    ['spaces', (n) => n.tight === tight],
    ['plural', (n) => plurals.includes(n.tight)],
  ];

  const decide = (found, how) => {
    const answers = [...new Set(found.map((n) => n.answer))];
    if (answers.length !== 1) return miss('ambiguous');
    return { valid: true, answer: answers[0].name, rarity: answers[0].rarity, how };
  };

  for (const [how, test] of steps) {
    const found = names.filter(test);
    if (found.length) return decide(found, how);
  }

  let best = Infinity;
  let closest = [];
  for (const n of names) {
    const limit = allowedEdits(n.norm.length);
    if (!limit || Math.abs(n.norm.length - input.length) > limit) continue;
    const d = distance(input, n.norm);
    if (d > limit || d > best) continue;
    if (d < best) { best = d; closest = []; }
    closest.push(n);
  }
  return closest.length ? decide(closest, 'spelling') : miss('none');
}

// ================= PLAYER ROUTES =================
function requirePlayer(request) {
  const id = request.headers.get('X-Player-Id') || '';
  if (!UUID.test(id)) throw new HttpError(400, 'bad_player', 'Missing or invalid player ID.');
  return id.toLowerCase();
}

function requireDate(date) {
  if (!isDate(date)) throw new HttpError(400, 'bad_date', 'Send a date as YYYY-MM-DD.');
}

// Play is allowed for today, or for a run from yesterday just after reset
function requireOpenDate(date, run, now) {
  const today = utcDate(now);
  if (date === today) return;
  const finishing = run && date === utcDate(now - DAY_MS) && now - Date.parse(today) < FINISH_WINDOW_MS;
  if (!finishing) throw new HttpError(409, 'wrong_date', 'That drill is not open.');
}

function puzzleNumber(env, date) {
  if (!isDate(env.LAUNCH_DATE)) return null;
  return Math.round((Date.parse(date) - Date.parse(env.LAUNCH_DATE)) / DAY_MS) + 1;
}

const getRun = (env, player, date) =>
  env.DB.prepare('SELECT * FROM runs WHERE player_id = ? AND date = ?').bind(player, date).first();

const getAnswer = (env, player, date, index) =>
  env.DB.prepare('SELECT * FROM answers WHERE player_id = ? AND date = ? AND q_index = ?')
    .bind(player, date, index).first();

const publicResult = (row) => ({
  index: row.q_index,
  submitted: row.submitted,
  outcome: row.outcome,
  answer: row.answer,
  rarity: row.rarity,
  points: row.points,
});

const countMisses = async (env, player, date, index) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM misses WHERE player_id = ? AND date = ? AND q_index = ?')
    .bind(player, date, index).first()).n;

// Keeps one wrong guess. A repeat, an 11th guess or a finished question adds nothing.
async function saveMiss(env, run, guess, now) {
  const { player_id: player, date, current_q: index } = run;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO misses (player_id, date, q_index, guess, created_at)
     SELECT ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM runs WHERE player_id = ? AND date = ? AND current_q = ?)
       AND (SELECT COUNT(*) FROM misses WHERE player_id = ? AND date = ? AND q_index = ?) < ?`,
  ).bind(player, date, index, guess, now, player, date, index, player, date, index, MAX_GUESSES).run();
}

// The result of a question that closes without a new answer
async function closedResult(env, run) {
  const last = await env.DB.prepare(
    `SELECT guess FROM misses WHERE player_id = ? AND date = ? AND q_index = ?
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(run.player_id, run.date, run.current_q).first();
  return last ? { submitted: last.guess, outcome: 'invalid' } : { outcome: 'timeout' };
}

// Stores one result and advances the run, in one transaction.
// Both statements do nothing if the run has already moved past this question.
// A valid answer is also refused once the guesses are used up, even if requests race.
async function saveResult(env, run, result, now) {
  const { player_id: player, date, current_q: index } = run;
  const { submitted = null, outcome, answer = null, rarity = null } = result;
  const points = outcome === 'valid' ? POINTS[rarity] : 0;
  const limit = outcome === 'valid' ? MAX_GUESSES : MAX_GUESSES + 1;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO answers
         (player_id, date, q_index, submitted, outcome, answer, rarity, points, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM runs WHERE player_id = ? AND date = ? AND current_q = ?)
         AND (SELECT COUNT(*) FROM misses WHERE player_id = ? AND date = ? AND q_index = ?) < ?`,
    ).bind(player, date, index, submitted, outcome, answer, rarity, points, now,
      player, date, index, player, date, index, limit),
    env.DB.prepare(
      `UPDATE runs SET
         score = (SELECT COALESCE(SUM(points), 0) FROM answers WHERE player_id = ? AND date = ?),
         current_q = current_q + 1,
         q_started_at = NULL,
         completed_at = CASE WHEN current_q + 1 >= ? THEN ? ELSE NULL END
       WHERE player_id = ? AND date = ? AND current_q = ?
         AND EXISTS (SELECT 1 FROM answers WHERE player_id = ? AND date = ? AND q_index = ?)`,
    ).bind(player, date, QUESTIONS_PER_DAY, now, player, date, index, player, date, index),
  ]);
  return getAnswer(env, player, date, index);
}

const isExpired = (run, now) =>
  run.q_started_at !== null && now > run.q_started_at + QUESTION_MS + GRACE_MS;

async function apiToday(request, env) {
  const player = requirePlayer(request);
  const date = utcDate();
  await requireDay(env, date);
  const run = await getRun(env, player, date);
  let status = 'new';
  if (run) status = run.completed_at === null ? 'in_progress' : 'complete';
  return json({
    date,
    number: puzzleNumber(env, date),
    status,
    score: run?.score ?? 0,
    serverNow: Date.now(),
    nextResetAt: Date.parse(date) + DAY_MS,
  });
}

async function apiQuestion(request, env) {
  const now = Date.now();
  const player = requirePlayer(request);
  const { date } = await readBody(request);
  requireDate(date);

  let run = await getRun(env, player, date);
  requireOpenDate(date, run, now);
  const day = await requireDay(env, date); // before creating a run, so no attempt is used up
  if (!run) {
    await env.DB.prepare('INSERT OR IGNORE INTO runs (player_id, date, created_at) VALUES (?, ?, ?)')
      .bind(player, date, now).run();
    run = await getRun(env, player, date);
  }

  let timeout = null;
  if (run.completed_at === null && isExpired(run, now)) {
    timeout = publicResult(await saveResult(env, run, await closedResult(env, run), now));
    run = await getRun(env, player, date);
  }

  if (run.completed_at === null && run.q_started_at === null) {
    // Only fills an empty start time, so asking again never resets the clock
    await env.DB.prepare(
      `UPDATE runs SET q_started_at = ?
       WHERE player_id = ? AND date = ? AND q_started_at IS NULL AND completed_at IS NULL`,
    ).bind(Date.now(), player, date).run();
    run = await getRun(env, player, date);
  }

  if (run.completed_at !== null) {
    return json({ complete: true, date, score: run.score, timeout, serverNow: Date.now() });
  }

  // Pick fields one by one: answers and reject must never leave the server
  const question = day.questions[run.current_q];
  return json({
    complete: false,
    date,
    index: run.current_q,
    category: question.category,
    prompt: question.prompt,
    rule: question.rule ?? null,
    deadline: run.q_started_at + QUESTION_MS,
    serverNow: Date.now(),
    score: run.score,
    timeout,
  });
}

async function apiAnswer(request, env) {
  const now = Date.now(); // arrival time decides whether the answer is late
  const player = requirePlayer(request);
  const body = await readBody(request);
  const { date, index } = body;
  const final = body.final === true; // the countdown ended: close the question
  const answer = final && body.answer === undefined ? '' : body.answer;
  requireDate(date);
  if (!Number.isInteger(index) || index < 0 || index >= QUESTIONS_PER_DAY) {
    throw new HttpError(400, 'bad_index', 'Unknown question number.');
  }
  if (typeof answer !== 'string' || answer.length > MAX_INPUT || (!final && !normalize(answer))) {
    throw new HttpError(400, 'bad_answer', `Answers must be 1 to ${MAX_INPUT} characters.`);
  }

  const reply = async (row) => {
    const run = await getRun(env, player, date);
    return json({ ...publicResult(row), score: run.score, completed: run.completed_at !== null });
  };

  const stored = await getAnswer(env, player, date, index);
  if (stored) return reply(stored);

  const run = await getRun(env, player, date);
  requireOpenDate(date, run, now);
  if (!run || run.current_q !== index || run.q_started_at === null) {
    throw new HttpError(409, 'out_of_order', 'That question is not open.');
  }

  const submitted = answer.trim();
  const guess = normalize(submitted);
  // Late, or the countdown ended with an empty box
  if (isExpired(run, now) || !guess) {
    return reply(await saveResult(env, run, await closedResult(env, run), now));
  }

  const day = await requireDay(env, date);
  const match = matchAnswer(day.questions[index], submitted);
  if (match.valid) {
    const row = await saveResult(env, run,
      { submitted, outcome: 'valid', answer: match.answer, rarity: match.rarity }, now);
    if (row) return reply(row);
    // No row means the guesses were already used up
  } else {
    await saveMiss(env, run, guess, now);
    const finished = await getAnswer(env, player, date, index);
    if (finished) return reply(finished);
    const used = await countMisses(env, player, date, index);
    if (!final && used < MAX_GUESSES) {
      return json({
        accepted: false,
        index,
        guessesLeft: MAX_GUESSES - used,
        score: run.score,
        completed: false,
      });
    }
  }
  return reply(await saveResult(env, run, { submitted, outcome: 'invalid' }, now));
}

async function apiResult(request, env) {
  const player = requirePlayer(request);
  const date = new URL(request.url).searchParams.get('date');
  requireDate(date);
  const run = await getRun(env, player, date);
  if (!run || run.completed_at === null) {
    throw new HttpError(404, 'no_result', 'No completed drill for that date.');
  }
  const day = await loadDay(env, date);
  const { results: rows } = await env.DB.prepare(
    'SELECT * FROM answers WHERE player_id = ? AND date = ? ORDER BY q_index',
  ).bind(player, date).all();
  return json({
    date,
    number: puzzleNumber(env, date),
    score: run.score,
    completedAt: run.completed_at,
    results: rows.map((row) => ({
      category: day?.questions[row.q_index]?.category ?? null,
      prompt: day?.questions[row.q_index]?.prompt ?? null,
      ...publicResult(row),
    })),
  });
}

// ================= VALIDATOR =================
function validateQuestion(q, where, errors, warnings) {
  const at = `${where} ${q?.id ?? '(no id)'}`;
  if (!q || typeof q !== 'object') { errors.push(`${at}: not a question object.`); return; }
  for (const field of ['id', 'category', 'prompt']) {
    if (!isText(q[field])) errors.push(`${at}: missing "${field}".`);
  }
  if (isText(q.category) && !CATEGORIES.includes(q.category)) {
    errors.push(`${at}: unknown category "${q.category}".`);
  }
  if (q.reject !== undefined && !(Array.isArray(q.reject) && q.reject.every(isText))) {
    errors.push(`${at}: "reject" must be a list of text.`);
    return;
  }
  if (!Array.isArray(q.answers)) { errors.push(`${at}: missing "answers".`); return; }

  const owners = new Map(); // squashed name -> answer index
  const counts = {};
  const names = [];
  q.answers.forEach((a, i) => {
    if (!isText(a?.name)) { errors.push(`${at}: answer ${i + 1} has no name.`); return; }
    if (!Object.hasOwn(POINTS, a.rarity)) errors.push(`${at}: "${a.name}" has unknown rarity "${a.rarity}".`);
    else counts[a.rarity] = (counts[a.rarity] || 0) + 1;
    if (a.aliases !== undefined && !(Array.isArray(a.aliases) && a.aliases.every(isText))) {
      errors.push(`${at}: "${a.name}" aliases must be a list of text.`);
      return;
    }
    for (const raw of [a.name, ...(a.aliases || [])]) {
      const norm = normalize(raw);
      if (!norm) { errors.push(`${at}: "${raw}" is empty after normalizing.`); continue; }
      const key = squash(norm);
      if (owners.has(key) && owners.get(key) !== i) {
        errors.push(`${at}: "${raw}" belongs to two answers.`);
      }
      owners.set(key, i);
      names.push({ raw, norm, i, mask: letterMask(norm) });
    }
  });

  for (const r of q.reject || []) {
    if (owners.has(squash(normalize(r)))) errors.push(`${at}: "${r}" is both accepted and rejected.`);
  }
  if (q.answers.length < MIN_ANSWERS) {
    errors.push(`${at}: ${q.answers.length} answers, needs at least ${MIN_ANSWERS}.`);
  }
  for (const [tier, min] of Object.entries(TIER_MINIMUMS)) {
    if ((counts[tier] || 0) < min) errors.push(`${at}: ${tier} has ${counts[tier] || 0}, needs ${min}.`);
  }

  if (!warnings) return; // publishing skips this slow part
  for (let x = 0; x < names.length; x++) {
    for (let y = x + 1; y < names.length; y++) {
      const a = names[x], b = names[y];
      if (a.i === b.i) continue;
      const limit = allowedEdits(Math.max(a.norm.length, b.norm.length));
      if (!limit || Math.abs(a.norm.length - b.norm.length) > limit) continue;
      if (tooManyBits(a.mask ^ b.mask, 2 * limit)) continue;
      if (distance(a.norm, b.norm) <= limit) {
        warnings.push(`${at}: "${a.raw}" and "${b.raw}" are very similar.`);
      }
    }
  }
}

export function validateDays(days, withWarnings = true) {
  const errors = [];
  const warnings = withWarnings ? [] : null;
  if (!Array.isArray(days) || !days.length) return { errors: ['No days were sent.'], warnings };

  const usedOn = new Map();
  const dates = new Set();
  for (const day of days) {
    const date = day?.date;
    if (!isDate(date)) errors.push(`"${date}" is not a YYYY-MM-DD date.`);
    if (dates.has(date)) errors.push(`${date}: the date appears twice.`);
    dates.add(date);

    const questions = Array.isArray(day?.questions) ? day.questions : [];
    if (questions.length !== 7) errors.push(`${date}: ${questions.length} questions, needs 7.`);
    if (new Set(questions.map((q) => q?.category)).size !== 7) {
      errors.push(`${date}: needs seven different categories.`);
    }
    for (const q of questions) {
      if (isText(q?.id)) {
        if (usedOn.has(q.id)) errors.push(`${q.id} is used twice (${usedOn.get(q.id)} and ${date}).`);
        usedOn.set(q.id, date);
      }
      validateQuestion(q, date, errors, warnings);
    }
  }
  return { errors, warnings };
}

// ================= ADMIN ROUTES =================
async function requireAdmin(request, env) {
  const given = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const hash = async (s) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [a, b] = await Promise.all([hash(given), hash(env.ADMIN_KEY || '')]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  if (!env.ADMIN_KEY || diff !== 0) throw new HttpError(401, 'unauthorized', 'Wrong or missing admin key.');
}

async function adminValidate(request) {
  const { days } = await readBody(request);
  return json(validateDays(days));
}

async function adminPublish(request, env) {
  const { days, force } = await readBody(request);
  const { errors } = validateDays(days, false);
  if (errors.length) {
    throw new HttpError(400, 'invalid_content', 'Nothing was published.', { errors });
  }
  const today = utcDate();
  const locked = days.filter((d) => d.date <= today).map((d) => d.date);
  if (locked.length && force !== true) {
    throw new HttpError(409, 'needs_force',
      `Nothing was published. ${locked.join(', ')} is today or earlier (UTC). Tick Force to publish.`);
  }
  for (const d of days) {
    await env.QUESTIONS.put(`day:${d.date}`, JSON.stringify({ date: d.date, questions: d.questions }));
    dayCache.delete(d.date);
  }
  return json({ published: days.map((d) => d.date) });
}

async function adminMatch(request) {
  const { question, text } = await readBody(request);
  if (!Array.isArray(question?.answers) || !question.answers.every((a) => isText(a?.name))) {
    throw new HttpError(400, 'bad_question', 'Send a question with named answers.');
  }
  if (!isText(text) || text.length > MAX_INPUT) {
    throw new HttpError(400, 'bad_text', `Text must be 1 to ${MAX_INPUT} characters.`);
  }
  return json({ normalized: normalize(text), ...matchAnswer(question, text) });
}

async function adminCoverage(env) {
  const today = utcDate();
  const last = utcDate(Date.now() + 59 * 86400000);
  const { keys } = await env.QUESTIONS.list({ prefix: 'day:' });
  const dates = keys.map((k) => k.name.slice(4)).filter((d) => d >= today && d <= last);
  return json({ today, dates });
}

// ================= ROUTER =================
async function route(request, env) {
  const { pathname } = new URL(request.url);
  const key = `${request.method} ${pathname}`;
  if (key === 'GET /api/today') return apiToday(request, env);
  if (key === 'POST /api/question') return apiQuestion(request, env);
  if (key === 'POST /api/answer') return apiAnswer(request, env);
  if (key === 'GET /api/result') return apiResult(request, env);
  if (pathname.startsWith('/admin/')) {
    await requireAdmin(request, env);
    if (key === 'POST /admin/validate') return adminValidate(request);
    if (key === 'POST /admin/publish') return adminPublish(request, env);
    if (key === 'POST /admin/match') return adminMatch(request);
    if (key === 'GET /admin/coverage') return adminCoverage(env);
  }
  throw new HttpError(404, 'not_found', 'No such route.');
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let response;
    try {
      response = await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) response = json(err.body, err.status);
      else {
        console.error(err);
        response = json({ error: 'server_error', message: 'Something went wrong.' }, 500);
      }
    }
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
};