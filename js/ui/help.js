// How to Play
import { TIERS, el, tierLabel } from './format.js';

export function initHelp({ onBack }) {
  for (const [rarity, tier] of Object.entries(TIERS)) {
    const name = el('td');
    name.append(tierLabel(rarity));
    const row = el('tr');
    row.append(name, el('td', '', tier.meaning), el('td', '', tier.points));
    document.getElementById('help-tiers').append(row);
  }
  document.getElementById('help-back').addEventListener('click', onBack);
}