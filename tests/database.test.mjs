// Run offline with Node 22.7+ via node --test tests/*.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cardIndex, ensureDatabase } from '../cardfolio/database.js';

const version = { etag: 'W/"sample"', lastModified: 'Tue, 15 Dec 2026 20:41:18 GMT' };
const source = Array.from({ length: 1500 }, (_, i) => ({
  dbfId: i + 1, id: 'DEMO_' + (i + 1), name: 'Sample ' + (i + 1)
}));
const data = JSON.stringify(source);
const metadata = { ...version, checkedAt: '2000-01-01T00:00:00.000Z', cardCount: source.length };
const noop = () => {};
function db(meta, text) {
  const state = { meta, text, reads: 0, writes: 0, replacements: 0 };
  return {
    state,
    async metadata() { return state.meta; },
    async cards() { ++state.reads; return state.text; },
    async save(nextMeta, nextText) {
      ++state.writes;
      state.meta = nextMeta;
      if (nextText !== undefined) {
        ++state.replacements;
        state.text = nextText;
      }
    }
  };
}
function reply(body = data, {etag, lastModified} = version) {
  const headers = new Headers();
  if (etag) headers.set('ETag', etag);
  if (lastModified) headers.set('Last-Modified', lastModified);
  return new Response(body, {headers});
}
const status = code => new Response(null, { status: code });

test('validated records are indexed by numeric DBF ID, not by card ID or name', () => {
  const index = cardIndex(data);
  assert.equal(index.size, source.length);
  assert.deepEqual(index.get(559), source[558]);
  assert.equal(index.has('559'), false);
});

test('database rejects error pages, truncated files, duplicate keys, or malformed rows', () => {
  const badRows = [null, source[1], { dbfId: 1 }, { ...source[0], dbfId: '1' },
    { ...source[0], dbfId: 0 }, { ...source[0], id: '' }, { ...source[0], text: {} },
    { ...source[0], name: '' }, { ...source[0], collectionText: 3 }, { ...source[0], name: null }, { ...source[0], id: 123 }, { ...source[0], dbfId: 1.5 }];
  for (const bad of ['<html>', '[', '{}', '[]', JSON.stringify(source.slice(0, 2)),
    ...badRows.map(row => JSON.stringify([row, ...source.slice(1)]))]) {
    assert.throws(() => cardIndex(bad), /incomplete|invalid/i);
  }
});

test('first check installs the validated data with a single write and no re-read', async () => {
  const store = db();
  const progress = [];
  const result = await ensureDatabase(false, s => progress.push(s), store, async prev => {
    assert.equal(prev, undefined);
    return reply();
  });
  assert.equal(result.change, 'installed');
  assert.equal(result.index, undefined);
  assert.equal(result.meta.cardCount, source.length);
  assert.equal(result.meta.etag, version.etag);
  assert.equal(result.meta.lastModified, version.lastModified);
  assert.ok(Number.isFinite(Date.parse(result.meta.checkedAt)));
  assert.deepEqual(store.state, { meta: result.meta, text: data, writes: 1, reads: 0, replacements: 1 });
  assert.ok(progress.length);
});

test('a 304 check refreshes the time without loading or rewriting the data', async () => {
  const store = db(metadata, data);
  const result = await ensureDatabase(false, noop, store, async prev => {
    assert.deepEqual(prev, metadata);
    return status(304);
  });
  assert.equal(result.change, 'current');
  assert.notEqual(result.meta.checkedAt, metadata.checkedAt);
  assert.deepEqual(result.meta, { ...metadata, checkedAt: result.meta.checkedAt });
  assert.equal(store.state.reads, 0);
  assert.equal(store.state.replacements, 0);
  assert.equal(result.index, undefined);
});

test('an export after 304 uses local records, including the original metadata', async () => {
  const store = db(metadata, data);
  const result = await ensureDatabase(true, noop, store, async () => status(304));
  assert.equal(result.change, 'current');
  assert.equal(result.meta.etag, metadata.etag);
  assert.deepEqual(result.index.get(1), source[0]);
  assert.equal(store.state.reads, 1);
  assert.equal(store.state.replacements, 0);
});

test('identical, weak/strong equivalent, and older CDN responses never replace the local file', async () => {
  const older = 'Mon, 14 Dec 2026 20:41:18 GMT';
  for (const remote of [version, { etag: '"sample"' }, { lastModified: version.lastModified },
    { etag: '"old"', lastModified: older }]) {
    const store = db(metadata, data);
    const response = reply('must not be parsed', remote);
    const result = await ensureDatabase(true, noop, store, async () => response);
    assert.equal(result.change, 'current');
    assert.equal(result.meta.lastModified, version.lastModified);
    assert.equal(result.meta.etag, version.etag);
    assert.equal(store.state.replacements, 0);
    assert.equal(result.index.size, source.length);
    assert.equal(response.bodyUsed, true);
  }
});

test('newer data replaces exactly one slot and the export uses the new cards immediately', async () => {
  const next = { etag: '"next"', lastModified: 'Wed, 16 Dec 2026 20:41:18 GMT' };
  const store = db(metadata, data);
  const updated = data.replace('Sample 1', 'Changed');
  const result = await ensureDatabase(true, noop, store, async () => reply(updated, next));
  assert.equal(result.change, 'updated');
  assert.equal(result.index.get(1).name, 'Changed');
  assert.equal(result.meta.etag, next.etag);
  assert.equal(result.meta.lastModified, next.lastModified);
  assert.deepEqual(store.state, { meta: result.meta, text: updated, reads: 0, writes: 1, replacements: 1 });
});

test('bad replacement, server failure and interrupted download preserve the good database', async () => {
  for (const response of [reply('bad data', {etag: '"bad"'}), status(403), status(429), status(500),
    { status: 200, headers: new Headers(), async text() { throw new Error('connection reset'); } }]) {
    const store = db(metadata, data);
    await assert.rejects(ensureDatabase(true, noop, store, async () => response), /HTTP|invalid|incomplete/i);
    assert.deepEqual(store.state, { meta: metadata, text: data, reads: 0, writes: 0, replacements: 0 });
  }
});

test('a 304 without any cached version is not a usable database', async () => {
  const store = db();
  await assert.rejects(ensureDatabase(false, noop, store, async () => status(304)), /304/);
  assert.equal(store.state.writes, 0);
});

test('damaged local cache triggers one unconditional repair after a 304', async () => {
  const store = db(metadata, '{');
  const calls = [];
  const result = await ensureDatabase(true, noop, store, async prev => {
    calls.push(prev);
    return prev ? status(304) : reply();
  });
  assert.deepEqual(calls, [metadata, undefined]);
  assert.equal(result.index.size, source.length);
  assert.equal(store.state.text, data);
  assert.equal(store.state.replacements, 1);
});

test('failed repair stops after a single retry and leaves the prior file untouched', async () => {
  const store = db(metadata, '{');
  let calls = 0;
  await assert.rejects(ensureDatabase(true, noop, store, async () => {
    ++calls;
    return status(304);
  }), /304/);
  assert.equal(calls, 2);
  assert.equal(store.state.writes, 0);
});

test('save failures propagate without an incorrect success report', async () => {
  const store = db(metadata, data);
  store.save = async () => { throw new Error('disk full'); };
  await assert.rejects(ensureDatabase(true, noop, store, async () => reply(data, {etag:'"changed"'})), /disk full/);
  assert.equal(store.state.meta.etag, metadata.etag);
});

test('HTTP requests use only HearthstoneJSON, omit credentials and send the applicable validator', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options, headers: new Headers(options.headers) });
    return calls.length === 1 ? reply() : status(304);
  });
  const store = db();
  await ensureDatabase(false, noop, store);
  await ensureDatabase(false, noop, store);
  await ensureDatabase(false, noop, db({ ...metadata, etag: undefined }, data));
  assert.equal(calls.length, 3);
  for (const {url, options, headers} of calls) {
    assert.equal(url, 'https://api.hearthstonejson.com/v1/latest/enUS/cards.json');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(headers.get('Accept'), 'application/json');
  }
  assert.equal(calls[0].headers.get('If-None-Match'), null);
  assert.equal(calls[0].headers.get('If-Modified-Since'), null);
  assert.equal(calls[1].headers.get('If-None-Match'), metadata.etag);
  assert.equal(calls[1].headers.get('If-Modified-Since'), null);
  assert.equal(calls[2].headers.get('If-None-Match'), null);
  assert.equal(calls[2].headers.get('If-Modified-Since'), metadata.lastModified);
});

test('network errors leave the good copy intact and provide actionable feedback', async t => {
  const store = db(metadata, data);
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('timeout'); });
  await assert.rejects(ensureDatabase(false, noop, store), /HearthstoneJSON.*connection/i);
  assert.equal(store.state.writes, 0);
  assert.equal(store.state.text, data);
});
