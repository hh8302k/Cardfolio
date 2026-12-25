import { serializeExport } from './collection.js';

export const FORMATS = {
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv'
};

function label(value) {
  return value.replace(/DEATHKNIGHT/g, 'Death Knight').replace(/DEMONHUNTER/g, 'Demon Hunter')
    .replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

function stats(card) {
  const parts = [];
  for (const key of ['attack', 'health', 'durability', 'armor']) {
    if (card[key] != null) parts.push(card[key] + ' ' + label(key));
  }
  return parts.join(', ');
}

function runes(cost) {
  if (!cost) return '';
  if (typeof cost !== 'object') return String(cost);
  return Object.entries(cost).filter(([, count]) => count)
    .map(([color, count]) => count + ' ' + label(color)).join(', ');
}

function finishes(card) {
  return Object.entries(card.finishes || {}).map(([k, n]) => n + ' ' + k).join(', ');
}

function details(card) {
  return [
    card.cost != null ? card.cost + ' mana' : '',
    card.classes?.map(label).join(' / '),
    card.type && label(card.type),
    stats(card),
    card.races?.map(label).join(' / '),
    card.spellSchool && label(card.spellSchool),
    card.runeCost && 'Runes ' + runes(card.runeCost),
    card.rarity && label(card.rarity),
    card.set,
    card.id,
    'DBF ' + card.dbfId
  ].filter(Boolean).join(' · ');
}

function readable(report, markdown) {
  const { uniqueCards, totalCopies, unmatched } = report.summary;
  const escape = text => markdown ? text.replace(/[\\`*_{}[\]<>|~#]/g, '\\$&') : text;
  const lines = [
    (markdown ? '# ' : '') + 'Hearthstone collection', '',
    uniqueCards + ' unique cards · ' + totalCopies + ' copies · ' + unmatched + ' unmatched',
    '', 'Exported ' + report.exportedAt.slice(0, 10) + ' · HSReplay and HearthstoneJSON', ''
  ];
  for (const card of report.cards) {
    const title = (card.name || 'Unknown card') + ' ×' + card.copies;
    lines.push((markdown ? '## ' : '') + escape(title));
    if (markdown) lines.push('');
    const line = [finishes(card), details(card)].filter(Boolean).join(' · ');
    lines.push(escape(line));
    if (card.text) {
      if (markdown) lines.push('');
      lines.push(escape(card.text));
    }
    lines.push('');
  }
  return lines.join('\n');
}

// Quote every field (including commas and quotes within game text). Protect
// spreadsheet users against cells that would otherwise be treated as formulas.
function csvField(value) {
  let s = String(value ?? '');
  if (typeof value === 'string' && /^\s*[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

function csv(report) {
  const variants = ['normal', 'golden', 'diamond', 'signature'];
  const rows = [
    ['Name', 'Copies', ...variants.map(label), 'Other finishes', 'Cost', 'Classes',
      'Type', 'Attack', 'Health', 'Durability', 'Armor', 'Rune cost', 'Races',
      'Spell school', 'Text', 'Rarity', 'Set', 'DBF ID', 'Card ID', 'Unmatched']
  ];
  for (const c of report.cards) {
    const other = Object.entries(c.finishes || {}).filter(([key]) => !variants.includes(key));
    rows.push([c.name, c.copies, ...variants.map(v => c.finishes ? c.finishes[v] ?? 0 : ''),
      other.map(([key, n]) => key + '=' + n).join(' | '), c.cost, c.classes?.join(' | '),
      c.type, c.attack, c.health, c.durability, c.armor, runes(c.runeCost), c.races?.join(' | '),
      c.spellSchool, c.text, c.rarity, c.set, c.dbfId, c.id, Boolean(c.unmatched)]);
  }
  return '\uFEFF' + rows.map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

export function render(report, format, compact) {
  switch (format) {
    case 'json': return serializeExport(report, compact);
    case 'md': return readable(report, true);
    case 'txt': return readable(report, false);
    case 'csv': return csv(report);
    default: throw new Error('Choose a supported export format.');
  }
}
