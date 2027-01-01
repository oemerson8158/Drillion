// End screen. The full results breakdown is Phase 4.
import { depthText } from './format.js';

const $ = (id) => document.getElementById(id);

export function showResults(score, notice = '') {
  $('results-notice').textContent = notice;
  $('results-score').textContent = `${score} / 700`;
  $('results-depth').textContent = `You reached ${depthText(score)}.`;
}

export function initResults({ onMenu }) {
  $('results-menu').addEventListener('click', onMenu);
}