// The popup and the background both check the URL. The injected code checks
// again in the document, in case a navigation raced the click.
export const COLLECTION_PAGE = 'https://hsreplay.net/collection/mine/';

export function isCollectionPage(url) {
  try {
    const page = new URL(url);
    return !page.username && !page.password &&
      page.origin === 'https://hsreplay.net' && /^\/collection\/mine\/?$/.test(page.pathname);
  } catch {
    return false;
  }
}

// Firefox serializes this function into an isolated content script. Keep it
// self-contained. Fetch runs in the tab so it uses the right Firefox container.
// No cookie, account URL or page script is copied into extension storage.
export async function readHSReplay() {
  const here = () => location.origin === 'https://hsreplay.net' &&
    /^\/collection\/mine\/?$/.test(location.pathname);
  const changed = { error: 'Return to My Collection on HSReplay and try again.' };
  if (!here()) return changed;

  function observedRequest() {
    // Resource timing entries are in start-time order. Prefer the most recent
    // constructed collection, including after an account/region switch.
    const resources = performance.getEntriesByType('resource');
    for (let i = resources.length - 1; i >= 0; i--) {
      if (!resources[i].name.includes('account_lo=')) continue;
      let url;
      try { url = new URL(resources[i].name); } catch { continue; }
      if (url.origin !== location.origin || url.username || url.password ||
          !/^\/api\/v\d+\/collections?\/?$/.test(url.pathname)) continue;
      const p = url.searchParams;
      if (!/^\d+$/.test(p.get('account_lo'))) continue;
      if (p.has('type') && p.get('type').toUpperCase() !== 'CONSTRUCTED') continue;
      return url.href;
    }
    return null;
  }

  function fromShareLink() {
    // Busy pages can exhaust the browser's resource-timing buffer. A unique
    // HSReplay share link in the collection UI also identifies this collection.
    const accounts = new Set();
    for (const elem of document.querySelectorAll('a[href*="/collection/"], input[readonly]')) {
      let url;
      try { url = new URL(elem.href || elem.value, location.href); } catch { continue; }
      if (url.origin !== location.origin) continue;
      const match = url.pathname.match(/^\/collection\/(\d+)\/(\d+)\/?$/);
      if (match) accounts.add('region=' + match[1] + '&account_lo=' + match[2]);
    }
    if (accounts.size !== 1) return null;
    return location.origin + '/api/v1/collection/?' + [...accounts][0] + '&type=CONSTRUCTED&format=json';
  }

  let url = observedRequest();
  // A click while the page is still loading can precede its first API response.
  for (let i = 0; !url && i < 24; i++) {
    await new Promise(resolve => setTimeout(resolve, 250));
    if (!here()) return changed;
    url = observedRequest();
  }
  url ||= fromShareLink();
  if (!url) {
    return { error: 'No collection found. Sign in, sync your tracker, then refresh My Collection and wait for the cards to appear.' };
  }

  try {
    const response = await fetch(url, {
      credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      cache: 'no-store', headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
    if (response.status === 401 || response.status === 403) {
      return { error: 'HSReplay needs you to sign in or finish verification. Refresh My Collection and retry.' };
    }
    if (response.status === 429) return { error: 'HSReplay is rate limiting requests. Try again in a few minutes.' };
    if (!response.ok) return { error: 'HSReplay returned HTTP ' + response.status + '. Check your sync and try again.' };
    const raw = await response.text();
    if (!here()) return changed;
    if (!/^[\s]*[\[{]/.test(raw)) {
      return { error: 'HSReplay did not return JSON. Check that you’re signed in and your collection is visible.' };
    }
    return { raw };
  } catch {
    return { error: 'Couldn’t read your collection. Check your connection and sign-in, then reload My Collection.' };
  }
}
