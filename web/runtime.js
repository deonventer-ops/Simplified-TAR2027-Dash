// A small stand-in for the Claude dashboard runtime that page.html and export.js were written for:
// named calculations over the data, redrawn whenever a filter changes.
window.dash = (() => {
  const calcs = {}, draws = [], listeners = [];
  let rows = null, params = {}, cache = {}, queued = false;
  const data = (name) => {
    if (!rows) return {status: 'loading'};
    if (rows[name]) return {status: 'ok', data: rows[name]};
    if (!cache[name]) {
      try { cache[name] = {status: 'ok', data: calcs[name].fn(...calcs[name].inputs.map((i) => data(i).data))}; }
      catch (e) { console.error(name, e); cache[name] = {status: 'error'}; }
    }
    return cache[name];
  };
  const paint = () => {
    queued = false;
    if (!rows) return;
    listeners.forEach((fn) => fn());
    draws.forEach(([name, fn]) => document.querySelectorAll(`[data-draw="${name}"]`).forEach((el) => fn(el)));
  };
  const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  let width = window.innerWidth;
  addEventListener('resize', () => { if (window.innerWidth !== width) { width = window.innerWidth; redraw(); } });
  return {
    colors: ['var(--chart-1)'],
    calc: (name, c) => { calcs[name] = c; },
    draw: (name, fn) => { draws.push([name, fn]); },
    onData: (fn) => { listeners.push(fn); },
    data,
    params: () => params,
    setParams: (next) => {
      params = {...params, ...next};
      Object.keys(params).forEach((k) => { if (params[k] === null) delete params[k]; });
      cache = {}; redraw();
    },
    setLink: (id) => { try { history.replaceState(null, '', '#' + id); } catch { /* refused inside a file preview */ } },
    load: (d) => { rows = d; cache = {}; redraw(); }
  };
})();
window.claude = {
  use: async (what) => what !== 'downloads' ? null : {
    save: async ({filename, data}) => {
      const a = document.createElement('a'), url = URL.createObjectURL(data);
      a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }
};
