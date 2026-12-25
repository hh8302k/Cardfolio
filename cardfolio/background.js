import { destination } from './destination.js';
import { isCollectionPage, readHSReplay } from './hsreplay.js';
import { ensureDatabase, savedDatabase } from './database.js';
import { parseCollection, buildExport } from './collection.js';
import { FORMATS, render } from './formats.js';

let task = null;
let status = { kind: 'idle' };

function show(kind, text) {
  status = { kind, text, action: task?.action, tabId: task?.tabId, firstDownload: task?.firstDownload };
  // The job belongs to the background page. The popup can close at any point.
  browser.runtime.sendMessage({ type: 'progress', status }).catch(() => {});
}

async function snapshot() {
  const meta = await savedDatabase().catch(() => undefined);
  if (status.kind === 'idle') {
    const { last } = await browser.storage.session.get('last');
    if (last && status.kind === 'idle') status = last;
  }
  return { status, meta };
}

async function fetchCollection(tabId) {
  const tab = await browser.tabs.get(tabId);
  if (!tab.active || !isCollectionPage(tab.url)) throw new Error('Open My Collection on HSReplay to export your cards.');
  const [frame] = await browser.scripting.executeScript({
    target: { tabId }, func: readHSReplay
  }).catch(() => []);
  if (frame?.result?.error) throw new Error(frame.result.error);
  if (!frame?.result?.raw) throw new Error('Couldn’t read this tab. Reopen My Collection and try again.');
  return { raw: frame.result.raw, incognito: tab.incognito };
}

function waitForDownload(id) {
  // The file can finish before download() resolves. Subscribe first, then
  // inspect the current state to cover that race.
  return new Promise((resolve, reject) => {
    function finish(state) {
      if (state === 'in_progress') return;
      browser.downloads.onChanged.removeListener(changed);
      if (state === 'complete') resolve();
      else reject(new Error('Download interrupted.'));
    }
    function changed(delta) {
      if (delta.id === id && delta.state) finish(delta.state.current);
    }
    browser.downloads.onChanged.addListener(changed);
    browser.downloads.search({ id }).then(results => finish(results[0]?.state), () => finish());
  });
}

async function save(filename, mime, text, incognito, target) {
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  try {
    const id = await browser.downloads.download({
      url, filename: target.prefix + filename, conflictAction: 'uniquify', incognito, ...target.options
    });
    await waitForDownload(id);
    task.firstDownload ??= id;
  } catch (error) {
    if (/cancel/i.test(error?.message)) throw new Error('Save canceled. Remaining files were skipped.');
    throw new Error('Couldn’t save ' + filename + '. Check Firefox Downloads for details.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function run({ action, tabId, preferences }) {
  if (task) return snapshot();
  task = { action, tabId };
  let saved = 0;
  const progress = text => show('busy', text);
  try {
    const exporting = action === 'export';
    const formats = Object.keys(FORMATS).filter(ext => preferences?.[ext] === true);
    if (exporting && !formats.length) throw new Error('Choose at least one export format.');
    const target = exporting ? destination(preferences) : null;
    progress(exporting ? 'Reading your HSReplay collection…' : 'Checking HearthstoneJSON…');
    const allowed = await browser.permissions.contains({ origins: ['https://api.hearthstonejson.com/*'] });
    if (!allowed) throw new Error('Allow Cardfolio to access api.hearthstonejson.com in Firefox’s add-on permissions.');
    const { raw, incognito } = exporting ? await fetchCollection(tabId) : {};
    const collection = exporting ? parseCollection(raw) : null;
    const { index, meta, change } = await ensureDatabase(exporting, progress);
    if (!exporting) {
      const note = { installed: 'Card database downloaded.', updated: 'Card database updated.', current: 'Card database is up to date.' };
      show('success', note[change]);
    } else {
      progress('Matching card names and effects…');
      const report = buildExport(collection, index, meta);
      const local = new Date(report.exportedAt);
      const date = [local.getFullYear(), local.getMonth() + 1, local.getDate()]
        .map(n => String(n).padStart(2, '0')).join('-');
      for (const format of formats) {
        progress('Saving ' + format.toUpperCase() + '…');
        await save('Hearthstone-Collection-' + date + '.' + format, FORMATS[format],
          render(report, format, preferences.compact), incognito, target);
        saved++;
      }
      if (preferences.raw) {
        progress('Saving original HSReplay JSON…');
        await save('Hearthstone-Raw-' + date + '.json', FORMATS.json, raw, incognito, target);
        saved++;
      }
      const { uniqueCards, totalCopies, unmatched } = report.summary;
      show('success', 'Saved ' + saved + (saved === 1 ? ' file' : ' files') + ' · ' +
        uniqueCards.toLocaleString() + ' unique cards · ' + totalCopies.toLocaleString() + ' copies' +
        (unmatched ? '. ' + unmatched + ' unmatched ID' + (unmatched === 1 ? '' : 's') + ' kept.' : '.'));
    }
  } catch (error) {
    const prefix = saved ? saved + (saved === 1 ? ' file saved. ' : ' files saved. ') : '';
    show('error', prefix + (error?.message || 'Something went wrong. Please try again.'));
  } finally {
    await browser.storage.session.set({ last: status }).catch(() => {});
    task = null;
  }
  return snapshot();
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id || sender.url !== browser.runtime.getURL('popup.html')) return;
  if (message.type === 'status') return snapshot();
  if (message.type === 'export' || message.type === 'update') return run({ ...message, action: message.type });
});
