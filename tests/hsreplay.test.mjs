import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {isCollectionPage, readHSReplay, COLLECTION_PAGE} from '../cardfolio/hsreplay.js';

const origin = 'https://hsreplay.net';
const endpoint = origin + '/api/v1/collection/?account_lo=123&region=1&type=CONSTRUCTED';
const raw = '{"collection":{"315":[2,0,0,0]}}';

function simulate({url = COLLECTION_PAGE, resources = [endpoint], links = [], status=200, body=raw} = {}) {
  const calls = [];
  const env = {
    URL, AbortSignal, location: new URL(url),
    performance: { getEntriesByType: () => resources.map(name => ({name})) },
    document: { querySelectorAll: () => links.map(href => ({href})) },
    fetch: async (path, opts) => {
      calls.push({path, ...opts});
      return new Response(body, {status});
    },
    setTimeout: fn => fn()
  };
  return { calls, result: runInNewContext('(' + readHSReplay.toString() + ')()', env) };
}

test('collection is enabled only on the exact HTTPS page, optionally with filters', () => {
  for (const url of [COLLECTION_PAGE, COLLECTION_PAGE.slice(0,-1), COLLECTION_PAGE+'?filter=test#id']) {
    assert.ok(isCollectionPage(url));
  }
  for (const url of [undefined, 'about:blank', 'https://hsreplay.net/', 'https://hsreplay.net/collection/mine/extra',
    'https://hsreplay.net.example.com/collection/mine/', 'https://user@example.com/collection/mine/',
    'https://hsreplay.net:1234/collection/mine/', 'http://hsreplay.net/collection/mine/', 'https://hsreplay.net/collection/1/333/']) {
    assert.ok(!isCollectionPage(url));
  }
});

test('the injected reader ignores unrelated, cross-site and Mercenaries requests and uses the latest account', async () => {
  const resources = [endpoint.replace('123','55'), endpoint, endpoint.replace('CONSTRUCTED','MERCENARIES'),
    endpoint.replace('hsreplay.net','bad.example'), endpoint.replace('collection', 'other'), endpoint.replace('123','unknown')];
  const {calls, result} = simulate({resources});
  assert.equal((await result).raw, raw);
  assert.equal(calls.length,1);
  assert.equal(calls[0].path,endpoint);
  assert.equal(calls[0].credentials,'same-origin');
  assert.equal(calls[0].mode,'same-origin');
  assert.equal(calls[0].redirect,'error');
});

test('only one unambiguous share link may substitute for a missing request', async () => {
  const link = origin + '/collection/2/234/';
  let mock = simulate({resources:[],links:[link,link,'https://example.com/collection/3/999/']});
  assert.equal((await mock.result).raw,raw);
  assert.equal(mock.calls.length,1);
  assert.equal(mock.calls[0].path,origin+'/api/v1/collection/?region=2&account_lo=234&type=CONSTRUCTED&format=json');
  mock = simulate({resources:[],links:[link,origin+'/collection/3/999/']});
  assert.ok((await mock.result).error);
  assert.equal(mock.calls.length,0);
});

test('wrong page, expired login, unexpected HTML, limits and server errors never produce a raw export', async () => {
  const offpage=simulate({url:origin+'/collection/other/'});
  assert.ok((await offpage.result).error);
  assert.equal(offpage.calls.length,0);
  for (const opts of [{status:401}, {status:403}, {status:429}, {status:503}, {body:'<html>Login</html>'}]) {
    const {result} = simulate(opts);
    const response = await result;
    assert.ok(response.error);
    assert.equal(response.raw,undefined);
  }
});
