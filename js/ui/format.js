// Small display helpers shared by the screens
export const TIERS = {
  pebble: { name: 'Pebble', icon: '●', points: 10, meaning: 'Very common' },
  copper: { name: 'Copper', icon: '■', points: 15, meaning: 'Common' },
  iron: { name: 'Iron', icon: '▲', points: 30, meaning: 'Somewhat uncommon' },
  gold: { name: 'Gold', icon: '★', points: 60, meaning: 'Rare' },
  diamond: { name: 'Diamond', icon: '◆', points: 85, meaning: 'Very rare' },
  mythic: { name: 'Mythic', icon: '✦', points: 100, meaning: 'Exceptionally rare' },
};

export const depthText = (score) => `${(score * 10).toLocaleString('en-US')} m`;

// Creates an element. Text always goes in through textContent.
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function tierLabel(rarity) {
  const tier = TIERS[rarity];
  const label = el('span', rarity);
  const icon = el('span', '', `${tier.icon} `);
  icon.setAttribute('aria-hidden', 'true');
  label.append(icon, tier.name);
  return label;
}