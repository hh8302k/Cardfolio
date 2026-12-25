// Turn only the owned cards into export records. Never merge by name: e.g.
// Core and Legacy versions may share a name while having separate DBF IDs.
const FINISHES = ['normal', 'golden', 'diamond', 'signature'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validCount = n => Number.isSafeInteger(n) && n >= 0;

function ownership(value) {
  if (validCount(value)) return { copies: value };
  if (Array.isArray(value) && value.length > 0 && value.every(validCount)) {
    const copies = value.reduce((a, b) => a + b, 0);
    if (validCount(copies)) {
      const finishes = {};
      value.forEach((n, i) => {
        if (n) finishes[FINISHES[i] ?? 'variant' + i] = n;
      });
      return { copies, finishes };
    }
  }
  throw new Error('Unexpected HSReplay copy counts. Export stopped to avoid dropping cards.');
}

export function parseCollection(raw) {
  let payload;
  try { payload = JSON.parse(raw); } catch {
    throw new Error('The collection response is incomplete. Refresh HSReplay and try again.');
  }
  const source = payload?.collection ?? payload;
  const entries = new Map();
  function add(id, value) {
    const dbfId = Number(id);
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(dbfId)) {
      throw new Error('No valid card ID map found. Check that HSReplay shows your synced collection.');
    }
    const owned = ownership(value);
    if (owned.copies) entries.set(dbfId, owned);
  }
  if (Array.isArray(source)) {
    // Also accept a flat list in which duplicates represent multiple copies.
    for (const id of source) {
      if (typeof id !== 'number' && typeof id !== 'string') throw new Error('Unexpected card ID list.');
      add(id, (entries.get(Number(id))?.copies ?? 0) + 1);
    }
  } else if (isObject(source)) {
    for (const [id, counts] of Object.entries(source)) add(id, counts);
  }
  if (!entries.size) throw new Error('No owned cards found. Sync your collection to HSReplay and try again.');
  const time = Date.parse(payload?.lastModified);
  return { entries, syncedAt: Number.isFinite(time) ? new Date(time).toISOString() : undefined };
}

function clean(text) {
  return text.replace(/\[x\]|<\/?[bi]>|[$#](?=\d)/gi, '')
    .replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
}

function description(card) {
  // Some in-game strings have run-time counters. Prefer static collection
  // text unless it is itself a template and the regular text is clearer.
  const text = card.collectionText && !/\{\d+\}/.test(card.collectionText)
    ? card.collectionText : card.text || card.collectionText || '';
  return clean(text);
}

function cardRecord(card, dbfId, owned) {
  if (!card) return { name: null, ...owned, dbfId, unmatched: true };
  const entry = { name: clean(card.name), ...owned };
  if (card.cost != null) entry.cost = card.cost;
  if (card.classes?.length) entry.classes = card.classes;
  else if (card.cardClass) entry.classes = [card.cardClass];
  if (card.type) entry.type = card.type;
  for (const key of ['attack', 'health', 'durability', 'armor', 'runeCost', 'spellSchool']) {
    if (card[key] != null) entry[key] = card[key];
  }
  // The game stores remaining uses as health for locations and, in newer
  // data, for weapons. Older weapons still use the separate durability field.
  if (card.type === 'WEAPON' || card.type === 'LOCATION') {
    const durability = card.durability || card.health;
    if (durability != null) entry.durability = durability;
    delete entry.health;
  }
  if (card.races?.length) entry.races = card.races;
  else if (card.race) entry.races = [card.race];
  entry.text = description(card);
  if (card.rarity) entry.rarity = card.rarity;
  if (card.set) entry.set = card.set;
  entry.dbfId = dbfId;
  entry.id = card.id;
  return entry;
}

export function buildExport(collection, index, metadata, now = new Date()) {
  const cards = [];
  let totalCopies = 0, unmatched = 0;
  for (const [id, owned] of collection.entries) {
    const card = cardRecord(index.get(id), id, owned);
    cards.push(card);
    totalCopies += card.copies;
    if (card.unmatched) unmatched++;
  }
  const names = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  cards.sort((a, b) => Number(!a.name) - Number(!b.name) ||
    names.compare(a.name, b.name) || a.dbfId - b.dbfId);
  return {
    exportedAt: now.toISOString(),
    collectionSyncedAt: collection.syncedAt,
    database: { source: 'HearthstoneJSON', locale: 'enUS', lastModified: metadata.lastModified },
    summary: { uniqueCards: cards.length, totalCopies, unmatched },
    cards
  };
}

// Use named columns once and a single JSON row per card in compact mode.
// Retain every field, including any unknown DBF IDs and special finishes.
export function serializeExport(report, compact) {
  if (!compact) return JSON.stringify(report, null, 2) + '\n';
  const { cards, ...header } = report;
  const columns = [...new Set(cards.flatMap(card => Object.keys(card)))];
  const rows = cards.map(card => JSON.stringify(columns.map(key => card[key] ?? null)));
  return JSON.stringify({ ...header, columns }).slice(0, -1) + ',\n"cards":[\n' +
    rows.join(',\n') + '\n]}\n';
}
