// Firefox only accepts relative paths under its configured downloads folder.
// For other locations the user can select an arbitrary path via Save As.
export function destination(preferences) {
  if (preferences?.custom !== true) return { prefix: '', options: {} };
  const mode = preferences.destination;
  if (mode === 'ask') return { prefix: '', options: { saveAs: true } };
  if (mode !== 'folder') throw new Error('Choose where to save your files.');
  const path = String(preferences.folder || '').replaceAll('\\', '/').trim();
  const parts = path.split('/');
  if (!path || path.length > 160 || parts.some(part =>
    !part || part !== part.trim() || part.startsWith('.') || part.endsWith('.') ||
    /[\u0000-\u001f<>:"|?*]/.test(part) ||
    /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part)) ||
    path.startsWith('~/')) {
    throw new Error('Use a folder name like Hearthstone/Exports. For a full path, choose “Ask where to save”.');
  }
  return { prefix: path + '/', options: { saveAs: false } };
}
