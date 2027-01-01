// Main menu (Architecture 9.1)
import { getToday } from '../api.js';

const $ = (id) => document.getElementById(id);
const LABELS = { new: 'Start Daily Drill', in_progress: 'Resume Drill', complete: 'Completed: View Results' };

let today = null;
let request = 0;

function puzzleText({ number, date }) {
  const day = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric',
  });
  return number > 0 ? `Daily Drill #${String(number).padStart(3, '0')}, ${day}` : day;
}

function waitText({ nextResetAt, serverNow }) {
  const minutes = Math.max(1, Math.ceil((nextResetAt - serverNow) / 60000));
  return `Next drill in ${Math.floor(minutes / 60)} h ${minutes % 60} min.`;
}

export async function refreshMenu() {
  const mine = ++request;
  const button = $('menu-play');
  today = null;
  button.disabled = true;
  button.textContent = 'Loading…';
  $('menu-puzzle').textContent = '';
  $('menu-status').textContent = '';

  try {
    const data = await getToday();
    if (mine !== request) return;
    today = data;
    $('menu-puzzle').textContent = puzzleText(data);
    $('menu-status').textContent = data.status === 'complete' ? waitText(data) : '';
    button.textContent = LABELS[data.status];
  } catch (err) {
    if (mine !== request) return;
    $('menu-status').textContent = err.message;
    button.textContent = 'Try again';
  }
  button.disabled = false;
  if (!$('screen-menu').hidden) button.focus();
}

export function initMenu({ onPlay, onResults, onHelp }) {
  $('menu-play').addEventListener('click', () => {
    if (!today) refreshMenu();
    else if (today.status === 'complete') onResults(today.score);
    else onPlay(today);
  });
  $('menu-help').addEventListener('click', onHelp);
}