// The footer's storage sentence (#store-note), kept true. In the app main.js adds ' and synced to
// your Claude account' in #sync-note after it when it is; then follows a full stop.
import { onSite } from './links.js';

export function footerNote(store) {
  const el = document.getElementById('store-note');
  if (!el) return;
  el.textContent = store.localOk ? 'Progress is saved in this browser'
    : store.syncState === 'synced' ? 'Progress is saved'
      : onSite() ? 'New progress cannot be saved in this browser and is lost when you leave this page'
        : 'Progress is not being saved and will be lost when you close the page. Copy progress on the Progress page keeps a backup';
}
