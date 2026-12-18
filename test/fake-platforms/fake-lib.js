// Outils des fausses pages de réseaux (tests seulement) : éditeurs qui acceptent le collage
// comme les vrais (texte et images), et envoi du contenu publié au serveur de test.
window.fake = {
  q: new URLSearchParams(location.search),
  editor(el, { onFile } = {}) {
    el.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); onFile?.(files[0]); return; }
      const txt = e.clipboardData?.getData('text/plain');
      if (txt) { e.preventDefault(); el.innerText = txt; el.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    return el;
  },
  preview(container, file, delay = 400) {
    setTimeout(() => { const img = document.createElement('img'); img.src = URL.createObjectURL(file); img.width = 60; container.appendChild(img); }, delay);
  },
  async report(data) {
    const f = data.file;
    const body = { ...data, file: f ? { name: f.name, size: f.size, type: f.type } : null };
    await fetch('/__test/posted', { method: 'POST', body: JSON.stringify(body) });
  },
  el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; },
};
