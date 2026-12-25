const DATABASE = 'https://api.hearthstonejson.com/v1/latest/enUS/cards.json';
const BAD_DATABASE = 'The HearthstoneJSON download is incomplete or invalid. The saved database was left untouched.';
const STORAGE_FAILURE = 'Firefox couldn’t open or save the card database. Check available disk space and try again.';

function openCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('cardfolio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('cache');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(STORAGE_FAILURE));
  });
}

// Resolve on transaction completion, not on a single successful put. The
// metadata and entire card list have exactly one slot each. An abort rolls
// both back, even if the new data was too large for the remaining disk space.
async function transaction(mode, run) {
  const db = await openCache();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('cache', mode);
      tx.onabort = () => reject(new Error(STORAGE_FAILURE));
      const result = run(tx.objectStore('cache'));
      tx.oncomplete = () => resolve(result?.());
    });
  } finally {
    db.close();
  }
}

const cache = {
  metadata: () => transaction('readonly', store => {
    const meta = store.get('metadata');
    const hasData = store.count('cards');
    return () => hasData.result ? meta.result : undefined;
  }),
  cards: () => transaction('readonly', store => {
    const data = store.get('cards');
    return () => data.result;
  }),
  save: (meta, text) => transaction('readwrite', store => {
    if (text !== undefined) store.put(text, 'cards');
    store.put(meta, 'metadata');
  })
};

export const savedDatabase = cache.metadata;

export function cardIndex(text) {
  let cards;
  try { cards = JSON.parse(text); } catch { throw new Error(BAD_DATABASE); }
  if (!Array.isArray(cards) || cards.length < 1000) throw new Error(BAD_DATABASE);
  const index = new Map();
  for (const card of cards) {
    if (!Number.isSafeInteger(card?.dbfId) || card.dbfId <= 0 || index.has(card.dbfId) ||
        typeof card.id !== 'string' || !card.id || typeof card.name !== 'string' || !card.name ||
        (card.text != null && typeof card.text !== 'string') ||
        (card.collectionText != null && typeof card.collectionText !== 'string')) {
      throw new Error(BAD_DATABASE);
    }
    index.set(card.dbfId, card);
  }
  return index;
}

function sameVersion(a, b) {
  if (a.etag && b.etag) return a.etag.replace(/^W\//, '') === b.etag.replace(/^W\//, '');
  return Boolean(a.lastModified && a.lastModified === b.lastModified);
}

async function download(meta) {
  const headers = { Accept: 'application/json' };
  if (meta?.etag) headers['If-None-Match'] = meta.etag;
  else if (meta?.lastModified) headers['If-Modified-Since'] = meta.lastModified;
  try {
    return await fetch(DATABASE, {
      headers, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(90000)
    });
  } catch {
    throw new Error('Couldn’t reach HearthstoneJSON. Check your internet connection and retry.');
  }
}

// A conditional GET avoids transferring the body for an unchanged database.
// Injecting the store and request function allows deterministic offline tests.
export async function ensureDatabase(needCards, progress, store = cache, request = download) {
  const previous = await store.metadata();
  progress(previous ? 'Checking HearthstoneJSON…' : 'Downloading the card database…');
  const response = await request(previous);
  const checkedAt = new Date().toISOString();
  if (response.status !== 200 && !(previous && response.status === 304)) {
    throw new Error('HearthstoneJSON returned HTTP ' + response.status + '. Please try again later.');
  }

  const etag = response.headers.get('ETag') || undefined;
  const lastModified = response.headers.get('Last-Modified') || undefined;
  if (previous && (response.status === 304 || sameVersion(previous, { etag, lastModified }) ||
      Date.parse(lastModified) < Date.parse(previous.lastModified))) {
    if (response.body) await response.body.cancel();
    const meta = { ...previous, checkedAt };
    let index;
    if (needCards) {
      progress('Reading the local card database…');
      try { index = cardIndex(await store.cards()); } catch {
        // Repair a damaged local copy with one unconditional request. Keep the
        // previous data in place until the replacement passes validation.
        return ensureDatabase(needCards, progress, { ...store, metadata: async () => undefined }, request);
      }
    }
    await store.save(meta);
    return { meta, index, change: 'current' };
  }

  progress(previous ? 'Updating the card database…' : 'Downloading the card database…');
  let text;
  try { text = await response.text(); } catch { throw new Error(BAD_DATABASE); }
  progress('Verifying card data…');
  const index = cardIndex(text);
  const meta = { etag, lastModified, checkedAt, cardCount: index.size };
  await store.save(meta, text);
  return { meta, index: needCards ? index : undefined, change: previous ? 'updated' : 'installed' };
}
