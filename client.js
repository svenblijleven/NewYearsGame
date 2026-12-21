// Koppelt het scorebord aan de server: live gegevens, opslaan en herstel na een herstart.
(() => {
  const role = location.pathname === '/gastheer' ? 'host' : location.pathname === '/tv' ? 'tv' : 'guest';
  let all = {}, ready = false, mine = {}; const subs = [];
  const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const doc = p => { const v = all[p]; return { id: p.split('/').pop(), exists: !!v, data: () => copy(v), metadata: { fromCache: false } }; };
  const col = c => ({ docs: Object.keys(all).filter(k => k.startsWith(c + '/')).map(doc) });
  const post = (path, data, q = '') => fetch('/db' + (role === 'guest' ? '?guest=1' : q), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, data }) }).then(r => { if (r.status === 403 && role === 'host') location.reload(); if (!r.ok) throw new Error(r.status); });
  const fire = p => subs.forEach(s => { if (!p || p === s.p || p.startsWith(s.p + '/')) s.f(s.get()); });
  const sub = (p, get, f) => { const s = { p, get, f }; subs.push(s); if (ready) setTimeout(() => f(get())); return () => subs.splice(subs.indexOf(s), 1); };
  const keep = boot => { if (role !== 'host') return; try { localStorage.antwoorden = JSON.stringify({ boot, g: Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith('guesses/'))) }); } catch (e) {} };
  let boot;
  const es = new EventSource('/events?role=' + role);
  es.addEventListener('init', async e => {
    const m = JSON.parse(e.data); let old = {}; try { old = JSON.parse(localStorage.antwoorden) || {}; } catch (x) {}
    all = m.all; boot = m.boot;
    if (role === 'host' && old.boot && old.boot !== boot) { // server is herstart: zet alles terug
      const back = { ...(old.g || {}), ...mine };
      for (const k in back) if (!all[k]) { all[k] = back[k]; try { await post(k, back[k], '?absent=1'); } catch (x) {} }
    }
    keep(boot); ready = true; fire();
  });
  es.addEventListener('change', e => { const { p, d } = JSON.parse(e.data); if (d === null) delete all[p]; else all[p] = d; if (p.startsWith('guesses/')) keep(boot); fire(p); });
  if (role !== 'guest') setInterval(() => fetch('/ping').catch(() => {}), 240000); // houdt de gratis server wakker
  const db = {
    doc: p => ({
      get: async () => { const r = await fetch('/db?path=' + encodeURIComponent(p)); if (!r.ok) throw new Error(r.status); const { d } = await r.json(); if (d) all[p] = d; else delete all[p]; return doc(p); },
      set: async d => { await post(p, d); if (role === 'host') mine[p] = copy(d); all[p] = copy(d); },
      delete: async () => { await post(p, null); delete mine[p]; delete all[p]; if (p.startsWith('guesses/')) keep(boot); },
      onSnapshot: f => sub(p, () => doc(p), f)
    }),
    collection: c => ({ get: async () => { while (!ready) await new Promise(k => setTimeout(k, 50)); return col(c); }, onSnapshot: f => sub(c, () => col(c), f) })
  };
  const downloads = { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } };
  window.claude = { use: async n => ({ db, downloads, user: { isOwner: async () => role === 'host' } })[n] || null };
})();
