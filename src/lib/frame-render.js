// Rendu d'une carte par le navigateur, sans onglet : la page {site}/render/card/… est chargée dans
// un cadre invisible, où content/card-render.js (déclaré dans le manifeste) fabrique le PNG.
// Chrome : le cadre est dans un document hors écran (offscreen/offscreen.html), car un service
// worker n'a pas de page. Firefox : directement dans la page d'arrière-plan.

export const FRAME_TIMEOUT_MS = 20000;
const START_TIMEOUT_MS = 4000; // page chargée mais script absent : page d'erreur, site injoignable

/** Data URL du PNG 1080 × 1080, ou une erreur. */
export function renderInFrame(url, timeoutMs = FRAME_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    const name = `hadithshare-render-${crypto.randomUUID()}`;
    const timers = [];
    const end = (fn, value) => {
      timers.forEach(clearTimeout);
      window.removeEventListener('message', onMessage);
      frame.remove();
      fn(value);
    };
    let started = false;
    const onMessage = (event) => {
      if (event.source !== frame.contentWindow || event.origin !== new URL(url).origin || event.data?.hadithshareRender !== name) return;
      if (event.data.started) { started = true; return; }
      const { result } = event.data;
      if (result?.ok && /^data:image\/png;base64,/.test(result.dataUrl)) end(resolve, result.dataUrl);
      else end(reject, new Error(result?.error || 'render'));
    };
    window.addEventListener('message', onMessage);
    timers.push(setTimeout(() => end(reject, new Error('timeout')), timeoutMs));
    frame.addEventListener('load', () => {
      timers.push(setTimeout(() => { if (!started) end(reject, new Error('page')); }, START_TIMEOUT_MS));
    });
    frame.name = name;
    frame.width = 1080;
    frame.height = 1080;
    frame.src = url;
    document.body.append(frame);
    frame.getBoundingClientRect();
  });
}

let creating = null;
let closing = null;
let pending = 0;

/** Même chose depuis l'arrière-plan de l'extension, quel que soit le navigateur. */
export async function renderCardLocally(url) {
  if (typeof document !== 'undefined') return renderInFrame(url); // Firefox
  if (!chrome.offscreen) throw new Error('offscreen');
  pending++;
  try {
    await closing;
    creating ||= (async () => {
      if (await chrome.offscreen.hasDocument()) return;
      await chrome.offscreen.createDocument({
        url: 'src/offscreen/offscreen.html',
        reasons: ['IFRAME_SCRIPTING'],
        justification: 'Render the hadith card as a PNG image in the browser, without opening a tab.',
      });
    })().finally(() => { creating = null; });
    await creating;
    const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'renderCard', url });
    if (!res?.ok) throw new Error(res?.error || 'offscreen');
    return res.dataUrl;
  } finally {
    // Dernier rendu en cours : le document hors écran est fermé, il ne reste rien en mémoire.
    if (--pending === 0) await (closing = chrome.offscreen.closeDocument().catch(() => {}));
  }
}
