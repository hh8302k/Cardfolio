// Run with Node 22.7+. If an actual latest/enUS/cards.json is present in
// ../test-data/ or at CARD_DB_PATH, also run the full database integration test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildExport, parseCollection, serializeExport } from '../cardfolio/collection.js';
import { render } from '../cardfolio/formats.js';
import { cardIndex } from '../cardfolio/database.js';

const when = new Date('2026-12-25T00:00Z');
const meta = { lastModified: 'Tue, 15 Dec 2026 20:41:18 GMT' };
const sample = {
  account_lo: '1234567890', region: 2, lastModified: '2026-12-24T23:00:00+02:00',
  collection: {
    '315': [2, 0, 0, 1], '69501': [0, 1, 0, 0],
    '559': [1, 0, 1, 0], '179': [1, 0], '42': [0, 0], '999999999': [0, 2]
  }
};
const fixture = new Map([
  [315, {id: 'CS2_029', name: 'Fireball', set: 'LEGACY', cost: 4, type: 'SPELL',
    cardClass: 'MAGE', spellSchool: 'FIRE', text: 'Deal $6 damage.'}],
  [69501, {id: 'CORE_CS2_029', name: 'Fireball', set: 'CORE', cost: 4, type: 'SPELL',
    cardClass: 'MAGE', spellSchool: 'FIRE', text: 'Deal $6 damage.'}],
  [559, {id: 'EX1_116', name: 'Leeroy Jenkins', type: 'MINION', cost: 5, attack: 6,
    health: 2, rarity: 'LEGENDARY', text: '<b>Charge</b>. <b>Battlecry:</b> Summon two 1/1 Whelps for your opponent.'}],
  [179, {id: 'CS2_231', name: 'Wisp', cost: 0, race: 'UNDEAD', attack: 1, health: 1}]
]);
const parse = payload => parseCollection(JSON.stringify(payload));
const build = (payload = sample, index = fixture) => buildExport(parse(payload), index, meta, when);

test('HSReplay response keeps finish counts, sync time and nonzero ownership only', () => {
  const { entries, syncedAt } = parse(sample);
  assert.equal(syncedAt, '2026-12-24T21:00:00.000Z');
  assert.equal(entries.size, 5);
  assert.equal(entries.has(42), false);
  assert.deepEqual(entries.get(315), { copies: 3, finishes: { normal: 2, signature: 1 } });
  assert.deepEqual(entries.get(559), { copies: 2, finishes: { normal: 1, diamond: 1 } });
  assert.deepEqual(entries.get(69501), { copies: 1, finishes: { golden: 1 } });
});

test('direct ID maps, extra finish counts and flat ID lists preserve quantities', () => {
  const { entries } = parse({ 559: 3, 315: [0, 0, 2, 1, 4], 179: 0 });
  assert.deepEqual(entries.get(559), { copies: 3 });
  assert.deepEqual(entries.get(315), { copies: 7, finishes: { diamond: 2, signature: 1, variant4: 4 } });
  assert.equal(entries.size, 2);
  const ids = parse([559, '559', 315]);
  assert.deepEqual([...ids.entries], [[559, {copies: 2}], [315, {copies: 1}]]);
  assert.equal(ids.syncedAt, undefined);
  assert.equal(parse({...sample, lastModified: 'not a date'}).syncedAt, undefined);
});

test('invalid response shapes, invalid IDs and unsafe counts stop export instead of dropping rows', () => {
  for (const raw of ['<html>', '{', 'null', 'false', '{}', '[]', '{"collection":null}',
    '{"1":0,"2":[0]}', '{"collection":{"315":1,"err":2}}', '{"1":2,"__proto__":0}']) {
    assert.throws(() => parseCollection(raw), Error, raw);
  }
  for (const id of ['0', '01', '-1', '2.5', '3e2', ' 1', '9007199254740992', 'EX1_116']) {
    assert.throws(() => parse({ 315: 1, [id]: 1 }), /card ID/i);
  }
  for (const id of [true, null, [], {dbfId: 123}, -1, 2.5]) {
    assert.throws(() => parse([315, id]), /card ID/i);
  }
  for (const counts of ['2', -1, 1.5, null, false, { normal: 2 }, [], [1, -1], [1, null],
    [Number.MAX_SAFE_INTEGER, 1], Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parse({315: 1, 559: counts}), /copy counts/i);
  }
});

test('enriched export separates printings, sorts by name and preserves unknown IDs last', () => {
  const report = build();
  assert.deepEqual(report.summary, { uniqueCards: 5, totalCopies: 9, unmatched: 1 });
  assert.deepEqual(report.cards.map(c => c.dbfId), [315, 69501, 559, 179, 999999999]);
  assert.deepEqual(report.cards.slice(0, 2).map(c => c.name), ['Fireball', 'Fireball']);
  assert.deepEqual(report.cards.slice(0, 2).map(c => c.set), ['LEGACY', 'CORE']);
  assert.deepEqual(report.cards[0].classes, ['MAGE']);
  assert.equal(report.cards[0].text, 'Deal 6 damage.');
  assert.equal(report.cards[2].text, 'Charge. Battlecry: Summon two 1/1 Whelps for your opponent.');
  assert.equal(report.cards[3].cost, 0);
  assert.equal(report.cards[3].text, '');
  assert.deepEqual(report.cards[3].races, ['UNDEAD']);
  assert.deepEqual(report.cards.at(-1), {
    name: null, copies: 2, finishes: { golden: 2 }, dbfId: 999999999, unmatched: true
  });
  assert.equal(report.exportedAt, when.toISOString());
  assert.equal(report.collectionSyncedAt, '2026-12-24T21:00:00.000Z');
  assert.equal(report.database.lastModified, meta.lastModified);
  assert.equal(report.database.locale, 'enUS');
  assert.doesNotMatch(JSON.stringify(report), /1234567890|account_lo|region/);
});

test('normalization handles nonbreaking spaces, templates, formatting, zero stats and class/race arrays', () => {
  const cards = new Map([
    [1, { id: 'A', name: 'Example 2', classes: ['MAGE', 'PRIEST'], cardClass: 'NEUTRAL', attack: 0,
      races: ['DRAGON', 'BEAST'], race: 'DRAGON', text: 'Ignore <i>({0} left)</i>.',
      collectionText: '[x]<b>Battlecry:</b>\n  Restore #4\u00a0Health.<br />Deal $1 damage.' }],
    [2, { id: 'B', name: 'Example 10', collectionText: '<b>Battlecry:</b> {0}', text: 'Summon <i>two</I> minions.' }]
  ]);
  const result = build([2, 1], cards).cards;
  assert.deepEqual(result[0].classes, ['MAGE', 'PRIEST']);
  assert.deepEqual(result[0].races, ['DRAGON', 'BEAST']);
  assert.equal(result[0].attack, 0);
  assert.equal(result[0].text, 'Battlecry: Restore 4 Health. Deal 1 damage.');
  assert.equal(result[1].text, 'Summon two minions.');
});

test('pretty and compact JSON preserve values including missing names, arrays and zeroes', () => {
  const report = build();
  const pretty = serializeExport(report, false);
  const compact = serializeExport(report, true);
  assert.equal(render(report, 'json', false), pretty);
  assert.equal(render(report, 'json', true), compact);
  assert.ok(compact.length < pretty.length);
  assert.deepEqual(JSON.parse(pretty), report);
  const { columns, cards, ...header } = JSON.parse(compact);
  const { cards: expected, ...expectedHeader } = report;
  assert.deepEqual(header, expectedHeader);
  assert.equal(cards.length, expected.length);
  assert.deepEqual(new Set(columns), new Set(expected.flatMap(Object.keys)));
  cards.forEach((row, i) => assert.deepEqual(row, columns.map(k => expected[i][k] ?? null)));
});

test('text, Markdown and CSV keep rune costs, unknown IDs, quoted text and extra finish counts', () => {
  const index = new Map([[15, { id: 'DK_15', name: '=Test "A", β', text: 'Use **two**.',
    runeCost: { blood: 2, frost: 1, unholy: 0 }, cardClass: 'DEATHKNIGHT' }]]);
  const report = build({ 15: [1, 0, 0, 0, 2], 12345: 1 }, index);
  for (const format of ['txt', 'md', 'csv']) {
    const text = render(report, format);
    assert.match(text, /2 Blood, 1 Frost/);
    assert.match(text, /variant4/);
    assert.match(text, /12345/);
    assert.doesNotMatch(text, /1234567890|\[object Object\]/);
  }
  const csv = render(report, 'csv');
  assert.ok(csv.includes('"\'=Test ""A"", β"'));
  assert.equal(csv.trim().split('\r\n').length, 3);
  assert.ok(render(report, 'md').includes('\\*\\*two\\*\\*'));
  assert.throws(() => render(report, 'unsupported'), /format/);
});

const database = process.env.CARD_DB_PATH || new URL('../test-data/cards.json', import.meta.url);
test('real English database maps every collectible once and all formats render', {
  skip: !existsSync(database) && 'Provide CARD_DB_PATH pointing to enUS/cards.json'
}, () => {
  const index = cardIndex(readFileSync(database, 'utf8'));
  const owned = [...index.values()].filter(c => c.collectible);
  assert.ok(owned.length > 5000);
  const report = build({collection: Object.fromEntries(owned.map(c => [c.dbfId, [1, 1, 0, 0]]))}, index);
  assert.deepEqual(report.summary, { uniqueCards: owned.length, totalCopies: owned.length * 2, unmatched: 0 });
  assert.equal(report.cards.length, owned.length);
  for (const c of report.cards) {
    const original = index.get(c.dbfId);
    assert.equal(c.id, original.id);
    assert.ok(c.name);
    assert.doesNotMatch(c.text, /\[x\]|<\/?[bi]>|[$#](?=\d)|\n/i);
  }
  assert.equal(report.cards.find(c => c.dbfId === 315).name, 'Fireball');
  assert.equal(report.cards.find(c => c.dbfId === 559).name, 'Leeroy Jenkins');
  const json = render(report, 'json', false);
  assert.equal(JSON.parse(json).cards.length, owned.length);
  const compact = render(report, 'json', true);
  assert.equal(JSON.parse(compact).cards.length, owned.length);
  assert.ok(compact.length < json.length);
  for (const format of ['txt', 'md', 'csv']) {
    const output = render(report, format);
    assert.match(output, /Fireball/);
    assert.doesNotMatch(output, /\[object Object\]/);
  }
});

test('weapons and locations show durability for both HearthstoneJSON layouts', () => {
  const cards = new Map([
    [1, {id:'W1', name:'A', type:'WEAPON', health:3, durability:0, attack:1}],
    [2, {id:'W2', name:'B', type:'WEAPON', durability:2}],
    [3, {id:'L', name:'C', type:'LOCATION', health:4}],
    [4, {id:'M', name:'D', type:'MINION', health:5}]
  ]);
  const result = build([1, 2, 3, 4], cards).cards;
  assert.deepEqual(result.map(c => c.durability), [3, 2, 4, undefined]);
  assert.deepEqual(result.map(c => c.health), [undefined, undefined, undefined, 5]);
});
