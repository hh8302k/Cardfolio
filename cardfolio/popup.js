import { destination } from './destination.js';
import { isCollectionPage } from './hsreplay.js';

const byId = id => document.getElementById(id);
const formats = ['json', 'txt', 'md', 'csv'];
const keys = [...formats, 'compact', 'raw', 'custom'];
const settings = () => ({
  ...Object.fromEntries(keys.map(id => [id, byId(id).checked])),
  destination: byId('destination').value,
  folder: byId('folder').value
});
let tabId, onCollection = false, busy = true;

function enableControls() {
  const any = formats.some(id => byId(id).checked);
  byId('offpage').hidden = onCollection;
  byId('choose').hidden = any;
  byId('warning').hidden = !byId('raw').checked;
  byId('preferences').disabled = busy;
  byId('compact').disabled = !byId('json').checked;
  const custom = byId('custom').checked;
  byId('saveOptions').hidden = !custom;
  const mode = byId('destination').value;
  const help = byId('pathHelp');
  byId('subfolder').hidden = mode !== 'folder';
  help.textContent = !custom ? 'Using Firefox download settings.' :
    mode === 'ask' ? 'Choose any folder in the Save As dialog for each file.' :
    'Saved inside your Firefox download folder.';
  let invalid = false;
  try { destination(settings()); } catch (error) {
    invalid = true;
    help.textContent = error.message;
  }
  byId('folder').setAttribute('aria-invalid', String(invalid));
  help.classList.toggle('invalid', invalid);
  byId('download').disabled = busy || !onCollection || !any || invalid;
  byId('update').disabled = busy;
}

function showStatus(status) {
  busy = status.kind === 'busy';
  const notice = byId('notice');
  const relevant = busy || status.action !== 'export' || (onCollection && status.tabId === tabId);
  const message = byId('message');
  message.textContent = relevant ? status.text || '' : '';
  notice.dataset.kind = status.kind;
  notice.hidden = !message.textContent;
  const reveal = byId('reveal');
  reveal.hidden = busy || !Number.isInteger(status.firstDownload);
  reveal.onclick = async () => {
    try {
      if (await browser.downloads.show(status.firstDownload)) return;
    } catch { /* Removed from the downloads list. */ }
    reveal.hidden = true;
    message.textContent = 'Open Firefox Downloads to locate your files.';
  };
  enableControls();
}

function display({ status, meta }) {
  const count = byId('count');
  count.hidden = !meta;
  if (meta) {
    const date = new Date(meta.checkedAt);
    count.textContent = meta.cardCount.toLocaleString() + ' cards';
    byId('detail').textContent = 'Checked ' + date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    byId('database').title = meta.lastModified ? 'Database published ' + meta.lastModified : 'Saved in Firefox';
  } else {
    byId('detail').textContent = 'Downloads on first use';
  }
  showStatus(status);
}

function failed() {
  showStatus({ kind: 'error', text: 'Couldn’t reach Cardfolio. Reopen the extension and try again.' });
}

async function start(type) {
  if (busy) return;
  showStatus({ kind: 'busy', text: type === 'export' ? 'Reading your HSReplay collection…' : 'Checking HearthstoneJSON…' });
  try {
    display(await browser.runtime.sendMessage({ type, tabId, preferences: settings() }));
  } catch {
    failed();
  }
}

async function init() {
  const [[tab], { preferences }, state] = await Promise.all([
    browser.tabs.query({ active: true, currentWindow: true }),
    browser.storage.local.get('preferences'),
    browser.runtime.sendMessage({ type: 'status' })
  ]);
  tabId = tab?.id;
  onCollection = isCollectionPage(tab?.url);
  for (const key of keys) {
    if (typeof preferences?.[key] === 'boolean') byId(key).checked = preferences[key];
  }
  if (['ask', 'folder'].includes(preferences?.destination)) byId('destination').value = preferences.destination;
  if (typeof preferences?.folder === 'string') byId('folder').value = preferences.folder;
  byId('preferences').addEventListener('input', () => {
    enableControls();
    browser.storage.local.set({ preferences: settings() }).catch(() => {
      showStatus({ kind: 'error', text: 'Choices apply to this export only. Firefox couldn’t save your settings.' });
    });
  });
  byId('download').addEventListener('click', () => start('export'));
  byId('update').addEventListener('click', () => start('update'));
  browser.runtime.onMessage.addListener(message => {
    if (message.type !== 'progress') return;
    if (message.status.kind === 'busy') showStatus(message.status);
    else browser.runtime.sendMessage({ type: 'status' }).then(display, failed);
  });
  display(state);
}

init().catch(failed);
