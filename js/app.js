// Start-up and screen routing
import { initGame, startGame } from './ui/game.js';
import { initHelp } from './ui/help.js';
import { initMenu, refreshMenu } from './ui/menu.js';
import { initResults, showResults } from './ui/results.js';

const $ = (id) => document.getElementById(id);
const FOCUS = { help: 'help-back', results: 'results-menu', error: 'error-retry' };

let retry = () => {};

export function showScreen(name) {
  if (document.body.dataset.screen === name) return;
  for (const screen of document.querySelectorAll('.screen')) {
    screen.hidden = screen.id !== `screen-${name}`;
  }
  document.body.dataset.screen = name;
  window.scrollTo(0, 0);
  if (FOCUS[name]) $(FOCUS[name]).focus();
}

function openMenu() {
  showScreen('menu');
  refreshMenu();
}

function openResults(score, notice) {
  showResults(score, notice);
  showScreen('results');
}

function openError(message, onRetry) {
  retry = onRetry;
  $('error-message').textContent = message;
  showScreen('error');
}

// A held-down Enter key must not press one button after another
document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}, true);

$('error-retry').addEventListener('click', () => {
  showScreen('game');
  retry();
});
$('error-menu').addEventListener('click', openMenu);

initMenu({ onPlay: startGame, onResults: openResults, onHelp: () => showScreen('help') });
initHelp({ onBack: openMenu });
initGame({ onScreen: showScreen, onFinish: openResults, onError: openError });
initResults({ onMenu: openMenu });
openMenu();