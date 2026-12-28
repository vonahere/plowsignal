(() => {
  const { config: cfg, engine } = PS;
  const $ = id => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } } };
  let state = null, request = 0;

  const inches = v => v === null ? 'n/a' : v > 0 && v < 0.1 ? '<0.1 in' : `${v.toFixed(1)} in`;
  const range = (a, b) => a === null ? 'n/a' : a.toFixed(1) === b.toFixed(1) ? inches(b) : `${a.toFixed(1)} to ${b.toFixed(1)} in`;
  const time = (sec, opts) => new Intl.DateTimeFormat('en-US', { timeZone: state.fc.timezone, ...opts }).format(new Date(sec * 1000));
  const hourLabel = sec => time(sec, { weekday: 'short', hour: 'numeric' });

  class UserError extends Error {}
  async function getJson(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(cfg.timeoutMs) });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.json();
  }
  async function lookupZip(zip) {
    try {
      const p = (await getJson(cfg.zipUrl + zip)).places[0];
      return { zip, name: `${p['place name']}, ${p['state abbreviation']}`, lat: +p.latitude, lon: +p.longitude };
    } catch (e) {
      if (e.status === 404) throw new UserError(`No US location found for ${zip}. Check the zip code and try again.`);
      throw new UserError('The zip code lookup is not responding. Try again in a minute.');
    }
  }
  async function loadOfficial(place) {
    const url = (await getJson(`${cfg.pointsUrl}${place.lat.toFixed(4)},${place.lon.toFixed(4)}`)).properties.forecastGridData;
    if (!url.startsWith('https://api.weather.gov/')) throw new Error('Unexpected forecast address');
    const p = (await getJson(url)).properties;
    return { snow: p.snowfallAmount, ice: p.iceAccumulation };
  }
  const query = (p, extra) => new URLSearchParams({ latitude: p.lat, longitude: p.lon, forecast_days: 8, timeformat: 'unixtime', timezone: 'auto', precipitation_unit: 'inch', ...extra });

  async function load(zip) {
    const mine = ++request, button = document.querySelector('#zip-form button');
    button.disabled = true; $('intro').hidden = true; $('result').hidden = true;
    setStatus(`Loading forecasts for ${zip}...`);
    try {
      const place = await lookupZip(zip);
      const fields = { hourly: 'snowfall,precipitation,temperature_2m,weather_code,wind_gusts_10m', temperature_unit: 'fahrenheit', wind_speed_unit: 'mph' };
      const separate = cfg.models.filter(m => m.from === 'ensemble');
      // The National Weather Service can take 10+ seconds, so the model forecast does not wait for it.
      const official = loadOfficial(place).catch(() => null);
      const alerts = getJson(`${cfg.alertsUrl}?point=${place.lat.toFixed(4)},${place.lon.toFixed(4)}`).then(a => a.features, () => null);
      const [fc, ens, ...extras] = await Promise.allSettled([
        getJson(`${cfg.forecastUrl}?${query(place, { ...fields, models: cfg.models.filter(m => !m.from).map(m => m.id).join() })}`),
        getJson(`${cfg.ensembleUrl}?${query(place, { hourly: 'snowfall', models: cfg.ensembles.map(m => m.id).join() })}`),
        ...separate.map(m => getJson(`${cfg.ensembleUrl}?${query(place, { ...fields, models: m.id })}`))
      ]);
      if (mine !== request) return;
      if (fc.status === 'rejected') throw new UserError(fc.reason.status === 429 ? 'The forecast service has hit its request limit. Try again later.' : 'The forecast service is not responding. Try again in a minute.');
      const raw = extras.reduce((r, x, i) => x.status === 'fulfilled' ? engine.mergeModel(r, x.value, separate[i].id) : r, fc.value);
      state = { place, now: Date.now() / 1000, fc: engine.parseForecast(raw, cfg.models), ens: ens.status === 'fulfilled' ? ens.value : null, alerts: undefined, official: undefined };
      store.set('ps-zip', zip); history.replaceState(null, '', `#${zip}`);
      $('result').hidden = false; setStatus(''); render();
      official.then(o => { if (mine === request) { state.official = o; render(); } });
      alerts.then(list => { if (mine === request) { state.alerts = list; renderAlerts(); } });
    } catch (e) {
      if (mine !== request) return;
      if (!(e instanceof UserError)) console.error(e);
      setStatus(e instanceof UserError ? e.message : 'Something went wrong showing this forecast. Try again.', true);
    } finally { if (mine === request) button.disabled = false; }
  }
  function setStatus(text, error = false) { $('status').textContent = text; $('status').className = error ? 'error' : ''; }

  const VERDICTS = {
    likely: t => `Likely to reach your ${t} in trigger`, split: t => `Could go either way on ${t} in`,
    disagree: t => `Forecasts disagree on ${t} in`, slight: t => `Slight chance of reaching ${t} in`, no: t => `Not expected to reach ${t} in`, unknown: () => 'Not enough model data'
  };
  const ICE = { high: 'High', possible: 'Possible', low: 'Low', unknown: 'No data' };

  function render() {
    const hours = +$('hours').value, trigger = +$('trigger').value, { fc, now, place } = state;
    const r = engine.windowRange(fc.times, now, hours);
    if (!r) { $('result').hidden = true; setStatus('This forecast is out of date. Search the zip code again.', true); return; }
    const s = engine.summarize(fc, r), curve = engine.cumulative(fc, r), ens = engine.ensembleChance(state.ens, cfg.ensembles, now, hours, trigger);
    const from = fc.times[r.start] - 3600, to = fc.times[r.end - 1], o = state.official;
    const nwsSnow = o ? engine.nwsTotal(o.snow, from, to) : null, nwsIce = o ? engine.nwsTotal(o.ice, from, to) : null;
    const ice = engine.iceRisk(fc, r), hit = engine.triggerTime(curve, trigger);
    const reach = s.rows.filter(x => x.total !== null && x.total >= trigger - 1e-6).length;

    renderAlerts();
    $('place').textContent = `${place.name} ${place.zip}`;
    document.title = `${place.name} ${place.zip} snow outlook | PlowSignal`;
    $('amount').textContent = inches(s.median);
    $('range').textContent = s.count ? `Models range ${range(s.min, s.max)}` : '';
    $('verdict').textContent = VERDICTS[engine.withOfficialSnow(engine.verdict(s, ens, trigger), nwsSnow, trigger)](trigger);
    $('verdict-detail').textContent = `${reach} of ${s.count} models reach ${trigger} in within this time frame.${nwsSnow ? ` The National Weather Service forecasts ${inches(nwsSnow.total)}.` : ''}`;
    $('chance-label').textContent = `Chance of ${trigger} in or more`;
    const pct = ens && Math.round(ens.chance * 100);
    $('chance').textContent = !ens ? 'Unavailable' : ens.chance > 0 && pct < 1 ? '<1%' : `${pct}%`;
    $('chance-note').textContent = ens ? `From ${ens.members} ensemble runs` : 'Ensemble data did not load';
    $('when').textContent = hit ? `Around ${hourLabel(hit)}` : 'Not reached';
    $('when-note').textContent = 'Based on the middle forecast';
    $('ice').textContent = ICE[engine.withOfficialIce(ice.level, nwsIce && nwsIce.total)];
    renderOfficial(nwsSnow, nwsIce);
    $('ice-note').textContent = ice.n ? `${ice.rain} of ${ice.n} models show freezing rain, ${ice.refreeze} show a refreeze` : '';
    $('compare').textContent = s.ai !== null && s.physics !== null ? `AI models point to ${inches(s.ai)}, traditional models to ${inches(s.physics)} (median of each group).` : '';
    renderModels(s, trigger); renderChart(curve, trigger); renderDays();
  }

  function renderOfficial(snow, ice) {
    const iceText = !ice ? 'not available' : ice.total < 0.005 ? 'none' : `${ice.total.toFixed(2)} in`;
    const until = [snow, ice].filter(x => x && !x.complete).map(x => x.until);
    $('nws').textContent = state.official === undefined ? 'Loading...' : !state.official || (!snow && !ice) ? 'Not available right now' : `Snow: ${snow ? inches(snow.total) : 'not available'}. Ice buildup: ${iceText}.`;
    $('nws-note').textContent = !snow && !ice ? '' : until.length ? `Amounts published only through ${hourLabel(Math.min(...until))}. Not part of the model total.` : 'Prepared by local forecasters. Not part of the model total.';
  }

  function renderAlerts() {
    const box = $('alerts'); box.replaceChildren();
    if (state.alerts === undefined) { box.append(el('p', { className: 'alert quiet', textContent: 'Checking National Weather Service alerts...' })); return; }
    if (!state.alerts) { box.append(el('p', { className: 'alert quiet', textContent: 'National Weather Service alerts did not load. Check weather.gov for warnings.' })); return; }
    state.alerts.map(a => a.properties).filter(p => /winter|snow|ice|freez|blizzard|frost|cold|squall|chill/i.test(p.event)).forEach(p => {
      const end = p.ends || p.expires;
      box.append(el('p', { className: 'alert' }, el('strong', { textContent: p.event }), end ? ` until ${time(Date.parse(end) / 1000, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}` : '', ' (National Weather Service)'));
    });
  }

  function renderModels(s, trigger) {
    const top = Math.max(trigger * 1.25, s.max || 0);
    $('models').replaceChildren(...s.rows.map(x => {
      const li = el('li', {}, el('span', {}, x.name, el('small', { textContent: x.by })));
      if (x.total === null) { li.append(el('span', { className: 'none', textContent: x.partial ? `${inches(x.partial.total)} through ${hourLabel(x.partial.until)}, where its data ends. Not counted.` : 'No data available' })); return li; }
      const bar = el('i', { className: x.kind }), mark = el('u');
      bar.style.width = `${x.total / top * 100}%`; mark.style.left = `${trigger / top * 100}%`;
      li.append(el('span', { className: 'track', title: `${x.name}: ${inches(x.total)}` }, bar, mark), el('b', { textContent: inches(x.total) }));
      return li;
    }));
  }

  function renderChart(curve, trigger) {
    const box = $('chart'); box.replaceChildren();
    if (!curve.length) { box.textContent = 'No model covers this full time frame.'; return; }
    const W = Math.max(280, box.clientWidth), H = 260, L = 34, R = 12, T = 12, B = 28;
    const top = Math.max(trigger * 1.25, curve[curve.length - 1].max * 1.05), step = [0.5, 1, 2, 5, 10, 20].find(v => top / v <= 6) || 50;
    const x = i => L + (W - L - R) * i / (curve.length - 1), y = v => H - B - (H - T - B) * v / top;
    const svg = (tag, a, text) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in a) n.setAttribute(k, a[k]); if (text) n.textContent = text; return n; };
    const last = curve[curve.length - 1];
    const root = svg('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Running snow total. Middle forecast ends at ${inches(last.mid)}, models range ${range(last.min, last.max)}.` });
    for (let v = 0; v <= top; v += step) root.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: v ? 'var(--line)' : 'var(--axis)' }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, String(v)));
    const ticks = W < 500 ? 3 : 6;
    for (let k = 0; k < ticks; k++) { const i = Math.round(k * (curve.length - 1) / (ticks - 1)); root.append(svg('text', { x: x(i), y: H - 8, 'text-anchor': k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle' }, hourLabel(curve[i].time))); }
    const pts = key => curve.map((p, i) => `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`);
    root.append(svg('polygon', { points: [...pts('max'), ...pts('min').reverse()].join(' '), fill: 'var(--band)' }),
      svg('line', { x1: L, x2: W - R, y1: y(trigger), y2: y(trigger), stroke: 'var(--ink)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }),
      svg('text', { x: L + 6, y: y(trigger) - 6 }, `${trigger} in trigger`),
      svg('polyline', { points: pts('mid').join(' '), fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
    const cross = svg('line', { y1: T, y2: H - B, stroke: 'var(--axis)', visibility: 'hidden' }), tip = el('div', { className: 'tip', hidden: true });
    root.append(cross); box.append(root, tip);
    root.addEventListener('pointermove', e => {
      const b = root.getBoundingClientRect(), i = Math.max(0, Math.min(curve.length - 1, Math.round(((e.clientX - b.left) * W / b.width - L) / (W - L - R) * (curve.length - 1)))), p = curve[i];
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      tip.hidden = false; tip.textContent = `${hourLabel(p.time)}: ${inches(p.mid)} (${range(p.min, p.max)})`;
      tip.style.left = `${Math.max(0, Math.min(W - tip.offsetWidth, x(i) - tip.offsetWidth / 2))}px`;
    });
    root.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
  }

  function renderDays() {
    const temp = v => v === null ? 'n/a' : `${Math.round(v)}°`;
    $('days').replaceChildren(...engine.daily(state.fc, state.now, 7).map((d, i) => el('tr', {},
      el('th', { scope: 'row', textContent: i ? time(d.noon, { weekday: 'short', month: 'short', day: 'numeric' }) : 'Rest of today' }),
      ...[inches(d.median), range(d.min, d.max), `${temp(d.low)} / ${temp(d.high)}`, d.gust === null ? 'n/a' : `${Math.round(d.gust)} mph`, ICE[d.ice.level]].map(t => el('td', { textContent: t })))));
  }

  $('zip-form').addEventListener('submit', e => {
    e.preventDefault();
    const zip = $('zip').value.trim();
    if (!/^\d{5}$/.test(zip)) { setStatus('Enter a 5-digit US zip code.', true); $('zip').focus(); return; }
    load(zip);
  });
  $('hours').addEventListener('change', render);
  $('trigger').addEventListener('change', () => { store.set('ps-trigger', $('trigger').value); render(); });
  let resize; addEventListener('resize', () => { clearTimeout(resize); resize = setTimeout(() => { if (state && !$('result').hidden) render(); }, 150); });

  const savedTrigger = store.get('ps-trigger');
  if ([...$('trigger').options].some(o => o.value === savedTrigger)) $('trigger').value = savedTrigger;
  const first = [location.hash.slice(1), store.get('ps-zip')].find(z => /^\d{5}$/.test(z || ''));
  if (first) { $('zip').value = first; load(first); }
})();
