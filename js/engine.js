// Forecast math only: no network and no page access, so tests/index.html can check it.
window.PS = window.PS || {};
PS.engine = (() => {
  const FREEZING_CODES = new Set([56, 57, 66, 67]); // WMO freezing drizzle and freezing rain
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const sum = a => a.reduce((x, y) => x + y, 0);

  function median(values) {
    if (!values.length) return null;
    const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Adds a model fetched on its own, matching hours by timestamp.
  function mergeModel(raw, extra, id) {
    const at = new Map(extra.hourly.time.map((t, i) => [t, i]));
    const hourly = { ...raw.hourly };
    for (const [key, values] of Object.entries(extra.hourly)) {
      if (key !== 'time') hourly[`${key}_${id}`] = raw.hourly.time.map(t => at.has(t) ? values[at.get(t)] : null);
    }
    return { ...raw, hourly };
  }

  function parseForecast(raw, models) {
    const h = raw.hourly;
    const pick = (v, id) => h[`${v}_${id}`] || [];
    return {
      times: h.time, timezone: raw.timezone,
      models: models.map(m => ({
        ...m, snow: pick('snowfall', m.id), precip: pick('precipitation', m.id),
        temp: pick('temperature_2m', m.id), code: pick('weather_code', m.id), gust: pick('wind_gusts_10m', m.id)
      }))
    };
  }

  // Hourly amounts cover the hour ENDING at each timestamp, so the first one after now is the current hour.
  function windowRange(times, nowSec, hours) {
    const start = times.findIndex(t => t > nowSec);
    if (start < 0 || start + hours > times.length) return null;
    return { start, end: start + hours };
  }

  // null when a model does not cover the whole range: a partial total would look like a low forecast.
  function total(values, r) {
    const part = values.slice(r.start, r.end);
    return part.length === r.end - r.start && part.every(isNum) ? sum(part) : null;
  }

  // What a model shows before its data runs out, for display only: never part of the combined numbers.
  function partial(fc, values, r) {
    let i = r.start, run = 0;
    while (i < r.end && isNum(values[i])) run += values[i++];
    return i === r.start || i === r.end ? null : { total: run, until: fc.times[i - 1] };
  }

  function summarize(fc, r) {
    const rows = fc.models.map(m => ({ id: m.id, name: m.name, by: m.by, kind: m.kind, total: total(m.snow, r), partial: partial(fc, m.snow, r) }));
    const vals = rows.filter(x => x.total !== null).map(x => x.total);
    const of = kind => median(rows.filter(x => x.kind === kind && x.total !== null).map(x => x.total));
    return {
      rows, count: vals.length, median: median(vals), ai: of('ai'), physics: of('physics'),
      min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null
    };
  }

  function cumulative(fc, r) {
    const curves = fc.models.filter(m => total(m.snow, r) !== null).map(m => {
      let run = 0;
      return m.snow.slice(r.start, r.end).map(v => (run += v));
    });
    if (!curves.length) return [];
    return fc.times.slice(r.start, r.end).map((time, i) => {
      const at = curves.map(c => c[i]);
      return { time, mid: median(at), min: Math.min(...at), max: Math.max(...at) };
    });
  }

  const triggerTime = (curve, trigger) => (curve.find(p => p.mid >= trigger - 1e-6) || {}).time || null;

  // Each ensemble system counts equally, so 50-member systems do not outvote 30-member ones.
  function ensembleChance(raw, systems, nowSec, hours, trigger) {
    const r = raw && raw.hourly && windowRange(raw.hourly.time, nowSec, hours);
    if (!r) return null;
    const shares = [];
    let members = 0;
    for (const s of systems) {
      const totals = Object.keys(raw.hourly)
        .filter(k => k === `snowfall_${s.suffix}` || (k.startsWith('snowfall_member') && k.endsWith(`_${s.suffix}`)))
        .map(k => total(raw.hourly[k], r)).filter(v => v !== null);
      if (!totals.length) continue;
      members += totals.length;
      shares.push(totals.filter(v => v >= trigger - 1e-6).length / totals.length);
    }
    return shares.length ? { chance: sum(shares) / shares.length, members, systems: shares.length } : null;
  }

  // Air-temperature estimate, not a pavement forecast.
  function iceFlags(m, r) {
    let freezingRain = false, refreeze = false;
    for (let i = r.start; i < r.end; i++) {
      const t = m.temp[i], p = m.precip[i], s = m.snow[i];
      if (!isNum(t)) continue;
      if (FREEZING_CODES.has(m.code[i]) || (isNum(p) && p >= 0.01 && s === 0 && t <= 32)) freezingRain = true;
      const from = Math.max(0, i - 6);
      const warm = m.temp.slice(from, i).some(v => isNum(v) && v > 33);
      const wet = sum(m.precip.slice(from, i).filter(isNum)) >= 0.02;
      if (t <= 32 && warm && wet) refreeze = true;
    }
    return { freezingRain, refreeze };
  }

  function iceRisk(fc, r) {
    const flags = fc.models.filter(m => total(m.temp, r) !== null && total(m.precip, r) !== null).map(m => iceFlags(m, r));
    const n = flags.length, rain = flags.filter(f => f.freezingRain).length, re = flags.filter(f => f.refreeze).length;
    if (!n) return { level: 'unknown', n, rain, refreeze: re };
    const level = rain / n >= 0.5 ? 'high' : rain > 0 || re / n >= 1 / 3 ? 'possible' : 'low';
    return { level, n, rain, refreeze: re };
  }

  // National Weather Service periods look like "2026-12-28T12:00:00+00:00/PT6H", with amounts in mm.
  function nwsPeriod(validTime) {
    const [from, length] = validTime.split('/');
    const d = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(length || '');
    const start = Date.parse(from) / 1000;
    if (!d || !isNum(start)) return null;
    return { start, end: start + (+d[1] || 0) * 86400 + (+d[2] || 0) * 3600 + (+d[3] || 0) * 60 };
  }

  // Inches between two times. A period only partly inside is counted by its share of hours.
  // "until" is where the published amounts stop, which can be before the end of the time frame.
  function nwsTotal(layer, from, to) {
    let run = 0, until = null;
    for (const v of (layer && layer.values) || []) {
      const p = nwsPeriod(v.validTime);
      if (!p || !isNum(v.value) || p.end <= from || p.start >= to) continue;
      if (p.start > (until === null ? from : until)) break; // gap in the forecast
      run += v.value / 25.4 * (Math.min(p.end, to) - Math.max(p.start, from)) / (p.end - p.start);
      until = Math.min(p.end, to);
    }
    return until === null ? null : { total: run, until, complete: until >= to };
  }

  // An official ice forecast can raise the model estimate, never lower it.
  function withOfficialIce(level, inches) {
    if (!isNum(inches) || inches < 0.005) return level;
    return inches >= 0.1 || level === 'high' ? 'high' : 'possible';
  }

  function verdict(summary, ens, trigger) {
    if (!summary.count) return 'unknown';
    const share = summary.rows.filter(x => x.total !== null && x.total >= trigger - 1e-6).length / summary.count;
    const score = ens ? (share + ens.chance) / 2 : share;
    return score >= 0.65 ? 'likely' : score >= 0.35 ? 'split' : score >= 0.1 ? 'slight' : 'no';
  }

  // Flags when the official forecast and the models land on opposite sides of the trigger.
  // A partial official total can prove the trigger is reached, but not that it is missed.
  function withOfficialSnow(call, official, trigger) {
    if (!official) return call;
    const reaches = official.total >= trigger - 1e-6;
    if (reaches && (call === 'no' || call === 'slight')) return 'disagree';
    if (!reaches && official.complete && call === 'likely') return 'disagree';
    return call;
  }

  function daily(fc, nowSec, count) {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: fc.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const days = [];
    fc.times.forEach((t, i) => {
      if (t <= nowSec) return;
      const key = fmt.format(new Date((t - 1) * 1000));
      const last = days[days.length - 1];
      if (last && last.key === key) last.end = i + 1;
      else days.push({ key, start: i, end: i + 1 });
    });
    return days.slice(0, count).map(d => {
      const covered = field => fc.models.filter(m => total(m[field], d) !== null).map(m => m[field].slice(d.start, d.end));
      const s = summarize(fc, d);
      return {
        key: d.key, noon: fc.times[Math.floor((d.start + d.end - 1) / 2)], median: s.median, min: s.min, max: s.max, count: s.count,
        low: median(covered('temp').map(a => Math.min(...a))), high: median(covered('temp').map(a => Math.max(...a))),
        gust: median(covered('gust').map(a => Math.max(...a))), ice: iceRisk(fc, d)
      };
    });
  }

  return { median, mergeModel, parseForecast, windowRange, total, summarize, cumulative, triggerTime, ensembleChance, iceRisk, nwsTotal, withOfficialIce, withOfficialSnow, verdict, daily };
})();
