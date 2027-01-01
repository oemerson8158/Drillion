// Gameplay, timer and feedback (Architecture 9.2, 9.3, 15)
import { getQuestion, sendAnswer } from '../api.js';
import { depthText, el, tierLabel } from './format.js';

const QUESTION_MS = 25000;     // for the bar only; the server sets the real deadline
const FEEDBACK_MS = 3000;
const NEXT_GUARD_MS = 600;     // stops a double Enter from skipping feedback

const $ = (id) => document.getElementById(id);

let hooks;
let date;
let score;
let question = null;
let state = 'idle'; // loading | open | sending | feedback | idle
let completed = false;
let canAdvance = false;
let remaining = () => 0;
let ticker;
let delays = [];

const later = (fn, ms) => delays.push(setTimeout(fn, ms));
const hasText = (text) => /[\p{L}\p{N}&]/u.test(text);

function clearTimers() {
  clearInterval(ticker);
  delays.forEach(clearTimeout);
  delays = [];
}

// Counts down from the server's figure. Two clocks, taking whichever has moved more,
// so the time stays right after the phone sleeps or the device clock is set back.
function setClock(ms) {
  const wall = Date.now();
  const steady = performance.now();
  remaining = () => ms - Math.max(Date.now() - wall, performance.now() - steady);
}

function tick() {
  const ms = Math.max(0, remaining());
  $('game-seconds').textContent = Math.ceil(ms / 1000);
  $('game-bar').style.width = `${Math.min(100, (ms / QUESTION_MS) * 100)}%`;
  $('game-timer').classList.toggle('warning', ms <= 5000);
  // Time's up: send whatever is typed, even nothing, and let the server decide
  if (ms === 0 && state === 'open') submit(true);
}

function startTicker() {
  clearInterval(ticker);
  ticker = setInterval(tick, 100);
  tick();
}

function lock(locked) {
  $('game-input').readOnly = locked;
  $('game-submit').disabled = locked;
}

function showScore() {
  $('game-score').textContent = `Score ${score}`;
}

async function loadQuestion() {
  clearTimers();
  state = 'loading';
  $('game-submit').disabled = true;
  try {
    const data = await getQuestion(date);
    if (data.complete) return finish(data.score, data.timeout);
    showQuestion(data);
  } catch (err) {
    fail(err);
  }
}

const timeoutText = (timeout) =>
  timeout ? `Time ran out on question ${timeout.index + 1}. +0` : '';

function showQuestion(data) {
  if (question && question.index !== data.index) $('game-input').value = '';
  question = data;
  score = data.score;
  hooks.onScreen('game');
  $('game-counter').textContent = `Question ${data.index + 1} of 7`;
  showScore();
  $('game-notice').textContent = timeoutText(data.timeout);
  $('game-category').textContent = data.category;
  $('game-prompt').textContent = data.prompt;
  $('game-rule').textContent = data.rule ?? '';
  $('game-feedback').replaceChildren();
  $('game-message').textContent = '';
  $('game-submit').textContent = 'Submit';
  lock(false);
  state = 'open';
  $('game-input').focus();
  setClock(data.deadline - data.serverNow);
  startTicker();
}

function reopen(message) {
  state = 'open';
  lock(false);
  $('game-message').textContent = message;
  $('game-input').focus();
  startTicker();
}

// A wrong guess with time left: clear the box and carry on, with the timer still running
function retry({ guessesLeft }) {
  $('game-input').value = '';
  const warning = guessesLeft <= 3 ? ` (${guessesLeft} ${guessesLeft === 1 ? 'guess' : 'guesses'} left)` : '';
  reopen(`Not accepted, try again${warning}`);
}

async function submit(final = false) {
  state = 'sending';
  clearInterval(ticker);
  lock(true);
  $('game-message').textContent = '';
  try {
    const result = await sendAnswer(date, question.index, $('game-input').value, final);
    if (result.accepted === false) retry(result);
    else showFeedback(result);
  } catch (err) {
    const timeLeft = remaining() > 0;
    if (err.code === 'bad_answer') {
      reopen('Type an answer first.'); // at zero, the ticker then closes the question
    } else if (err.code === 'out_of_order') {
      loadQuestion();
    } else if ((!err.status || err.status >= 500) && timeLeft) {
      reopen(`${err.message} Press Enter to try again.`); // typed text is kept
    } else {
      fail(err);
    }
  }
}

function showFeedback(result) {
  state = 'feedback';
  completed = result.completed;
  score = result.score;
  showScore();
  $('game-notice').textContent = '';
  $('game-message').textContent = '';

  const panel = el('div', 'panel feedback');
  const verdicts = { valid: 'Accepted', invalid: 'Not accepted', timeout: 'Time’s up' };
  panel.append(el('p', 'verdict', verdicts[result.outcome]));
  if (result.submitted) panel.append(el('p', '', `You answered: ${result.submitted}`));
  if (result.outcome === 'valid') {
    if (result.answer.toLowerCase() !== result.submitted.toLowerCase()) {
      panel.append(el('p', '', `Counted as: ${result.answer}`));
    }
    const find = el('p', 'find');
    find.append(tierLabel(result.rarity), ` +${result.points}`);
    panel.append(find);
  } else {
    panel.append(el('p', 'find', '+0'));
  }
  panel.append(el('p', '', `Total ${result.score}, depth ${depthText(result.score)}`));
  $('game-feedback').replaceChildren(panel);

  const button = $('game-submit');
  button.textContent = completed ? 'See results' : 'Next';
  button.disabled = false;
  $('game-input').focus();

  canAdvance = false;
  later(() => { canAdvance = true; }, NEXT_GUARD_MS);
  later(next, FEEDBACK_MS);
}

function next() {
  if (state !== 'feedback') return;
  if (completed) return finish(score);
  $('game-input').value = '';
  loadQuestion();
}

function finish(finalScore, timeout) {
  clearTimers();
  state = 'idle';
  hooks.onFinish(finalScore, timeoutText(timeout));
}

function fail(err) {
  clearTimers();
  state = 'idle';
  hooks.onError(err.message, loadQuestion);
}

export function startGame(today) {
  clearTimers();
  date = today.date;
  score = today.score;
  question = null;
  state = 'loading';
  remaining = () => 0;

  for (const id of ['game-counter', 'game-seconds', 'game-notice', 'game-category', 'game-rule', 'game-message']) {
    $(id).textContent = '';
  }
  $('game-prompt').textContent = 'Lowering the drill…';
  $('game-feedback').replaceChildren();
  $('game-submit').textContent = 'Submit';
  showScore();

  const input = $('game-input');
  input.value = '';
  input.readOnly = false;
  hooks.onScreen('game');
  input.focus(); // inside the tap, so phones can open the keyboard
  loadQuestion();
}

export function initGame(callbacks) {
  hooks = callbacks;

  $('game-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (state === 'feedback') {
      if (canAdvance) next();
    } else if (state === 'open') {
      if (hasText($('game-input').value)) submit();
      else $('game-message').textContent ||= 'Type an answer first.';
    }
  });

  // Tapping the button must not close the phone keyboard
  $('game-submit').addEventListener('pointerdown', (event) => event.preventDefault());

  // Recalculate at once on returning to the tab or app
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state === 'open') tick();
  });
}