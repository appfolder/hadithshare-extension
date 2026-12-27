// Document hors écran (Chrome) : fabrique les images des cartes dans un cadre invisible.
import { renderInFrame } from '../lib/frame-render.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || msg?.target !== 'offscreen' || msg.type !== 'renderCard') return false;
  renderInFrame(msg.url)
    .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
    .catch((e) => sendResponse({ ok: false, error: e.message }));
  return true;
});
