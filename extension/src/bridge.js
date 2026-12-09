// The only channel between the site and the extension.
//
// The page sends its own session and profile deliberately; the extension reads nothing else
// from the page. The token stays scoped to that user, so the extension can only ever touch
// their rows.
//
// Announcing once on load is not enough: this runs at document_idle, which is usually before
// React has mounted and started listening, so the site would never learn the extension is
// there. It announces on load *and* answers whenever the page asks.

const announce = () => window.postMessage(
  { type: 'qaddim:extension-ready', version: chrome.runtime.getManifest().version }, location.origin);

window.addEventListener('message', (e) => {
  if (e.source !== window) return;
  // Left behind by an extension that was reloaded since: the new copy answers now. Staying
  // quiet keeps this one from announcing a version that is no longer running.
  if (!chrome.runtime?.id) return;
  if (e.data?.type === 'qaddim:extension-hello') { announce(); return; }
  // The site found this copy older than the one it was built with: reload from disk. An unpacked
  // extension never updates itself, and 1.6.0 went on sending for weeks after 1.8.3 was in its
  // folder, because nothing asked Chrome to read the folder again.
  if (e.data?.type === 'qaddim:update') { chrome.runtime.sendMessage({ type: 'qaddim:update' }); return; }
  if (e.data?.type === 'qaddim:sync') {
    chrome.runtime.sendMessage({ type: 'qaddim:sync', session: e.data.session, profile: e.data.profile });
  }
});

announce();
