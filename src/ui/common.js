export async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw new Error("Pas de réponse de l'extension.");
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export function fmtTime(ts) {
  if (!ts) return '–';
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function historyLabel(h) {
  if (h.ok && h.dryRun) return '<span class="pill off">essai</span>';
  if (h.ok) return '<span class="pill">publié</span>';
  return '<span class="pill err">échec</span>';
}
