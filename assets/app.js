/* Run Dashboard: renders Garmin data (data/garmin_data.js) and race calendars (data/races.js). */
(function () {
  "use strict";

  // ---------- small utils ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const DAY = 86400000;
  const parseDate = (s) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const fmtDur = (sec) => {
    sec = Math.round(sec || 0);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  };
  const fmtPace = (minPerKm) => {
    if (!isFinite(minPerKm) || minPerKm <= 0) return "–";
    let m = Math.floor(minPerKm), s = Math.round((minPerKm - m) * 60);
    if (s === 60) { m += 1; s = 0; }
    return `${m}:${String(s).padStart(2, "0")}`;
  };
  const fmtNum = (n, d = 0) => (n == null || !isFinite(n) ? "–" : n.toLocaleString("en-SG", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const shortDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  // ---------- theme ----------
  const themeBtn = $("#themeBtn");
  function applyTheme(t) {
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
    else document.documentElement.removeAttribute("data-theme");
    themeBtn.textContent = t === "light" ? "Light" : t === "dark" ? "Dark" : "Auto theme";
  }
  let theme = store.get("theme", "auto");
  applyTheme(theme);
  themeBtn.addEventListener("click", () => {
    theme = theme === "auto" ? "light" : theme === "light" ? "dark" : "auto";
    store.set("theme", theme); applyTheme(theme); renderGarmin();
  });
  if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => renderGarmin());

  // ---------- tabs ----------
  function showTab(name) {
    $$("nav.tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    $$("section.tab").forEach((s) => s.classList.toggle("active", s.id === "tab-" + name));
    store.set("tab", name);
    if (name === "garmin") renderGarmin();
    if (name === "log") renderLog();
    if (name === "planner") renderPlanner();
    if (name === "roadmap") renderRoadmap();
  }
  $$("nav.tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

  // ---------- stars (race wishlist, per browser) ----------
  let stars = new Set(store.get("starredRaces", []));
  const raceId = (r) => r.date + "|" + r.name;
  function toggleStar(id) {
    stars.has(id) ? stars.delete(id) : stars.add(id);
    store.set("starredRaces", Array.from(stars));
    renderRaces(); renderMyRaces();
  }

  // =====================================================================
  // GARMIN
  // =====================================================================
  const G = window.GARMIN_DATA || { activities: [], daily: [], sleep: [], hrv: [], source: "missing" };
  // Shared (hosted) copy without your Garmin file: show only the race planner tabs.
  const IS_LOCAL = location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const PUBLIC = G.source === "missing" && !IS_LOCAL;
  if (PUBLIC) { ["garmin", "log"].forEach((t) => { const b = document.querySelector(`nav.tabs button[data-tab="${t}"]`); if (b) b.hidden = true; }); document.documentElement.classList.add("public"); }
  G.activities.forEach((a) => { a._d = new Date(a.start); });
  let range = 90, atype = "running";
  const charts = {};

  $$("#rangeSeg button").forEach((b) => b.addEventListener("click", () => {
    $$("#rangeSeg button").forEach((x) => x.classList.toggle("on", x === b));
    range = Number(b.dataset.days); renderGarmin();
  }));
  $$("#typeSeg button").forEach((b) => b.addEventListener("click", () => {
    $$("#typeSeg button").forEach((x) => x.classList.toggle("on", x === b));
    atype = b.dataset.type; renderGarmin();
  }));

  const isType = (a, t) => {
    if (t === "all") return true;
    const k = (a.type || "").toLowerCase();
    if (t === "running") return k.includes("run");
    if (t === "cycling") return k.includes("cycl") || k.includes("bik") || k.includes("ride");
    return k === t;
  };
  const since = (days) => (days ? new Date(today.getTime() - (days - 1) * DAY) : new Date(0));
  const inRange = (d, days) => d >= since(days);

  function banner() {
    const el = $("#garminBanner");
    if (G.source === "sample") {
      el.innerHTML = `<div class="banner"><div><b>Sample data.</b> These charts use made-up numbers. To see your own, put your Garmin Personal API key in <code>.env</code> and run <code>uv run sync_garmin.py</code>, then reload this page.</div></div>`;
    } else if (G.source === "missing") {
      el.innerHTML = `<div class="banner"><div><b>No Garmin data yet.</b> Run <code>uv run sync_garmin.py</code> (or <code>--sample</code>) to create <code>data/garmin_data.js</code>.</div></div>`;
    } else el.innerHTML = "";
    if (G.generatedAt) {
      const d = new Date(G.generatedAt);
      $("#syncMeta").textContent = `Last synced ${shortDate(d)} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
  }

  function kpi(label, value, unit, sub) {
    return `<div class="kpi"><div class="label">${esc(label)}</div><div class="value">${value}${unit ? `<small>${esc(unit)}</small>` : ""}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
  }

  function avg(arr) { const v = arr.filter((x) => x != null && isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }

  function renderKpis(acts, prevActs) {
    const dist = acts.reduce((s, a) => s + (a.distanceKm || 0), 0);
    const prevDist = prevActs.reduce((s, a) => s + (a.distanceKm || 0), 0);
    const time = acts.reduce((s, a) => s + (a.durationSec || 0), 0);
    const withDist = acts.filter((a) => a.distanceKm > 0.5);
    const tDist = withDist.reduce((s, a) => s + a.distanceKm, 0), tTime = withDist.reduce((s, a) => s + a.durationSec, 0);
    let speedKpi;
    if (atype === "cycling") speedKpi = kpi("Avg speed", fmtNum(tTime ? tDist / (tTime / 3600) : null, 1), "km/h");
    else speedKpi = kpi("Avg pace", fmtPace(tDist ? tTime / 60 / tDist : NaN), "/km", atype === "all" ? "across all activities with distance" : "");
    let delta = "";
    if (range && prevDist > 0) {
      const p = ((dist - prevDist) / prevDist) * 100;
      delta = `${p >= 0 ? "▲" : "▼"} ${Math.abs(p).toFixed(0)}% vs previous ${range} days`;
    }
    const vo2 = G.activities.filter((a) => a.vo2max).slice(-1)[0];
    const recentRhr = avg(G.daily.slice(-7).map((d) => d.restingHr));
    $("#kpis").innerHTML = [
      kpi("Distance", fmtNum(dist, dist < 100 ? 1 : 0), "km", delta),
      kpi("Activities", fmtNum(acts.length), "", `${fmtNum(time / 3600, 1)} hours total`),
      speedKpi,
      kpi("Avg heart rate", fmtNum(avg(acts.map((a) => a.avgHr))), "bpm"),
      kpi("Resting HR", fmtNum(recentRhr), "bpm", "7-day average"),
      kpi("VO2 max", vo2 ? fmtNum(vo2.vo2max, 0) : "–", "", vo2 ? `from ${shortDate(vo2._d)}` : "not reported"),
    ].join("");
  }

  function baseOpts(extra) {
    const text = css("--text-2"), grid = css("--grid");
    return Object.assign({
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: css("--surface"), titleColor: css("--text"), bodyColor: css("--text"), borderColor: css("--border"), borderWidth: 1, padding: 10, displayColors: true, boxPadding: 4 },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: text, maxRotation: 0, autoSkip: true, maxTicksLimit: 8, font: { size: 11 } }, border: { color: css("--border") } },
        y: { grid: { color: grid }, ticks: { color: text, font: { size: 11 } }, border: { display: false } },
      },
    }, extra || {});
  }

  function draw(id, config) {
    if (charts[id]) charts[id].destroy();
    const canvas = document.getElementById(id);
    const box = canvas.parentElement;
    const empty = box.querySelector(".empty");
    if (!config) { canvas.style.display = "none"; if (!empty) box.insertAdjacentHTML("beforeend", '<div class="empty">No data for this period</div>'); return; }
    canvas.style.display = ""; if (empty) empty.remove();
    if (!window.Chart) { canvas.style.display = "none"; box.insertAdjacentHTML("beforeend", '<div class="empty">Chart library missing (assets/chart.umd.js).</div>'); return; }
    charts[id] = new Chart(canvas, config);
  }

  function rolling(values, n) {
    return values.map((_, i) => {
      const w = values.slice(Math.max(0, i - n + 1), i + 1).filter((v) => v != null);
      return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null;
    });
  }

  function weekly(acts) {
    const start = range ? since(range) : (acts[0] ? new Date(acts[0]._d) : today);
    const mon = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    const weeks = new Map();
    for (let w = mon(start); w <= today; w = new Date(w.getTime() + 7 * DAY)) weeks.set(iso(w), 0);
    acts.forEach((a) => { const k = iso(mon(a._d)); if (weeks.has(k)) weeks.set(k, weeks.get(k) + (a.distanceKm || 0)); });
    const keys = Array.from(weeks.keys());
    if (!keys.length) return null;
    const color = css("--series-1");
    return {
      type: "bar",
      data: { labels: keys.map((k) => shortDate(parseDate(k))), datasets: [{ label: "Distance (km)", data: keys.map((k) => +weeks.get(k).toFixed(1)), backgroundColor: color, borderRadius: 4, borderSkipped: "start", maxBarThickness: 28 }] },
      options: baseOpts({ plugins: Object.assign(baseOpts().plugins, { tooltip: Object.assign(baseOpts().plugins.tooltip, { callbacks: { title: (it) => "Week of " + it[0].label, label: (it) => ` ${it.raw} km` } }) }) }),
    };
  }

  function paceChart() {
    const runs = G.activities.filter((a) => isType(a, "running") && a.distanceKm >= 1 && inRange(a._d, range));
    if (!runs.length) return null;
    const pace = runs.map((a) => +(a.durationSec / 60 / a.distanceKm).toFixed(2));
    const o = baseOpts();
    o.scales.y.reverse = true;
    o.scales.y.ticks.callback = (v) => fmtPace(v);
    o.plugins.tooltip.callbacks = {
      title: (it) => { const r = runs[it[0].dataIndex]; return `${r.name}, ${shortDate(r._d)}`; },
      label: (it) => it.datasetIndex === 0 ? ` Pace ${fmtPace(it.raw)} /km (${runs[it.dataIndex].distanceKm} km)` : ` 5-run avg ${fmtPace(it.raw)} /km`,
    };
    return {
      type: "line",
      data: {
        labels: runs.map((r) => shortDate(r._d)),
        datasets: [
          { label: "Pace", data: pace, showLine: false, pointRadius: 3.5, pointHoverRadius: 6, pointBackgroundColor: css("--series-1"), pointBorderColor: css("--surface"), pointBorderWidth: 1 },
          { label: "5-run average", data: rolling(pace, 5), borderColor: css("--series-2"), borderWidth: 2, pointRadius: 0, tension: 0.3 },
        ],
      },
      options: o,
    };
  }

  function dailyLine(rows, key, unit, avgN) {
    const pts = rows.filter((r) => r[key] != null && inRange(parseDate(r.date), range));
    if (!pts.length) return null;
    const vals = pts.map((r) => r[key]);
    const ds = [{ label: unit, data: vals, showLine: false, pointRadius: pts.length > 120 ? 1.5 : 2.5, pointBackgroundColor: css("--series-1"), pointBorderWidth: 0 }];
    if (avgN) ds.push({ label: `${avgN}-day avg`, data: rolling(vals, avgN), borderColor: css("--series-2"), borderWidth: 2, pointRadius: 0, tension: 0.3 });
    const o = baseOpts();
    o.plugins.tooltip.callbacks = { label: (it) => ` ${it.dataset.label}: ${fmtNum(it.raw, key === "hours" ? 1 : 0)}` };
    return { type: "line", data: { labels: pts.map((r) => shortDate(parseDate(r.date))), datasets: ds }, options: o };
  }

  function sleepChart() {
    const pts = G.sleep.filter((r) => r.hours != null && inRange(parseDate(r.date), range));
    if (!pts.length) return null;
    const o = baseOpts();
    o.scales.y.suggestedMin = 4;
    o.plugins.tooltip.callbacks = { label: (it) => { const r = pts[it.dataIndex]; return ` ${fmtNum(r.hours, 1)} h` + (r.score ? `, score ${r.score}` : ""); } };
    return { type: "bar", data: { labels: pts.map((r) => shortDate(parseDate(r.date))), datasets: [{ label: "Sleep (h)", data: pts.map((r) => r.hours), backgroundColor: css("--series-3"), borderRadius: 3, borderSkipped: "start", maxBarThickness: 14 }] }, options: o };
  }

  function renderBest() {
    const bands = [["1 km", "1000"], ["1 mile", "1609"], ["5K", "5000"], ["10K", "10000"], ["Half marathon", "21097"], ["Marathon", "42195"]];
    const runs = G.activities.filter((a) => isType(a, "running") && a.best && !/treadmill|indoor|virtual/i.test(a.type));
    const cut = new Date(today.getTime() - 90 * DAY);
    const bestOf = (list, k) => list.reduce((b, a) => (a.best[k] && (!b || a.best[k] < b.best[k]) ? a : b), null);
    const rows = bands.map(([label, k]) => {
      const all = bestOf(runs, k), rec = bestOf(runs.filter((a) => a._d >= cut), k);
      if (!all) return `<tr><td>${label}</td><td colspan="2" class="meta">No effort this long yet</td></tr>`;
      return `<tr class="click" data-id="${esc(all.id)}"><td>${label}</td><td class="num"><b>${fmtDur(all.best[k])}</b> <span class="meta">${shortDate(all._d)} ${String(all._d.getFullYear()).slice(2)}</span></td><td class="num">${rec ? fmtDur(rec.best[k]) : "–"}</td></tr>`;
    });
    $("#bestTable").innerHTML = runs.length
      ? `<thead><tr><th>Distance</th><th class="num">All-time best</th><th class="num">Last 90 days</th></tr></thead><tbody>${rows.join("")}</tbody><caption style="caption-side:bottom;text-align:left" class="meta">Fastest stretch inside any outdoor run, from your watch's second-by-second data (treadmill runs left out).</caption>`
      : '<tbody><tr><td class="meta">Run the sync to calculate best efforts from your activity files.</td></tr></tbody>';
  }

  function renderActs(acts) {
    const rows = acts.slice(-15).reverse().map((a) => {
      const pace = a.distanceKm > 0.5 ? (isType(a, "cycling") ? `${fmtNum(a.distanceKm / (a.durationSec / 3600), 1)} km/h` : `${fmtPace(a.durationSec / 60 / a.distanceKm)} /km`) : "–";
      return `<tr class="click" data-id="${esc(a.id)}"><td>${shortDate(a._d)}</td><td class="name">${esc(a.name)}<div class="chips">${badges(a)}</div></td><td class="num">${a.distanceKm ? fmtNum(a.distanceKm, 2) : "–"}</td><td class="num">${fmtDur(a.durationSec)}</td><td class="num">${pace}</td><td class="num">${a.avgHr ? fmtNum(a.avgHr) : "–"}</td><td class="num">${a.elevGain != null ? fmtNum(a.elevGain) : "–"}</td></tr>`;
    });
    $("#actTable").innerHTML = `<thead><tr><th>Date</th><th>Activity</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace / speed</th><th class="num">Avg HR</th><th class="num">Elev m</th></tr></thead><tbody>${rows.join("") || '<tr><td colspan="7" class="meta">No activities in this period</td></tr>'}</tbody>`;
  }

  function renderGarmin() {
    if (!$("#tab-garmin").classList.contains("active")) return;
    if (!drawer.hidden) closeDetail();
    banner();
    const typed = G.activities.filter((a) => isType(a, atype));
    const acts = typed.filter((a) => inRange(a._d, range));
    const prevStart = new Date(since(range).getTime() - range * DAY);
    const prev = range ? typed.filter((a) => a._d >= prevStart && a._d < since(range)) : [];
    renderKpis(acts, prev);
    draw("chWeekly", weekly(acts));
    draw("chPace", paceChart());
    draw("chRhr", dailyLine(G.daily, "restingHr", "Resting HR", 7));
    draw("chSleep", sleepChart());
    draw("chHrv", dailyLine(G.hrv, "hrv", "HRV (ms)", 7));
    renderBest();
    renderForecastCard();
    renderActs(acts);
    renderMyRaces();
  }

  // =====================================================================
  // RACES
  // =====================================================================
  // Crawler results (data/races_found.js, written by crawl_races.py): fill in dates for
  // "Date TBC" races and add new finds, minus any you've hidden.
  const FOUND = window.FOUND_RACES || null;
  let hiddenFinds = new Set(store.get("hiddenFinds", []));
  const CUSTOM = store.get("customRaces", []).map((r) => Object.assign({}, r, { custom: true }));
  const SG_BASE = (window.SG_RACES || []).concat(CUSTOM.filter((r) => r.country === "Singapore")), OS_BASE = (window.OVERSEAS_RACES || []).concat(CUSTOM.filter((r) => r.country !== "Singapore"));
  if (FOUND) {
    (FOUND.updates || []).forEach((u) => {
      const r = (u.list === "sg" ? SG_BASE : OS_BASE).find((x) => x.name === u.name && x.status === "expected");
      if (!r) return;
      r.date = u.date; if (u.end) r.end = u.end; else delete r.end;
      r.status = "confirmed"; r.dateFound = u.source;
      if (!r.url || /google\.com\/search/.test(r.url)) r.url = u.url;
    });
  }
  const finds = FOUND ? (FOUND.races || []).filter((r) => !hiddenFinds.has(r.date + "|" + r.name)) : [];
  const SG = SG_BASE.concat(finds.filter((r) => r.country === "Singapore").map((r) => Object.assign({ venue: r.city !== "Singapore" ? r.city : "" }, r)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const OS = OS_BASE.concat(finds.filter((r) => r.country !== "Singapore")).sort((a, b) => a.date.localeCompare(b.date));

  function kmValues(r) {
    return (r.distances || []).map((d) => {
      const s = String(d).toLowerCase();
      if (s.includes("mile")) return parseFloat(s) * 1.609;
      if (s.includes("half")) return 21.1;
      const m = s.match(/([\d.]+)\s*k/); return m ? parseFloat(m[1]) : null;
    }).filter((x) => x != null);
  }
  function matchDist(r, f) {
    if (!f) return true;
    const km = kmValues(r);
    const names = (r.distances || []).join(" ").toLowerCase();
    if (f === "5k") return km.some((k) => k <= 5.5);
    if (f === "10k") return km.some((k) => k >= 8 && k <= 12);
    if (f === "half") return km.some((k) => k >= 20 && k <= 22) || names.includes("half");
    if (f === "full") return km.some((k) => k >= 42 && k <= 43);
    if (f === "ultra") return r.category === "ultra" || km.some((k) => k > 43);
    return true;
  }

  function daysUntil(r) { return Math.round((parseDate(r.date) - today) / DAY); }

  function raceCard(r, overseas) {
    const d = parseDate(r.date), id = raceId(r), expected = r.status === "expected";
    const past = parseDate(r.end || r.date) < today;
    const n = daysUntil(r);
    const when = past ? "Done" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : expected ? `~${Math.round(n / 30)} months away` : n < 60 ? `in ${n} days` : `in ${Math.round(n / 7)} weeks`;
    let dateTxt = `${d.getDate()}`;
    if (r.end && r.end !== r.date) { const e = parseDate(r.end); dateTxt += e.getMonth() === d.getMonth() ? `–${e.getDate()}` : ""; }
    const badge = expected
      ? `<div class="date-badge tbc"><div class="d">TBC</div><div class="m">${MONTHS[d.getMonth()]}</div></div>`
      : `<div class="date-badge"><div class="d">${dateTxt}</div><div class="m">${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}</div></div>`;
    const where = overseas ? `${esc(r.city)}, ${esc(r.country)}` : esc(r.venue || "");
    const chips = (r.distances || []).map((x) => `<span class="chip">${esc(x)}</span>`).join("")
      + (overseas ? (r.major ? `<span class="chip major">World Marathon Major</span>` : "") + (r.category && r.category !== "road" ? `<span class="chip cat">${esc(catLabel(r.category))}</span>` : "") : `<span class="chip cat">${esc(catLabel(r.category))}</span>`)
      + (expected ? `<span class="chip exp">Date TBC</span>` : "")
      + (r.found ? `<span class="chip new" title="Found by the crawler on ${esc((r.sources || []).join(", "))}">New find</span>` : "")
      + (r.dateFound ? `<span class="chip new" title="Date found by the crawler on ${esc(r.dateFound)}">Date just announced</span>` : "");
    const en = entryOf(r);
    const enChip = en.entry === "ballot" ? '<span class="chip exp">Ballot</span>' : en.entry === "qualifier" ? '<span class="chip major">Qualifying time</span>'
      : /sold out|closed/i.test(`${r.reg || ""} ${en.note || ""}`) ? '<span class="chip cat">Closed / sold out</span>' : '<span class="chip ok">Open registration</span>';
    const note = [r.reg, en.note && en.note !== r.reg ? en.note : null, r.dateFound && /^usually/i.test(r.note || "") ? null : r.note, r.price].filter(Boolean).map(esc).join(" · ");
    return `<div class="race${past ? " past" : ""}">${badge}
      <div><h4>${esc(r.name)}</h4><div class="where">${where}</div><div class="chips">${chips}${enChip}</div>${note ? `<div class="note">${note}</div>` : ""}${raceForecastHtml(r)}${tripHtml(r)}</div>
      <div class="side"><button class="star${stars.has(id) ? " on" : ""}" data-id="${esc(id)}" title="Add to my list" aria-label="Star ${esc(r.name)}">${stars.has(id) ? "★" : "☆"}</button>
      <span class="countdown">${when}</span>
      ${r.url ? `<a class="btn" href="${esc(r.url)}" target="_blank" rel="noopener">Details</a>` : ""}
      ${r.found ? `<button class="hide-find" data-hide="${esc(id)}" title="Not interested: hide this find">Hide</button>` : ""}</div></div>`;
  }
  const catLabel = (c) => ({ road: "Road", trail: "Trail", ultra: "Ultra", fun: "Fun / charity", multisport: "Tri / duathlon" }[c] || c || "");

  function renderList(list, target, overseas) {
    if (!list.length) { $(target).innerHTML = '<div class="empty">No races match these filters</div>'; return; }
    let html = "", cur = "";
    const groups = {};
    list.forEach((r) => { const d = parseDate(r.date); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; (groups[k] = groups[k] || []).push(r); });
    Object.keys(groups).sort().forEach((k) => {
      const [y, m] = k.split("-").map(Number);
      html += `<div class="month"><h2>${["January","February","March","April","May","June","July","August","September","October","November","December"][m - 1]} ${y}</h2><span>${groups[k].length} race${groups[k].length > 1 ? "s" : ""}</span></div><div class="races">`;
      // confirmed first within a month, then expected
      groups[k].sort((a, b) => (a.status === b.status ? a.date.localeCompare(b.date) : a.status === "confirmed" ? -1 : 1)).forEach((r) => { html += raceCard(r, overseas); });
      html += "</div>";
    });
    $(target).innerHTML = html;
    $$(".star", $(target)).forEach((b) => b.addEventListener("click", () => toggleStar(b.dataset.id)));
    $$(".hide-find", $(target)).forEach((b) => b.addEventListener("click", () => {
      hiddenFinds.add(b.dataset.hide); store.set("hiddenFinds", Array.from(hiddenFinds));
      [SG, OS].forEach((L) => { const i = L.findIndex((r) => raceId(r) === b.dataset.hide); if (i >= 0) L.splice(i, 1); });
      renderRaces();
    }));
  }

  const segVal = (sel) => { const b = $(sel + " button.on"); return b ? b.dataset.s : ""; };
  [["#sgStatus"], ["#osStatus"]].forEach(([sel]) => $$(sel + " button").forEach((b) => b.addEventListener("click", () => {
    $$(sel + " button").forEach((x) => x.classList.toggle("on", x === b)); renderRaces();
  })));
  ["#sgSearch", "#sgDist", "#sgCat", "#osSearch", "#osRegion", "#osDist", "#osCat", "#sgEntry", "#osEntry"].forEach((s) => $(s).addEventListener("input", renderRaces));

  const ENTRY_RULES = window.RACE_ENTRY || [];
  function entryOf(r) {
    if (r.entry) return { entry: r.entry, note: r.entryNote };
    for (const [re, entry, note] of ENTRY_RULES) if (re.test(r.name)) return { entry, note };
    return { entry: "open", note: null };
  }
  function filterRaces(list, q, dist, status, extra) {
    q = q.trim().toLowerCase();
    const horizon = new Date(today.getTime() + 400 * DAY);
    return list.filter((r) => {
      if (parseDate(r.end || r.date) < today || parseDate(r.date) > horizon) return false;
      if (q && !JSON.stringify([r.name, r.venue, r.city, r.country, r.distances]).toLowerCase().includes(q)) return false;
      if (!matchDist(r, dist)) return false;
      if (status === "confirmed" && r.status !== "confirmed") return false;
      if (status === "starred" && !stars.has(raceId(r))) return false;
      if (status === "new" && !r.found && !r.dateFound) return false;
      return extra ? extra(r) : true;
    });
  }

  const osCatOk = (r, c) => (c === "road" ? (r.category || "road") === "road" : (r.category === "trail" || r.category === "ultra"));
  function renderRaces() {
    const cat = $("#sgCat").value, region = $("#osRegion").value;
    const sg = filterRaces(SG, $("#sgSearch").value, $("#sgDist").value, segVal("#sgStatus"), (r) => (!cat || r.category === cat) && (!$("#sgEntry").value || entryOf(r).entry === $("#sgEntry").value));
    const os = filterRaces(OS, $("#osSearch").value, $("#osDist").value, segVal("#osStatus"), (r) => (!region || (region === "major" ? r.major : r.region === region)) && (!$("#osCat").value || (osCatOk(r, $("#osCat").value))) && (!$("#osEntry").value || entryOf(r).entry === $("#osEntry").value));
    renderList(sg, "#sgList", false);
    renderList(os, "#osList", true);
    $("#sgCount").textContent = filterRaces(SG, "", "", "").length;
    $("#osCount").textContent = filterRaces(OS, "", "", "").length;
  }

  function renderMyRaces() {
    const mine = SG.map((r) => [r, false]).concat(OS.map((r) => [r, true]))
      .filter(([r]) => stars.has(raceId(r)) && parseDate(r.end || r.date) >= today)
      .sort((a, b) => a[0].date.localeCompare(b[0].date)).slice(0, 6);
    $("#myRaces").innerHTML = mine.length
      ? `<table><tbody>${mine.map(([r, o]) => `<tr><td>${r.status === "expected" ? MONTHS[parseDate(r.date).getMonth()] + " (TBC)" : shortDate(parseDate(r.date))}</td><td class="name">${esc(r.name)}<div class="meta">${o ? esc(r.city + ", " + r.country) : "Singapore"}</div></td><td class="num meta">${daysUntil(r)} days</td></tr>`).join("")}</tbody></table>`
      : '<div class="empty" style="padding:24px 0">No starred races yet</div>';
  }

  // =====================================================================
  // RACE-TIME FORECAST: your own runs only, over a rolling 3-month window.
  // Daniels VDOT from (a) best efforts and (b) pace at heart rate, adjusted
  // for endurance base and projected along the rolling-window trend.
  // Garmin's VO2 max is shown for reference but never used.
  // =====================================================================
  const FC = (() => {
    const WIN = 91;                                                            // rolling window, days
    const vo2 = (v) => -4.6 + 0.182258 * v + 0.000104 * v * v;               // v in m/min
    const pct = (t) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t); // t in min
    const vdotOf = (m, sec) => { const t = sec / 60; return vo2(m / t) / pct(t); };
    function timeFor(m, vdot) {                                                // bisection: VDOT falls as time rises
      let lo = (m / 1000) * 1.5, hi = (m / 1000) * 15;
      for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (vdotOf(m, mid * 60) > vdot) lo = mid; else hi = mid; }
      return ((lo + hi) / 2) * 60;
    }
    const runs = G.activities.filter((a) => /run/i.test(a.type || "") && a.distanceKm > 0);
    const outdoor = runs.filter((a) => !/treadmill|indoor|virtual/i.test(a.type));
    const EFFORT_KEYS = ["3000", "5000", "10000", "15000", "21097", "30000", "42195"];
    // Max HR: 98th percentile of activity max HR over 2 years (ignores strap spikes); rest: 30-day average
    const HR = (() => {
      const mx = G.activities.filter((a) => a.maxHr && a._d > new Date(Date.now() - 730 * DAY)).map((a) => a.maxHr).sort((x, y) => x - y);
      const rest = G.daily.slice(-30).map((d) => d.restingHr).filter(Boolean);
      return { max: mx.length ? Math.min(215, mx[Math.floor(mx.length * 0.98)]) : 190, rest: rest.length ? rest.reduce((s, x) => s + x, 0) / rest.length : 55 };
    })();
    const restOn = (end) => {                                                  // resting HR as it was at that time
      const k = iso(end), prior = G.daily.filter((d) => d.date <= k && d.restingHr).slice(-30).map((d) => d.restingHr);
      return prior.length ? prior.reduce((s, x) => s + x, 0) / prior.length : HR.rest;
    };

    function stateAt(end) {
      const from = new Date(end.getTime() - WIN * DAY);
      const win = runs.filter((a) => a._d > from && a._d <= end);
      if (win.length < 3) return null;
      const out = outdoor.filter((a) => a._d > from && a._d <= end);
      const perAct = out.map((a) => {
        let best = 0, src = null;
        if (a.distanceKm >= 3 && a.durationSec) { const v = vdotOf(a.distanceKm * 1000, a.durationSec); if (v > best) { best = v; src = `${fmtNum(a.distanceKm, 1)} km run`; } }
        EFFORT_KEYS.forEach((k) => { const t = a.best && a.best[k]; if (t) { const v = vdotOf(Number(k), t); if (v > best) { best = v; src = `${Number(k) / 1000} km in ${fmtDur(t)}`; } } });
        return { v: best, src, a };
      }).filter((x) => x.v > 20 && x.v < 90).sort((x, y) => y.v - x.v);
      const top = perAct.slice(0, 3);
      const perf = top.length ? top.reduce((s, x) => s + x.v, 0) / top.length : null;
      // Pace at heart rate (Swain: %HRR ~ %VO2 reserve), median over the window
      const rest = restOn(end);
      const hrs = out.filter((a) => a.avgHr && a.distanceKm >= 3 && a.durationSec).map((a) => {
        const f = (a.avgHr - rest) / (HR.max - rest);
        if (!(f > 0.45 && f < 0.97)) return null;
        const t = a.durationSec / 60, v = (a.distanceKm * 1000) / t;
        return (vo2(v) - 3.5) / f + 3.5;
      }).filter((x) => x && x > 25 && x < 85).sort((x, y) => x - y);
      const hrEst = hrs.length >= 3 ? hrs[Math.floor(hrs.length / 2)] : null;
      // Blend: best efforts are hard evidence but easy-only training understates them,
      // so weight them by how hard they were relative to the heart-rate signal.
      let fitness = null;
      if (perf && hrEst) fitness = perf >= hrEst ? perf : 0.5 * perf + 0.5 * hrEst;
      else fitness = perf || hrEst;
      const vo2s = runs.filter((a) => a.vo2max && a._d <= end && a._d > from);
      const gvo2 = vo2s.length ? vo2s[vo2s.length - 1].vo2max : null;     // reference only
      const weekly = win.reduce((s, a) => s + a.distanceKm, 0) / (WIN / 7);
      const longest = Math.max(...win.map((a) => a.distanceKm));
      const longRuns = win.filter((a) => a.distanceKm >= 18).length;
      const sig = [perf, hrEst].filter(Boolean);
      return { fitness, perf, hrEst, gvo2, weekly, longest, longRuns, top, n: win.length, nHr: hrs.length, lo: Math.min(...sig), hi: Math.max(...sig) };
    }
    const nowD = new Date();
    const now = stateAt(nowD);
    if (!now || !now.fitness) return null;
    // Rolling history: the 3-month window re-evaluated every week for the last year
    const history = [];
    for (let w = 52; w >= 0; w--) { const d = new Date(nowD.getTime() - w * 7 * DAY), s = stateAt(d); history.push({ d, s }); }
    // Trend: least-squares slope of the weekly rolling values over the last 12 weeks
    const pts = history.slice(-13).map((h, i) => (h.s && h.s.fitness ? [i, h.s.fitness] : null)).filter(Boolean);
    let slope = 0;
    if (pts.length >= 6) {
      const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const num_ = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), den = pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
      slope = den ? num_ / den : 0;
    }
    slope = Math.max(-0.15, Math.min(0.15, slope));
    const clamp01 = (x) => Math.max(0, Math.min(1, x));
    function endurance(m) {                       // extra % for long races when the long-run base is thin
      if (m >= 30000) return 0.06 * clamp01((30 - now.longest) / 14) + 0.05 * clamp01((60 - now.weekly) / 40);
      if (m >= 15000) return 0.03 * clamp01((16 - now.longest) / 8) + 0.02 * clamp01((30 - now.weekly) / 20);
      return 0;
    }
    function vdotOn(date) {
      const weeks = Math.max(0, (date - today) / (7 * DAY));
      const gain = Math.max(-2.5, Math.min(2.5, slope * 10 * (1 - Math.exp(-weeks / 10))));
      return now.fitness + gain;
    }
    function predict(m, date) {
      if (m < 1500 || m > 45000) return null;
      return timeFor(m, vdotOn(date || today)) * (1 + endurance(m));
    }
    function predictAt(m, vdot) { return m < 1500 || m > 45000 || !vdot ? null : timeFor(m, vdot) * (1 + endurance(m)); }
    return { now, slope, history, predict, predictAt, vdotOn, endurance, HR, timeFor, WIN };
  })();

  const STD = [["5K", 5000], ["10K", 10000], ["Half marathon", 21097.5], ["Marathon", 42195]];
  function fitnessChart() {
    const h = FC.history.filter((x) => x.s && x.s.fitness);
    if (h.length < 2) return null;
    const o = baseOpts();
    o.plugins.legend = { display: true, position: "bottom", labels: { color: css("--text-2"), boxWidth: 12, font: { size: 11 } } };
    o.plugins.tooltip.callbacks = {
      title: (it) => `3 months to ${shortDate(h[it[0].dataIndex].d)}`,
      label: (it) => { const s = h[it.dataIndex].s; return it.datasetIndex === 0 ? ` Forecast fitness ${fmtNum(it.raw, 1)} (5K ${fmtDur(FC.timeFor(5000, it.raw))})` : ` ${it.dataset.label}: ${fmtNum(it.raw, 1)}`; },
    };
    return {
      type: "line",
      data: {
        labels: h.map((x) => shortDate(x.d)),
        datasets: [
          { label: "Forecast fitness (3-month rolling)", data: h.map((x) => +x.s.fitness.toFixed(1)), borderColor: css("--series-1"), backgroundColor: css("--series-1"), borderWidth: 2.5, pointRadius: 0, tension: 0.3 },
          { label: "Best efforts", data: h.map((x) => (x.s.perf ? +x.s.perf.toFixed(1) : null)), borderColor: css("--series-2"), backgroundColor: css("--series-2"), borderWidth: 1.5, pointRadius: 0, tension: 0.3, borderDash: [4, 3] },
          { label: "Pace at heart rate", data: h.map((x) => (x.s.hrEst ? +x.s.hrEst.toFixed(1) : null)), borderColor: css("--series-3"), backgroundColor: css("--series-3"), borderWidth: 1.5, pointRadius: 0, tension: 0.3, borderDash: [4, 3] },
        ],
      },
      options: o,
    };
  }
  function renderForecastCard() {
    const el = $("#forecastCard");
    if (!FC) { el.innerHTML = '<div class="empty">Not enough running data in the last 3 months to forecast. Sync a few runs first.</div>'; return; }
    const n = FC.now;
    const in3 = new Date(today.getTime() + 91 * DAY), in6 = new Date(today.getTime() + 182 * DAY);
    const rows = STD.map(([l, m]) => {
      const t0 = FC.predict(m, today), t3 = FC.predict(m, in3), t6 = FC.predict(m, in6);
      const a = FC.predictAt(m, n.hi), b = FC.predictAt(m, n.lo);
      return `<tr><td>${l}</td><td class="num"><b>${fmtDur(t0)}</b></td><td class="num meta">${fmtPace(t0 / 60 / (m / 1000))} /km</td><td class="num meta">${a && b && Math.abs(b - a) > 5 ? `${fmtDur(a)} to ${fmtDur(b)}` : "–"}</td><td class="num">${fmtDur(t3)}</td><td class="num">${fmtDur(t6)}</td></tr>`;
    }).join("");
    const trend = FC.slope > 0.02 ? `improving about ${fmtNum(FC.slope, 2)} points a week` : FC.slope < -0.02 ? `slipping about ${fmtNum(-FC.slope, 2)} points a week` : "flat";
    const pen = FC.endurance(42195);
    const parts = [];
    if (n.perf) parts.push(`your 3 fastest efforts say ${fmtNum(n.perf, 1)}${n.top[0] ? ` (best: ${esc(n.top[0].src)}, ${shortDate(n.top[0].a._d)})` : ""}`);
    if (n.hrEst) parts.push(`pace at heart rate says ${fmtNum(n.hrEst, 1)} (median of ${n.nHr} runs, max HR ${fmtNum(FC.HR.max)}, resting ${fmtNum(FC.HR.rest)})`);
    const blend = n.perf && n.hrEst ? (n.perf >= n.hrEst ? "Your best efforts are the stronger signal, so the forecast uses them." : "Your best efforts are below what your heart rate suggests (likely because most runs were easy), so the forecast takes the midpoint.") : "";
    el.innerHTML = `<div class="table-scroll"><table><thead><tr><th>Distance</th><th class="num">Today</th><th class="num">Pace</th><th class="num">Range</th><th class="num">In 3 months</th><th class="num">In 6 months</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="chart-box short" style="margin-top:14px"><canvas id="chFitness"></canvas></div>
      <p class="meta" style="margin:10px 0 0">Built only from your own runs in the last 3 months (${n.n} runs), re-checked every week for the chart above. Fitness ${fmtNum(n.fitness, 1)} on Daniels' VDOT scale: ${parts.join("; ")}. ${blend} The range runs between those two signals. Trend of the rolling window over 12 weeks: ${trend}. Last 3 months: ${fmtNum(n.weekly, 0)} km/week, longest run ${fmtNum(n.longest, 1)} km${pen > 0.005 ? `, so the marathon adds ${fmtNum(pen * 100, 0)}% for endurance (a few 25 to 32 km long runs would remove this)` : ""}. Garmin's VO2 max${n.gvo2 ? ` (${fmtNum(n.gvo2)})` : ""} is not used. Assumes a flat course in cool weather; Singapore heat and humidity usually add 3 to 8%.</p>`;
    draw("chFitness", fitnessChart());
  }
  function raceForecastHtml(r) {
    if (!FC || /multisport|trail|ultra/.test(r.category || "")) return "";
    const date = parseDate(r.date);
    const kms = Array.from(new Set(kmValues(r).filter((k) => k >= 3 && k <= 43)));
    if (!kms.length) return "";
    const parts = kms.sort((a, b) => a - b).map((k) => {
      const m = Math.abs(k - 21.1) < 0.2 ? 21097.5 : Math.abs(k - 42.2) < 0.3 ? 42195 : k * 1000;
      const t = FC.predict(m, date);
      return t ? `<span><b>${k === 21.1 ? "21.1K" : k === 42.2 ? "42.2K" : fmtNum(k, k % 1 ? 1 : 0) + "K"}</b> ${fmtDur(t)}</span>` : "";
    }).filter(Boolean);
    return parts.length ? `<div class="forecast" title="Race-day forecast from your last 3 months of runs">Your forecast: ${parts.join("")}</div>` : "";
  }

  // =====================================================================
  // TRAINING LOG + ACTIVITY DETAIL
  // =====================================================================
  const LOG_PAGE = 50;
  let logPage = 0, logFilter = "";
  const typeLabel = (t) => String(t || "other").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const isMulti = (a) => !!a.sports || /multi|triathlon|duathlon|brick/i.test(a.type || "");
  const isStrength = (a) => !!a.sets || /strength|hiit|training|yoga|pilates/i.test(a.type || "");
  function badges(a) {
    const b = [];
    if (isMulti(a)) b.push(`<span class="chip major">Multisport${a.sports ? ": " + a.sports.filter((s) => s !== "transition").map(typeLabel).join(" + ") : ""}</span>`);
    if (a.workout) b.push(`<span class="chip ok">Workout: ${esc(a.workout)}</span>`);
    else if (a.structured) b.push(`<span class="chip ok">Intervals</span>`);
    if (a.sets) b.push(`<span class="chip cat">${a.sets} sets</span>`);
    return b.join("");
  }
  const speedText = (a) => {
    if (!(a.distanceKm > 0.2) || !a.durationSec) return "–";
    if (/swim/i.test(a.type)) return `${fmtPace(a.durationSec / 60 / (a.distanceKm * 10))} /100m`;
    if (isType(a, "running") || /walk|hik/i.test(a.type)) return `${fmtPace(a.durationSec / 60 / a.distanceKm)} /km`;
    return `${fmtNum(a.distanceKm / (a.durationSec / 3600), 1)} km/h`;
  };

  function initLogFilters() {
    const counts = {};
    G.activities.forEach((a) => { counts[a.type] = (counts[a.type] || 0) + 1; });
    $("#logType").innerHTML = `<option value="">All types (${G.activities.length})</option>` +
      Object.keys(counts).sort((x, y) => counts[y] - counts[x]).map((t) => `<option value="${esc(t)}">${esc(typeLabel(t))} (${counts[t]})</option>`).join("");
    const years = Array.from(new Set(G.activities.map((a) => a._d.getFullYear()))).sort((a, b) => b - a);
    $("#logYear").innerHTML = `<option value="">All years</option>` + years.map((y) => `<option>${y}</option>`).join("");
    ["#logSearch", "#logType", "#logYear"].forEach((s) => $(s).addEventListener("input", () => { logPage = 0; renderLog(); }));
    $$("#logKind button").forEach((b) => b.addEventListener("click", () => {
      $$("#logKind button").forEach((x) => x.classList.toggle("on", x === b)); logFilter = b.dataset.k; logPage = 0; renderLog();
    }));
  }

  function renderLog() {
    const q = $("#logSearch").value.trim().toLowerCase(), t = $("#logType").value, y = $("#logYear").value;
    const list = G.activities.filter((a) => {
      if (t && a.type !== t) return false;
      if (y && String(a._d.getFullYear()) !== y) return false;
      if (q && !(`${a.name} ${a.type} ${a.workout || ""}`.toLowerCase().includes(q))) return false;
      if (logFilter === "structured" && !(a.structured || a.workout)) return false;
      if (logFilter === "multi" && !isMulti(a)) return false;
      if (logFilter === "strength" && !isStrength(a)) return false;
      return true;
    }).slice().reverse();
    const km = list.reduce((s, a) => s + (a.distanceKm || 0), 0), hrs = list.reduce((s, a) => s + (a.durationSec || 0), 0) / 3600;
    $("#logCount").textContent = G.activities.length;
    $("#logSummary").textContent = `${fmtNum(list.length)} activities · ${fmtNum(km, 0)} km · ${fmtNum(hrs, 0)} hours`;
    const pages = Math.max(1, Math.ceil(list.length / LOG_PAGE));
    logPage = Math.min(logPage, pages - 1);
    const rows = list.slice(logPage * LOG_PAGE, (logPage + 1) * LOG_PAGE).map((a) => `<tr class="click" data-id="${esc(a.id)}">
      <td>${shortDate(a._d)} ${a._d.getFullYear()}</td>
      <td class="name"><b>${esc(a.name)}</b><div class="chips">${badges(a)}</div></td>
      <td>${esc(typeLabel(a.type))}</td>
      <td class="num">${a.distanceKm ? fmtNum(a.distanceKm, 2) : "–"}</td>
      <td class="num">${fmtDur(a.durationSec)}</td>
      <td class="num">${speedText(a)}</td>
      <td class="num">${a.avgHr ? fmtNum(a.avgHr) : "–"}</td>
      <td class="num">${a.laps || "–"}</td></tr>`).join("");
    $("#logTable").innerHTML = `<thead><tr><th>Date</th><th>Activity</th><th>Type</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace / speed</th><th class="num">Avg HR</th><th class="num">Laps</th></tr></thead><tbody>${rows || '<tr><td colspan="8" class="meta">No activities match</td></tr>'}</tbody>`;
    $("#logPager").innerHTML = pages > 1 ? `<button ${logPage ? "" : "disabled"} data-p="-1">← Newer</button><span class="meta">Page ${logPage + 1} of ${pages}</span><button ${logPage < pages - 1 ? "" : "disabled"} data-p="1">Older →</button>` : "";
    $$("#logPager button").forEach((b) => b.addEventListener("click", () => { logPage += Number(b.dataset.p); renderLog(); $("#tab-log").scrollIntoView(); }));
  }
  document.addEventListener("click", (e) => {
    const tr = e.target.closest("tr.click[data-id]");
    if (tr) openDetail(tr.dataset.id);
  });

  // ---- detail loading: each activity's file calls window.GARMIN_DETAIL(id, data)
  const detailCache = {}, detailWaiters = {};
  window.GARMIN_DETAIL = (id, d) => { detailCache[id] = d; (detailWaiters[id] || []).forEach((f) => f(d)); delete detailWaiters[id]; };
  function loadDetail(id) {
    return new Promise((resolve, reject) => {
      if (detailCache[id]) return resolve(detailCache[id]);
      (detailWaiters[id] = detailWaiters[id] || []).push(resolve);
      const s = document.createElement("script");
      s.src = `data/details/${encodeURIComponent(id)}.js`;
      s.onerror = () => { delete detailWaiters[id]; reject(new Error("missing")); };
      document.head.appendChild(s);
    });
  }

  const INTENSITY = { warmup: "Warm-up", cooldown: "Cool-down", active: "Work", interval: "Work", rest: "Rest", recovery: "Recovery" };
  const sportOf = (d, a) => ((d.sessions && d.sessions[0] && d.sessions[0].sport) || a.type || "").toLowerCase();
  const paceSport = (s) => /run|walk|hik|training/.test(s);
  function speedFmt(sp, sport) {
    if (!sp || sp < 0.3) return "–";
    if (/swim/.test(sport)) return `${fmtPace(100 / sp / 60)} /100m`;
    if (paceSport(sport)) return `${fmtPace(1000 / sp / 60)} /km`;
    return `${fmtNum(sp * 3.6, 1)} km/h`;
  }
  function stepDuration(s) {
    if (s.repeats) return `Repeat ${s.repeats}×`;
    if (s.durationValue == null) return s.durationType ? typeLabel(s.durationType) : "Open";
    if (/distance/.test(s.durationType)) return s.durationValue >= 1000 ? `${fmtNum(s.durationValue / 1000, 2)} km` : `${fmtNum(s.durationValue)} m`;
    if (/time/.test(s.durationType)) return fmtDur(s.durationValue);
    return `${typeLabel(s.durationType)} ${fmtNum(s.durationValue)}`;
  }

  const drawer = $("#drawer");
  function closeDetail() { drawer.hidden = true; document.body.style.overflow = ""; Object.keys(charts).filter((k) => k.startsWith("d_")).forEach((k) => { charts[k].destroy(); delete charts[k]; }); }
  drawer.addEventListener("click", (e) => { if (e.target === drawer || e.target.closest("[data-close]")) closeDetail(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden) closeDetail(); });

  async function openDetail(id) {
    const a = G.activities.find((x) => String(x.id) === String(id));
    if (!a) return;
    drawer.hidden = false; document.body.style.overflow = "hidden";
    const head = `<div class="drawer-head"><div><div class="meta">${a._d.toLocaleDateString("en-SG", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, ${String(a._d.getHours()).padStart(2, "0")}:${String(a._d.getMinutes()).padStart(2, "0")} · ${esc(typeLabel(a.type))}</div><h2>${esc(a.name)}</h2><div class="chips">${badges(a)}</div></div><button class="theme-btn" data-close aria-label="Close">Close</button></div>`;
    const kpis = `<div class="kpis small">${[
      a.distanceKm ? kpi("Distance", fmtNum(a.distanceKm, 2), "km") : "",
      kpi("Time", fmtDur(a.durationSec), ""),
      a.distanceKm > 0.2 ? kpi(/run|walk|hik/i.test(a.type) ? "Avg pace" : "Avg speed", speedText(a).split(" ")[0], speedText(a).split(" ")[1] || "") : "",
      a.avgHr ? kpi("Avg / max HR", `${fmtNum(a.avgHr)}<small>/${fmtNum(a.maxHr)}</small>`, "bpm") : "",
      a.elevGain ? kpi("Elevation gain", fmtNum(a.elevGain), "m") : "",
      a.trainingEffect ? kpi("Training effect", fmtNum(a.trainingEffect, 1), "") : "",
      a.calories ? kpi("Calories", fmtNum(a.calories), "kcal") : "",
    ].join("")}</div>`;
    $("#drawerBody").innerHTML = head + kpis + '<div class="empty">Loading laps…</div>';
    let d;
    try { d = await loadDetail(String(a.id)); } catch (e) {
      $("#drawerBody").innerHTML = head + kpis + `<div class="empty">No lap or session data for this activity yet. Run <code>uv run sync_garmin.py</code> (without <code>--no-details</code>) to download it.</div>`;
      return;
    }
    if (drawer.hidden) return;
    const sport = sportOf(d, a);
    let html = head + kpis;

    if (d.workout && d.workout.steps && d.workout.steps.length) {
      html += `<div class="card"><h3>Planned workout${d.workout.name ? ": " + esc(d.workout.name) : ""}</h3><div class="table-scroll"><table><thead><tr><th>#</th><th>Step</th><th>Type</th><th>Duration</th><th>Notes</th></tr></thead><tbody>${
        d.workout.steps.map((s, i) => `<tr><td>${i + 1}</td><td class="name">${esc(s.name || "–")}</td><td>${s.intensity ? `<span class="chip int-${esc(s.intensity)}">${esc(INTENSITY[s.intensity] || typeLabel(s.intensity))}</span>` : ""}</td><td>${esc(stepDuration(s))}</td><td class="name meta">${esc(s.notes || "")}</td></tr>`).join("")}</tbody></table></div></div>`;
    }
    if (d.sessions && d.sessions.length > 1) {
      html += `<div class="card"><h3>Sessions</h3><p class="hint">Each sport in this multisport activity</p><div class="table-scroll"><table><thead><tr><th>Sport</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace / speed</th><th class="num">Avg HR</th><th class="num">Laps</th></tr></thead><tbody>${
        d.sessions.map((s) => `<tr><td>${esc(typeLabel(s.subSport && s.subSport !== "generic" ? s.subSport : s.sport))}</td><td class="num">${fmtNum(s.distanceKm, 2)}</td><td class="num">${fmtDur(s.durationSec)}</td><td class="num">${speedFmt(s.avgSpeed, s.sport)}</td><td class="num">${s.avgHr ? fmtNum(s.avgHr) : "–"}</td><td class="num">${s.numLaps || "–"}</td></tr>`).join("")}</tbody></table></div></div>`;
    }
    const laps = d.laps || [];
    const multi = d.sessions && d.sessions.length > 1;
    if (laps.length > 1 || (laps.length === 1 && laps[0].distanceKm > 0)) {
      html += `<div class="card"><h3>Laps</h3><p class="hint">${laps.length} laps${laps.some((l) => l.intensity !== "active") ? ". Bars are coloured by step: work, rest/recovery, warm-up/cool-down." : ""}</p>
        ${laps.some((l) => l.avgSpeed) ? '<div class="chart-box short"><canvas id="d_laps"></canvas></div>' : ""}
        <div class="table-scroll"><table><thead><tr><th>Lap</th>${multi ? "<th>Sport</th>" : ""}<th>Step</th><th class="num">km</th><th class="num">Time</th><th class="num">Pace / speed</th><th class="num">Avg HR</th><th class="num">Max HR</th>${laps.some((l) => l.cadence) ? '<th class="num">Cadence</th>' : ""}${laps.some((l) => l.avgPower) ? '<th class="num">Power</th>' : ""}</tr></thead><tbody>${
        laps.map((l) => `<tr><td>${l.index}</td>${multi ? `<td>${esc(typeLabel(l.sport))}</td>` : ""}<td><span class="chip int-${esc(l.intensity)}">${esc(INTENSITY[l.intensity] || typeLabel(l.intensity))}</span></td><td class="num">${fmtNum(l.distanceKm, 2)}</td><td class="num">${fmtDur(l.durationSec)}</td><td class="num">${speedFmt(l.avgSpeed, l.sport || sport)}</td><td class="num">${l.avgHr ? fmtNum(l.avgHr) : "–"}</td><td class="num">${l.maxHr ? fmtNum(l.maxHr) : "–"}</td>${laps.some((x) => x.cadence) ? `<td class="num">${l.cadence || "–"}</td>` : ""}${laps.some((x) => x.avgPower) ? `<td class="num">${l.avgPower ? fmtNum(l.avgPower) + " W" : "–"}</td>` : ""}</tr>`).join("")}</tbody></table></div></div>`;
    }
    const sets = (d.sets || []).filter((s) => s.type === "active");
    if (sets.length) {
      const byEx = {};
      sets.forEach((s) => { const k = s.exercise || "Unlabelled"; (byEx[k] = byEx[k] || []).push(s); });
      html += `<div class="card"><h3>Strength sets</h3><p class="hint">${sets.length} working sets, ${fmtNum(sets.reduce((t, s) => t + (s.reps || 0) * (s.weightKg || 0), 0))} kg total volume</p><div class="table-scroll"><table><thead><tr><th>Exercise</th><th>Sets</th><th class="num">Volume</th></tr></thead><tbody>${
        Object.keys(byEx).map((k) => `<tr><td class="name">${esc(typeLabel(k))}</td><td class="name">${byEx[k].map((s) => s.reps ? `${fmtNum(s.reps)}${s.weightKg ? " × " + fmtNum(s.weightKg, s.weightKg % 1 ? 1 : 0) + " kg" : ""}` : fmtDur(s.durationSec)).join(", ")}</td><td class="num">${(() => { const v = byEx[k].reduce((t, s) => t + (s.reps || 0) * (s.weightKg || 0), 0); return v ? fmtNum(v) + " kg" : "–"; })()}</td></tr>`).join("")}</tbody></table></div></div>`;
    }
    const rows = (d.series && d.series.rows) || [];
    const has = (i) => rows.some((r) => r[i] != null && r[i] !== 0);
    if (rows.length > 5) {
      html += `<div class="grid">${has(1) ? '<div class="card"><h3>Heart rate</h3><p class="hint">bpm over the activity</p><div class="chart-box short"><canvas id="d_hr"></canvas></div></div>' : ""}
        ${has(2) ? `<div class="card"><h3>${paceSport(sport) ? "Pace" : "Speed"}</h3><p class="hint">${paceSport(sport) ? "min/km, lower is faster" : "km/h"}</p><div class="chart-box short"><canvas id="d_speed"></canvas></div></div>` : ""}
        ${has(3) && !/training|strength|yoga|indoor|treadmill/.test(sport + " " + a.type) ? '<div class="card"><h3>Elevation</h3><p class="hint">metres</p><div class="chart-box short"><canvas id="d_alt"></canvas></div></div>' : ""}
        ${has(5) ? '<div class="card"><h3>Power</h3><p class="hint">watts</p><div class="chart-box short"><canvas id="d_pow"></canvas></div></div>' : ""}</div>`;
    }
    $("#drawerBody").innerHTML = html;

    // charts
    if ($("#d_laps")) {
      const run = laps.map((l) => paceSport(l.sport || sport));
      const allPace = run.every(Boolean);
      const col = (l) => (/rest|recovery/.test(l.intensity) ? css("--text-3") : /warmup|cooldown/.test(l.intensity) ? css("--series-3") : css("--series-1"));
      const o = baseOpts();
      o.scales.x.ticks.maxTicksLimit = 30;
      if (allPace) {
        const sp = laps.filter((l) => l.avgSpeed).map((l) => l.avgSpeed * 3.6);
        o.scales.y.min = Math.max(0, Math.floor(Math.min(...sp) * 0.8));
        o.scales.y.ticks.callback = (v) => (v > 0 ? fmtPace(60 / v) : "");
      }
      o.plugins.tooltip.callbacks = { title: (it) => `Lap ${laps[it[0].dataIndex].index}`, label: (it) => { const l = laps[it.dataIndex]; return ` ${speedFmt(l.avgSpeed, l.sport || sport)} · ${fmtNum(l.distanceKm, 2)} km · ${fmtDur(l.durationSec)}${l.avgHr ? " · " + l.avgHr + " bpm" : ""}`; } };
      draw("d_laps", { type: "bar", data: { labels: laps.map((l) => String(l.index)), datasets: [{ label: "Lap", data: laps.map((l) => (l.avgSpeed ? +(l.avgSpeed * 3.6).toFixed(2) : 0)), backgroundColor: laps.map(col), borderRadius: 4, borderSkipped: "start", maxBarThickness: 40 }] }, options: o });
    }
    const tLabels = rows.map((r) => fmtDur(r[0]));
    const line = (id, idx, fn, color, reverse, tick) => {
      if (!$("#" + id)) return;
      const o = baseOpts();
      o.plugins.tooltip.callbacks = { label: (it) => " " + (tick ? tick(it.raw) : fmtNum(it.raw, 0)) };
      if (reverse) o.scales.y.reverse = true;
      if (tick) o.scales.y.ticks.callback = tick;
      draw(id, { type: "line", data: { labels: tLabels, datasets: [{ data: rows.map((r) => fn(r[idx])), borderColor: color, borderWidth: 2, pointRadius: 0, tension: 0.2, spanGaps: false }] }, options: o });
    };
    line("d_hr", 1, (v) => v || null, css("--series-2"));
    if (paceSport(sport)) line("d_speed", 2, (v) => (v && v > 1 ? +(1000 / v / 60).toFixed(2) : null), css("--series-1"), true, (v) => fmtPace(v));
    else line("d_speed", 2, (v) => (v ? +(v * 3.6).toFixed(1) : null), css("--series-1"));
    line("d_alt", 3, (v) => v, css("--series-3"));
    line("d_pow", 5, (v) => v || null, css("--series-1"));
  }

  // ---------- boot ----------

  // =====================================================================
  // TRIP PLANNER: flight times, leave maximiser (SG public holidays), budget
  // =====================================================================
  const HOLS = new Map((window.SG_HOLIDAYS || []).map((h) => [h.date, h.name]));
  const TC = window.TRAVEL_COUNTRY || {}, TCITY = window.TRAVEL_CITY || {}, FEE = window.ENTRY_FEE || {};
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const isOff = (d) => d.getDay() === 0 || d.getDay() === 6 || HOLS.has(iso(d));
  const dRange = (a, b) => `${shortDate(a)}${+a === +b ? "" : " – " + shortDate(b)}`;
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const sgd = (n) => "S$" + fmtNum(Math.round(n / 10) * 10);
  let costOverrides = store.get("tripCost", {});

  function travelFor(r) {
    const country = r.country || "Singapore";
    let t = Object.assign({}, TC._default, TC[country] || (r.region === "Europe" ? TC._Europe : {}));
    const city = (r.city || "").toLowerCase();
    const key = Object.keys(TCITY).find((k) => city.includes(k.toLowerCase()));
    if (key) t = Object.assign(t, TCITY[key]);
    if (country === "Singapore") t = Object.assign({}, TC.Singapore);
    return t;
  }
  function leaveIn(a, b) { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (!isOff(d)) n++; return n; }
  function expandFree(a, b) { while (isOff(addDays(a, -1))) a = addDays(a, -1); while (isOff(addDays(b, 1))) b = addDays(b, 1); return [a, b]; }

  // Best way to stretch a trip: try 0-2 extra leave days on either side, keep the best days-off per leave day.
  function bestStretch(a, b) {
    let best = null;
    for (let pre = 0; pre <= 2; pre++) for (let post = 0; post <= 2; post++) {
      let s = a, e = b, extra = 0;
      for (let i = 0; i < pre; i++) { s = addDays(expandFree(s, e)[0], -1); extra += isOff(s) ? 0 : 1; }
      for (let i = 0; i < post; i++) { e = addDays(expandFree(s, e)[1], 1); extra += isOff(e) ? 0 : 1; }
      const [fs, fe] = expandFree(s, e);
      const days = Math.round((fe - fs) / DAY) + 1, leave = leaveIn(fs, fe);
      if (!best || days / Math.max(leave, 0.5) > best.days / Math.max(best.leave, 0.5) + 0.01 || (leave === best.leave && days > best.days)) best = { s: fs, e: fe, days, leave };
    }
    return best;
  }

  function entryEstimate(r, abroad) {
    const kms = kmValues(r), max = kms.length ? Math.max(...kms) : 10;
    let fee = max > 43 ? FEE.Ultra : max >= 42 ? FEE["42.2K"] : max >= 20 ? FEE["21.1K"] : max >= 8 ? FEE["10K"] : FEE["5K"];
    if (r.major && max >= 42) fee = FEE.majorFull;
    else if (abroad) fee *= FEE.abroadFactor || 1;
    return fee || 0;
  }

  const tripCache = new Map();
  function trip(r) {
    const id = raceId(r);
    if (tripCache.has(id)) return tripCache.get(id);
    const t = travelFor(r), h = t.h || 0, race = parseDate(r.date), raceEnd = parseDate(r.end || r.date);
    const maxKm = Math.max(0, ...kmValues(r));
    const before = h === 0 ? 0 : (t.mode && h <= 1.5) ? 0 : h <= 4.5 ? 1 : h <= 10 ? 2 : 3;
    const after = h === 0 ? 0 : (h <= 4.5 && maxKm <= 21.2) ? 0 : h > 10 ? 2 : 1;
    const start = addDays(race, -before), end = addDays(raceEnd, after);
    const leave = leaveIn(start, end);
    const [fs, fe] = expandFree(start, end);
    const daysOff = Math.round((fe - fs) / DAY) + 1;
    const days = Math.round((end - start) / DAY) + 1;
    const nights = Math.max(0, days - 1 - (h > 10 ? 1 : 0) - (after === 0 && h > 0 ? 0 : 0));
    const o = costOverrides[id] || {};
    const fare = o.fare != null ? o.fare : t.fare || 0, hotel = o.hotel != null ? o.hotel : t.hotel || 0, entry = o.entry != null ? o.entry : entryEstimate(r, h > 0);
    const cost = fare + hotel * nights + (t.daily || 0) * (h ? days : 0) + entry;
    const stretch = h ? bestStretch(start, end) : null;
    const res = { t, h, start, end, leave, fs, fe, daysOff, days, nights, fare, hotel, entry, cost, stretch, onHoliday: [...Array(days).keys()].some((i) => HOLS.has(iso(addDays(start, i)))) };
    tripCache.set(id, res);
    return res;
  }
  const flightTxt = (t) => !t.h ? "" : t.mode ? `${t.mode === "drive" ? "🚗" : t.mode === "ferry" ? "⛴" : "🚌"} ~${fmtNum(t.h, t.h % 1 ? 1 : 0)}h` : `✈ ~${fmtNum(t.h, t.h % 1 ? 1 : 0)}h`;
  function tripHtml(r) {
    const x = trip(r);
    if (!x.h && !x.leave) return "";
    const leave = x.leave === 0 ? "no leave needed" : `${x.leave} leave day${x.leave > 1 ? "s" : ""}`;
    return `<div class="trip" title="Trip ${dRange(x.start, x.end)}: ${x.nights} nights. Costs are estimates; edit them in Trip planner.">${flightTxt(x.t)}${x.h ? " · " : ""}${leave}${x.daysOff > x.days ? ` (${x.daysOff} days off)` : ""}${x.h ? ` · ~${sgd(x.cost)} trip` : ""}${x.onHoliday ? ' · <span class="ph">public holiday</span>' : ""}</div>`;
  }

  // ----- Planner tab -----
  const planSet = (k, v) => { store.set(k, v); renderPlanner(); };
  let lastRemoved = null;   // last race taken off the plan, for Undo
  function plannedRaces(year) {
    return SG.concat(OS).filter((r) => stars.has(raceId(r)) && parseDate(r.end || r.date) >= today && (!year || parseDate(r.date).getFullYear() === year))
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  function longWeekends(year) {
    const out = [], seen = new Set();
    (window.SG_HOLIDAYS || []).filter((hd) => hd.date.startsWith(String(year))).forEach((hd) => {
      const d = parseDate(hd.date);
      const [a, b] = expandFree(d, d);
      const key = iso(a);
      if (seen.has(key)) return; seen.add(key);
      const base = Math.round((b - a) / DAY) + 1;
      // options: 1 or 2 leave days on either side that join up with a weekend
      const opts = [];
      [[1, 0], [0, 1], [2, 0], [0, 2], [1, 1], [3, 0], [0, 3], [2, 1], [1, 2]].forEach(([pre, post]) => {
        let s = a, e = b; const take = [];
        for (let i = 0; i < pre; i++) { s = addDays(expandFree(s, e)[0], -1); take.unshift(s); }
        for (let i = 0; i < post; i++) { e = addDays(expandFree(s, e)[1], 1); take.push(e); }
        const [fs, fe] = expandFree(s, e), days = Math.round((fe - fs) / DAY) + 1;
        if (days - base > pre + post) opts.push({ leave: pre + post, s: fs, e: fe, days, take });
      });
      opts.sort((p, q) => (q.days / q.leave - p.days / p.leave) || (q.days - p.days));
      const best = opts[0];
      const names = Array.from(new Set((window.SG_HOLIDAYS || []).filter((x) => { const xd = parseDate(x.date); return xd >= a && xd <= b; }).map((x) => x.name.replace(/ \(.*\)/, ""))));
      const winA = best ? best.s : a, winB = best ? best.e : b;
      const fits = SG.concat(OS).filter((r) => { if (parseDate(r.date) < today || r.status === "expected") return false; const x = trip(r); return x.h > 0 && x.start >= winA && x.end <= winB; })
        .sort((p, q) => trip(p).cost - trip(q).cost);
      out.push({ names, a, b, base, best, fits, isPast: b < today });
    });
    return out;
  }

  // Best races for a holiday break: combine the race trip with the holiday's free days,
  // count the leave that bridges them, and rank by days off per leave day.
  function holidayPicks(w, pool) {
    const seen = new Set();
    return (pool || SG.concat(OS)).filter((r) => parseDate(r.date) >= today && (r.category || "road") !== "multisport").map((r) => {
      const x = trip(r);
      const gap = Math.max(0, Math.round((w.a - x.end) / DAY) - 1, Math.round((x.start - w.b) / DAY) - 1);
      if (gap > (x.h ? 2 : 0)) return null;               // must touch the break (local races: inside it)
      const s = x.start < w.a ? x.start : w.a, e = x.end > w.b ? x.end : w.b;
      if ((e - s) / DAY > 10) return null;
      const [fs, fe] = expandFree(s, e), days = Math.round((fe - fs) / DAY) + 1, leave = leaveIn(fs, fe);
      if (leave > 4) return null;
      return { r, x, s: fs, e: fe, days, leave, score: (days / Math.max(leave, 0.5)) * (r.status === "expected" ? 0.7 : 1) };
    }).filter(Boolean)
      .sort((p, q) => q.score - p.score || q.days - p.days || p.x.cost - q.x.cost)
      .filter((p) => { const k = (p.r.city || "SG") + p.r.name.split(" ")[0]; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  const pickHtml = (p) => `<div class="rm-mini"><span>${stars.has(raceId(p.r)) ? "★ " : ""}<b>${esc(p.r.name)}</b><span class="meta"> · ${esc(p.r.city || "Singapore")} · ${WD[parseDate(p.r.date).getDay()]} ${shortDate(parseDate(p.r.date))}${p.r.status === "expected" ? " (TBC)" : ""}</span></span><span class="pick-nums"><b>${p.leave}</b> leave → <b>${p.days}</b> days off<span class="meta"> · ${dRange(p.s, p.e)} · ~${sgd(p.x.cost)}</span></span></div>`;

  function renderPlanner() {
    tripCache.clear();
    const year = store.get("planYear", 2027), budget = store.get("planBudget", 6000), allowance = store.get("planLeave", 14);
    const mine = plannedRaces(year);
    const totals = mine.reduce((s, r) => { const x = trip(r); s.cost += x.cost; s.leave += x.leave; s.away += x.h ? x.days : 0; return s; }, { cost: 0, leave: 0, away: 0 });
    const bar = (v, max) => `<div class="meter"><span style="width:${Math.min(100, (v / Math.max(max, 1)) * 100)}%" class="${v > max ? "over" : ""}"></span></div>`;
    $("#planKpis").innerHTML = [
      kpi("Races planned", String(mine.length), "", `starred, in ${year}`),
      kpi("Estimated cost", sgd(totals.cost), "", `${totals.cost > budget ? "over" : "of"} ${sgd(budget)} budget`).slice(0, -6) + bar(totals.cost, budget) + "</div>",
      kpi("Leave used", String(totals.leave), "days", `of ${allowance} days`).slice(0, -6) + bar(totals.leave, allowance) + "</div>",
      kpi("Days travelling", String(totals.away), "days", "flights and race trips"),
    ].join("");
    $("#planTable").innerHTML = mine.length ? `<thead><tr><th>Race</th><th>Trip</th><th class="num">Travel</th><th class="num">Leave</th><th>Leave hack</th><th class="num">Flight</th><th class="num">Hotel / night</th><th class="num">Entry</th><th class="num">Total</th><th></th></tr></thead><tbody>${mine.map((r) => {
      const x = trip(r), id = raceId(r), s = x.stretch;
      const hack = !x.h ? (x.leave ? `${x.leave} day off for race day` : "Weekend race") : s && (s.days > x.daysOff) ? `Take ${s.leave} for ${s.days} days off (${dRange(s.s, s.e)})` : `${x.daysOff} days off for ${x.leave} leave`;
      const inp = (k, v) => x.h || k === "entry" ? `<input class="cost" type="number" min="0" step="10" data-id="${esc(id)}" data-k="${k}" value="${Math.round(v)}">` : "–";
      return `<tr><td class="name">${esc(r.name)}<div class="meta">${r.status === "expected" ? "Date TBC, " : ""}${shortDate(parseDate(r.date))} · ${esc(r.country ? r.city + ", " + r.country : "Singapore")}</div></td>
        <td>${x.h ? `${WD[x.start.getDay()]} ${dRange(x.start, x.end)}<div class="meta">${x.nights} night${x.nights === 1 ? "" : "s"}</div>` : "Race day"}</td>
        <td class="num">${flightTxt(x.t) || "–"}</td><td class="num"><b>${x.leave}</b></td><td class="name meta">${hack}</td>
        <td class="num">${inp("fare", x.fare)}</td><td class="num">${inp("hotel", x.hotel)}</td><td class="num">${inp("entry", x.entry)}</td><td class="num"><b>${sgd(x.cost)}</b></td><td><button class="link-btn plan-rm" data-rm="${esc(id)}" title="Remove ${esc(r.name)} from your plan" aria-label="Remove ${esc(r.name)} from your plan">✕ Remove</button></td></tr>`;
    }).join("")}</tbody>` : `<tbody><tr><td class="empty">Star races in the Singapore or Overseas tabs to plan them here.</td></tr></tbody>`;
    $("#planUndo").innerHTML = lastRemoved ? `<span>Removed <b>${esc(lastRemoved.name)}</b> from your plan.</span> <button class="theme-btn" id="planUndoBtn">Undo</button>` : "";
    $("#planUndo").hidden = !lastRemoved;
    if (lastRemoved) $("#planUndoBtn").addEventListener("click", () => { const id = lastRemoved.id; lastRemoved = null; if (!stars.has(id)) toggleStar(id); renderPlanner(); });
    $$("#planTable .plan-rm").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.rm;
      if (stars.has(id)) toggleStar(id);
      lastRemoved = { id, name: id.slice(id.indexOf("|") + 1) };
      renderPlanner();
    }));
    $$("#planTable input.cost").forEach((el) => el.addEventListener("change", () => {
      const o = costOverrides[el.dataset.id] = costOverrides[el.dataset.id] || {};
      o[el.dataset.k] = el.value === "" ? null : Math.max(0, Number(el.value));
      store.set("tripCost", costOverrides); renderPlanner(); renderRaces();
    }));

    const lw = longWeekends(year);
    $("#planHolidays").innerHTML = lw.map((w) => `<div class="lw${w.isPast ? " past" : ""}">
      <div class="lw-head"><b>${esc(w.names.join(" + "))}</b> <span class="meta">${WD[w.a.getDay()]} ${dRange(w.a, w.b)} · ${w.base} day${w.base > 1 ? "s" : ""} off free</span></div>
      ${w.best ? `<div>Take <b>${w.best.take.map((d) => `${WD[d.getDay()]} ${shortDate(d)}`).join(", ").replace(/, ([^,]*)$/, " and $1")}</b> as leave → <b>${w.best.days} days off</b> (${dRange(w.best.s, w.best.e)})</div>` : `<div class="meta">Already a long weekend; no leave needed.</div>`}
      ${(() => { const pk = holidayPicks(w).slice(0, 3); return pk.length ? `<div class="picks"><div class="picks-h">Best race picks</div>${pk.map(pickHtml).join("")}</div>` : ""; })()}</div>`).join("");

    const region = $("#planRegion").value;
    const pool = OS.filter((r) => parseDate(r.date) >= today && parseDate(r.date).getFullYear() === year && (!region || r.region === region || (region === "major" && r.major)) && (r.category || "road") !== "multisport");
    const ranked = pool.map((r) => [r, trip(r)]).sort((p, q) => p[1].leave - q[1].leave || p[1].cost - q[1].cost).slice(0, 15);
    $("#planValue").innerHTML = ranked.length ? `<thead><tr><th></th><th>Race</th><th>Date</th><th class="num">Travel</th><th class="num">Leave</th><th class="num">Est. trip</th></tr></thead><tbody>${ranked.map(([r, x]) => `<tr>
      <td><button class="star${stars.has(raceId(r)) ? " on" : ""}" data-id="${esc(raceId(r))}" aria-label="Star ${esc(r.name)}">${stars.has(raceId(r)) ? "★" : "☆"}</button></td>
      <td class="name">${esc(r.name)}<div class="meta">${esc(r.city)}, ${esc(r.country)}</div></td><td>${r.status === "expected" ? MONTHS[parseDate(r.date).getMonth()] + " (TBC)" : `${WD[parseDate(r.date).getDay()]} ${shortDate(parseDate(r.date))}`}</td>
      <td class="num">${flightTxt(x.t)}</td><td class="num"><b>${x.leave}</b></td><td class="num">${sgd(x.cost)}</td></tr>`).join("")}</tbody>` : '<tbody><tr><td class="empty">No races match</td></tr></tbody>';
    $$("#planValue .star").forEach((b) => b.addEventListener("click", () => { toggleStar(b.dataset.id); renderPlanner(); }));
  }
  function initPlanner() {
    const yr = store.get("planYear", 2027);
    $("#planYear").innerHTML = [2026, 2027].map((y) => `<option${y === yr ? " selected" : ""}>${y}</option>`).join("");
    $("#planBudget").value = store.get("planBudget", 6000);
    $("#planLeave").value = store.get("planLeave", 14);
    $("#planYear").addEventListener("change", (e) => planSet("planYear", Number(e.target.value)));
    $("#planBudget").addEventListener("change", (e) => planSet("planBudget", Math.max(0, Number(e.target.value) || 0)));
    $("#planLeave").addEventListener("change", (e) => planSet("planLeave", Math.max(0, Number(e.target.value) || 0)));
    $("#planRegion").addEventListener("change", renderPlanner);
    $("#planReset").addEventListener("click", () => { if (confirm("Clear all your cost edits?")) { costOverrides = {}; store.set("tripCost", {}); renderPlanner(); renderRaces(); } });
  }

  // =====================================================================
  // ROADMAP: header stats, 12-month roadmap, explorer, holidays, spreadsheet,
  // full filters, Add Marathon, SG Plan notes, EMC 5-of-8 tracker
  // =====================================================================
  const EMC_RE = /^(Rome Marathon|Vienna City Marathon|London Marathon|Madrid Marathon|Copenhagen Marathon|Warsaw Marathon|Lisbon Marathon|Frankfurt Marathon)\b/;
  const EMC_LIST = ["Rome", "Vienna", "London", "Madrid", "Copenhagen", "Warsaw", "Lisbon", "Frankfurt"];
  const isEmc = (r) => EMC_RE.test(r.name);
  let sgPlan = store.get("sgPlan", {}), emcDone = new Set(store.get("emcDone", [])), rmOpen = new Set(), rmView = store.get("rmView", "roadmap");
  let rmSort = { k: "date", dir: 1 };
  const allRaces = () => SG.concat(OS);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const rmEnd = new Date(today.getFullYear(), today.getMonth() + 12, 1);
  const inHorizon = (r) => parseDate(r.end || r.date) >= today && parseDate(r.date) < rmEnd;
  const hasHalf = (r) => kmValues(r).some((k) => k >= 20 && k <= 22);
  const hasFull = (r) => kmValues(r).some((k) => k >= 42 && k <= 43);
  const locOf = (r) => r.country ? `${r.city}, ${r.country}` : `${r.venue ? r.venue + ", " : ""}Singapore`;
  const DOW = (d) => WD[d.getDay()];

  function phOf(r) {                               // SG public holidays a trip to this race can use
    const d = parseDate(r.date), x = trip(r);
    const a = addDays(x.start < addDays(d, -4) ? x.start : addDays(d, -4), 0), b = x.end > addDays(d, 4) ? x.end : addDays(d, 4);
    const hits = (window.SG_HOLIDAYS || []).filter((h) => { const hd = parseDate(h.date); return hd >= a && hd <= b; });
    if (!hits.length) return null;
    const names = Array.from(new Set(hits.map((h) => h.name.replace(/ \(.*\)/, ""))));
    const f = parseDate(hits[0].date), l = parseDate(hits[hits.length - 1].date);
    const when = +f === +l ? shortDate(f) : `${f.getDate()}–${shortDate(l)}`;
    return { label: `${names.join(" & ")} (${when})`, names };
  }
  function entryLabel(r) {
    const en = entryOf(r);
    if (/sold out|closed/i.test(`${r.reg || ""} ${en.note || ""}`)) return ["Closed", "closed"];
    return en.entry === "ballot" ? ["Ballot", "ballot"] : en.entry === "qualifier" ? ["Qualifier", "qualifier"] : ["Open", "open"];
  }
  const flightBand = (h) => (!h ? ["Local", "local"] : h <= 2 ? ["≤2h short", "short"] : h <= 5 ? ["2–5h medium", "medium"] : ["> 5h long-haul", "long"]);

  // ----- filters -----
  const RM_FILTERS = ["rmSearch", "rmDist", "rmRegion", "rmFlight", "rmLeave", "rmBudget", "rmEntry", "rmPh", "rmStatus"];
  function rmFiltered() {
    const v = Object.fromEntries(RM_FILTERS.map((id) => [id, $("#" + id).value]));
    const q = v.rmSearch.trim().toLowerCase(), majors = $("#rmMajors").checked, emc = $("#rmEmc").checked;
    return allRaces().filter(inHorizon).filter((r) => {
      if (q && !JSON.stringify([r.name, r.city, r.country, r.venue, r.region, r.note]).toLowerCase().includes(q)) return false;
      const half = hasHalf(r), full = hasFull(r);
      if (v.rmDist === "half" && !half) return false;
      if (v.rmDist === "full" && !full) return false;
      if (v.rmDist === "both" && !(half && full)) return false;
      if (v.rmDist === "hf" && !(half || full)) return false;
      if (v.rmDist === "other" && (half || full)) return false;
      if (v.rmRegion && (v.rmRegion === "Singapore" ? r.country && r.country !== "Singapore" : r.region !== v.rmRegion)) return false;
      const x = trip(r);
      if (v.rmFlight && flightBand(x.h)[1] !== v.rmFlight) return false;
      if (v.rmLeave === "0" && x.leave !== 0) return false;
      if (v.rmLeave === "1-2" && (x.leave < 1 || x.leave > 2)) return false;
      if (v.rmLeave === "3-4" && (x.leave < 3 || x.leave > 4)) return false;
      if (v.rmLeave === "5" && x.leave < 5) return false;
      if (v.rmBudget === "lt500" && x.cost >= 500) return false;
      if (v.rmBudget === "500" && (x.cost < 500 || x.cost >= 1500)) return false;
      if (v.rmBudget === "1500" && (x.cost < 1500 || x.cost >= 3000)) return false;
      if (v.rmBudget === "3000" && x.cost < 3000) return false;
      if (v.rmEntry && entryLabel(r)[1] !== v.rmEntry) return false;
      if (v.rmPh === "aligned" && !phOf(r)) return false;
      if (v.rmPh === "not" && phOf(r)) return false;
      if (v.rmStatus === "confirmed" && r.status === "expected") return false;
      if (v.rmStatus === "tentative" && r.status !== "expected") return false;
      if (v.rmStatus === "starred" && !stars.has(raceId(r))) return false;
      if (v.rmStatus === "new" && !r.found && !r.dateFound) return false;
      if (v.rmStatus === "custom" && !r.custom) return false;
      if (v.rmStatus === "planned" && !sgPlan[raceId(r)]) return false;
      if (majors && !r.major) return false;
      if (emc && !isEmc(r)) return false;
      return true;
    });
  }

  // ----- header stats -----
  function rmStats() {
    const all = allRaces().filter(inHorizon);
    const emcPlanned = all.filter((r) => isEmc(r) && stars.has(raceId(r))).length;
    const pct = Math.min(100, (emcDone.size / 5) * 100);
    const box = (cls, label, val, sub, extra) => `<div class="rm-stat ${cls}"${extra || ""}><div class="label">${label}</div><div class="value">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
    $("#rmStats").innerHTML = [
      box("", "Total races", all.length, "next 12 months"),
      box("s-ok", "Confirmed", all.filter((r) => r.status !== "expected").length, `${all.filter((r) => r.status === "expected").length} tentative`),
      box("s-blue", "21.1K half", all.filter(hasHalf).length),
      box("s-orange", "42.2K full", all.filter(hasFull).length),
      box("s-purple", "World Majors", all.filter((r) => r.major).length, `${all.filter((r) => r.major && stars.has(raceId(r))).length} starred`),
      box("s-purple click", "EMC (5 of 8)", `${emcDone.size}<small> / 5</small>`, `<div class="meter"><span style="width:${pct}%"></span></div>${emcPlanned ? `${emcPlanned} planned` : "click to tick off finishes"}`, ' id="emcStat" role="button" tabindex="0" title="European Marathon Classics: finish 5 of the 8 to earn the medal"'),
      box("s-red", "SG PH aligned", all.filter((r) => phOf(r)).length, "near a public holiday"),
    ].join("");
    $("#emcStat").addEventListener("click", openEmc);
  }

  // ----- race card -----
  function rmCard(r) {
    const id = raceId(r), d = parseDate(r.date), x = trip(r), ph = phOf(r), [enL, enC] = entryLabel(r), [fb] = flightBand(x.h);
    const dist = (r.distances || []).map((s) => { const k = kmValues({ distances: [s] })[0]; return `<span class="chip ${k >= 42 && k <= 43 ? "d-full" : k >= 20 && k <= 22 ? "d-half" : ""}">${esc(k >= 42 && k <= 43 ? "42.2K full" : k >= 20 && k <= 22 ? "21.1K half" : s)}</span>`; }).join("");
    const desc = [r.note, r.reg, r.desc].filter(Boolean)[0] || "";
    const plan = sgPlan[id] || "";
    return `<div class="rm-card${r.custom ? " custom" : ""}" data-id="${esc(id)}">
      <div class="rm-top"><h4>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}</h4>
        <span class="rm-entry e-${enC}">${enL === "Open" ? "Target / Open" : enL}</span></div>
      <div class="chips">${dist}${r.major ? '<span class="chip major">Major</span>' : ""}${isEmc(r) ? '<span class="chip emc">EMC</span>' : ""}${r.found ? '<span class="chip new">New find</span>' : ""}${r.custom ? '<span class="chip cat">Added by you</span>' : ""}</div>
      <div class="rm-where">📍 ${esc(locOf(r))} · <b>${DOW(d)}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}</b> <span class="chip ${r.status === "expected" ? "exp" : "ok"}">${r.status === "expected" ? "Tentative" : "Confirmed"}</span></div>
      ${ph ? `<div><span class="ph-chip">🇸🇬 ${esc(ph.label)}</span></div>` : ""}
      ${desc ? `<p class="rm-desc">${esc(desc)}</p>` : ""}
      ${plan ? `<div class="rm-plan-text">📝 ${esc(plan)}</div>` : ""}
      <div class="rm-foot"><span>${x.h ? `${fb} · ${x.days} days · ${x.leave} leave · ~${sgd(x.cost)}` : `Local · ${x.leave ? x.leave + " leave" : "no leave"} · ~${sgd(x.cost)} entry`}</span>
        <span class="rm-actions"><button class="star${stars.has(id) ? " on" : ""}" data-id="${esc(id)}" title="Star">${stars.has(id) ? "★" : "☆"}</button>
        <button class="link-btn" data-plan="${esc(id)}">SG Plan ✎</button>${r.custom ? `<button class="link-btn" data-edit="${esc(id)}">Edit</button>` : ""}</span></div>
    </div>`;
  }
  function wireCards(root) {
    $$(".star", root).forEach((b) => b.addEventListener("click", () => { toggleStar(b.dataset.id); renderRoadmap(); }));
    $$("[data-plan]", root).forEach((b) => b.addEventListener("click", () => {
      const card = b.closest(".rm-card"), id = b.dataset.plan;
      if ($(".rm-plan-edit", card)) return;
      card.insertAdjacentHTML("beforeend", `<div class="rm-plan-edit"><textarea rows="3" placeholder="Your plan: flights, hotel, leave, who's going, goal time...">${esc(sgPlan[id] || "")}</textarea><div><button class="theme-btn" data-save>Save</button> <button class="link-btn" data-cancel>Cancel</button></div></div>`);
      const ta = $("textarea", card); ta.focus();
      $("[data-save]", card).addEventListener("click", () => { const v = ta.value.trim(); if (v) sgPlan[id] = v; else delete sgPlan[id]; store.set("sgPlan", sgPlan); renderRoadmap(); });
      $("[data-cancel]", card).addEventListener("click", () => $(".rm-plan-edit", card).remove());
    }));
    $$("[data-edit]", root).forEach((b) => b.addEventListener("click", () => openAddRace(allRaces().find((r) => raceId(r) === b.dataset.edit))));
  }

  // ----- views -----
  function viewRoadmap(list) {
    let html = "";
    for (let i = 0; i < 12; i++) {
      const m0 = new Date(monthStart.getFullYear(), monthStart.getMonth() + i, 1), m1 = new Date(m0.getFullYear(), m0.getMonth() + 1, 1), key = iso(m0);
      const rs = list.filter((r) => { const d = parseDate(r.date); return d >= m0 && d < m1; }).sort((a, b) => a.date.localeCompare(b.date));
      const hols = (window.SG_HOLIDAYS || []).filter((h) => { const d = parseDate(h.date); return d >= m0 && d < m1; });
      const holTxt = hols.length ? Array.from(new Set(hols.map((h) => h.name.replace(/ \(.*\)/, "")))).join(" & ") + " (" + hols.map((h) => `${DOW(parseDate(h.date))} ${shortDate(parseDate(h.date))}`).join(", ") + ")" : "";
      const open = rmOpen.has(key), shown = open ? rs : rs.slice(0, 2);
      html += `<div class="rm-month"><div class="rm-mhead"><div><h3>${["January","February","March","April","May","June","July","August","September","October","November","December"][m0.getMonth()]} ${m0.getFullYear()}</h3>${holTxt ? `<div class="rm-mhol">🇸🇬 ${esc(holTxt)}</div>` : ""}</div><span class="rm-count">${rs.length} race${rs.length === 1 ? "" : "s"}</span></div>
        ${shown.map(rmCard).join("") || '<div class="empty" style="padding:16px 0">No races match</div>'}
        ${rs.length > 2 ? `<button class="rm-more" data-month="${key}">${open ? "Show fewer" : `Show ${rs.length - 2} more race${rs.length - 2 === 1 ? "" : "s"}`}</button>` : ""}</div>`;
    }
    $("#rmBody").innerHTML = `<div class="rm-grid">${html}</div>`;
    $$(".rm-more").forEach((b) => b.addEventListener("click", () => { rmOpen.has(b.dataset.month) ? rmOpen.delete(b.dataset.month) : rmOpen.add(b.dataset.month); renderRoadmap(); }));
  }
  function viewExplorer(list) {
    $("#rmBody").innerHTML = list.length ? `<div class="rm-grid">${list.slice().sort((a, b) => a.date.localeCompare(b.date)).map(rmCard).join("")}</div>` : '<div class="empty">No races match these filters</div>';
  }
  function viewHolidays(list) {
    const years = Array.from(new Set([monthStart.getFullYear(), rmEnd.getFullYear()]));
    const blocks = years.flatMap((y) => longWeekends(y)).filter((w) => w.b >= today);
    $("#rmBody").innerHTML = `<div class="rm-grid">${blocks.map((w) => {
      const near = holidayPicks(w, list);
      return `<div class="rm-month"><div class="rm-mhead"><div><h3>${esc(w.names.join(" & "))}</h3><div class="rm-mhol">${DOW(w.a)} ${dRange(w.a, w.b)} · ${w.base} day${w.base > 1 ? "s" : ""} off without leave</div></div><span class="rm-count">${near.length} pick${near.length === 1 ? "" : "s"}</span></div>
        ${w.best ? `<p class="rm-hack">Take <b>${w.best.take.map((d) => `${DOW(d)} ${shortDate(d)}`).join(", ").replace(/, ([^,]*)$/, " and $1")}</b> → <b>${w.best.days} days off</b> (${dRange(w.best.s, w.best.e)})</p>` : '<p class="rm-hack meta">Already a long weekend.</p>'}
        ${near.length ? `<div class="picks-h">Best race picks (most days off per leave day)</div>${near.slice(0, 6).map(pickHtml).join("")}` : '<div class="meta">No races match your filters near this holiday.</div>'}
        ${near.length > 6 ? `<div class="meta" style="margin-top:6px">+ ${near.length - 6} more within reach of this break</div>` : ""}</div>`;
    }).join("")}</div>`;
  }
  const COLS = [
    ["date", "Date", (r) => r.date], ["name", "Race", (r) => r.name], ["loc", "Location", (r) => locOf(r)], ["region", "Region", (r) => r.region || "Singapore"],
    ["dist", "Distances", (r) => (r.distances || []).join(" ")], ["status", "Status", (r) => (r.status === "expected" ? "Tentative" : "Confirmed")],
    ["entry", "Entry", (r) => entryLabel(r)[0]], ["ph", "SG holiday", (r) => (phOf(r) || {}).label || ""], ["flight", "Flight (h)", (r) => trip(r).h],
    ["days", "Days", (r) => trip(r).days], ["leave", "Leave", (r) => trip(r).leave], ["cost", "Est. cost (S$)", (r) => Math.round(trip(r).cost)],
    ["plan", "SG Plan", (r) => sgPlan[raceId(r)] || ""], ["url", "Link", (r) => r.url || ""],
  ];
  function viewTable(list) {
    const col = COLS.find((c) => c[0] === rmSort.k) || COLS[0];
    const rows = list.slice().sort((a, b) => { const x = col[2](a), y = col[2](b); return (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * rmSort.dir; });
    $("#rmBody").innerHTML = `<div class="card"><div class="toolbar" style="margin-bottom:8px"><span class="meta">Click a column to sort.</span><span class="spacer"></span><button class="theme-btn" id="rmCsv">Download CSV</button></div>
      <div class="table-scroll"><table class="rm-table"><thead><tr>${COLS.filter((c) => c[0] !== "url").map((c) => `<th data-k="${c[0]}" class="sortable${["flight", "days", "leave", "cost"].includes(c[0]) ? " num" : ""}">${c[1]}${rmSort.k === c[0] ? (rmSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${COLS.filter((c) => c[0] !== "url").map((c) => { const v = c[2](r); return c[0] === "name" ? `<td class="name">${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v)}</td>` : c[0] === "date" ? `<td>${DOW(parseDate(v))} ${shortDate(parseDate(v))} ${String(parseDate(v).getFullYear()).slice(2)}</td>` : c[0] === "cost" ? `<td class="num">${sgd(v)}</td>` : `<td class="${typeof v === "number" ? "num" : c[0] === "plan" || c[0] === "ph" ? "name" : ""}">${esc(v)}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div></div>`;
    $$(".rm-table th").forEach((th) => th.addEventListener("click", () => { rmSort = { k: th.dataset.k, dir: rmSort.k === th.dataset.k ? -rmSort.dir : 1 }; renderRoadmap(); }));
    $("#rmCsv").addEventListener("click", () => {
      const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
      const csv = [COLS.map((c) => q(c[1])).join(",")].concat(rows.map((r) => COLS.map((c) => q(c[2](r))).join(","))).join("\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `race-roadmap-${iso(today)}.csv`; a.click();
    });
  }

  function renderRoadmap() {
    tripCache.clear();
    rmStats();
    const list = rmFiltered(), total = allRaces().filter(inHorizon).length;
    $("#rmShowing").innerHTML = `Showing <b>${list.length}</b> of ${total} races`;
    $$("#rmViews button").forEach((b) => b.classList.toggle("on", b.dataset.v === rmView));
    $("#rmExpand").parentElement.style.visibility = rmView === "roadmap" ? "" : "hidden";
    ({ roadmap: viewRoadmap, explorer: viewExplorer, holidays: viewHolidays, table: viewTable }[rmView] || viewRoadmap)(list);
    wireCards($("#rmBody"));
  }

  // ----- EMC tracker -----
  function openEmc() {
    drawer.hidden = false; document.body.style.overflow = "hidden";
    const races = allRaces().filter(isEmc);
    $("#drawerBody").innerHTML = `<div class="drawer-head"><div><div class="meta">European Marathon Classics</div><h2>${emcDone.size} of 5 for the medal</h2></div><button class="theme-btn" data-close>Close</button></div>
      <div class="card"><p class="hint">Finish 5 of these 8 marathons, each in a different city, with no time limit, to become a European Marathon Classics Finisher. Past finishes count. Tick the ones you've done.</p>
      ${EMC_LIST.map((c) => { const r = races.find((x) => x.name.startsWith(c)); return `<label class="emc-row"><input type="checkbox" data-c="${c}"${emcDone.has(c) ? " checked" : ""}> <b>${c}</b> ${r ? `<span class="meta">next: ${r.status === "expected" ? MONTHS[parseDate(r.date).getMonth()] + " " + parseDate(r.date).getFullYear() + " (TBC)" : shortDate(parseDate(r.date)) + " " + parseDate(r.date).getFullYear()} · ${trip(r).leave} leave · ~${sgd(trip(r).cost)}${stars.has(raceId(r)) ? " · ★ planned" : ""}</span>` : ""}</label>`; }).join("")}</div>`;
    $$(".emc-row input").forEach((el) => el.addEventListener("change", () => { el.checked ? emcDone.add(el.dataset.c) : emcDone.delete(el.dataset.c); store.set("emcDone", Array.from(emcDone)); renderRoadmap(); $("#drawerBody h2").textContent = `${emcDone.size} of 5 for the medal`; }));
  }

  // ----- Add / edit a marathon -----
  function openAddRace(edit) {
    drawer.hidden = false; document.body.style.overflow = "hidden";
    const r = edit || { date: iso(addDays(today, 60)), name: "", city: "", country: "", region: "", distances: ["21.1K", "42.2K"], url: "", status: "confirmed", category: "road", note: "", entry: "open" };
    const regions = ["Singapore", "Malaysia", "Southeast Asia", "Australia", "Japan", "Korea", "China", "Taiwan & Hong Kong", "Europe", "Rest of world"];
    const dists = ["5K", "10K", "21.1K", "42.2K", "Ultra"];
    $("#drawerBody").innerHTML = `<div class="drawer-head"><div><div class="meta">${edit ? "Edit your race" : "Add a race"}</div><h2>${edit ? esc(edit.name) : "Add marathon"}</h2></div><button class="theme-btn" data-close>Close</button></div>
      <form class="card add-form" id="addForm">
        <label>Race name<input name="name" required value="${esc(r.name)}" placeholder="e.g. Hokkaido Marathon 2027"></label>
        <div class="row"><label>Race date<input type="date" name="date" required value="${esc(r.date)}"></label><label>Status<select name="status"><option value="confirmed"${r.status !== "expected" ? " selected" : ""}>Confirmed</option><option value="expected"${r.status === "expected" ? " selected" : ""}>Tentative</option></select></label></div>
        <div class="row"><label>City<input name="city" value="${esc(r.city || r.venue || "")}" placeholder="Sapporo"></label><label>Country<input name="country" value="${esc(r.country || "")}" placeholder="Japan" list="countryList"></label></div>
        <datalist id="countryList">${Object.keys(TC).filter((k) => !k.startsWith("_")).map((k) => `<option>${esc(k)}</option>`).join("")}</datalist>
        <div class="row"><label>Region<select name="region">${regions.map((x) => `<option${(r.region || (r.country === "Singapore" || !r.country ? "Singapore" : "")) === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label>Entry<select name="entry">${[["open", "Open registration"], ["ballot", "Ballot / lottery"], ["qualifier", "Qualifying time"]].map(([v, l]) => `<option value="${v}"${(r.entry || "open") === v ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
        <fieldset><legend>Distances</legend>${dists.map((x) => `<label class="inline"><input type="checkbox" name="dist" value="${x}"${(r.distances || []).includes(x) ? " checked" : ""}> ${x}</label>`).join("")}</fieldset>
        <label>Website<input name="url" type="url" value="${esc(r.url || "")}" placeholder="https://"></label>
        <label>Notes<textarea name="note" rows="2" placeholder="Course, ballot dates, why you want to run it">${esc(r.note || "")}</textarea></label>
        <div class="row end">${edit ? '<button type="button" class="link-btn danger" id="delRace">Delete this race</button>' : ""}<span class="spacer"></span><button class="btn" type="submit">${edit ? "Save changes" : "Add race"}</button></div>
        <p class="meta">Saved in this browser. To keep it for good, it's also fine to add it to <code>data/races.js</code>.</p>
      </form>`;
    const form = $("#addForm");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const f = new FormData(form), country = (f.get("country") || "").trim() || (f.get("region") === "Singapore" ? "Singapore" : "");
      const nr = { custom: true, date: f.get("date"), name: f.get("name").trim(), city: (f.get("city") || "").trim() || country, country: country || "Singapore",
        region: f.get("region"), distances: f.getAll("dist"), url: (f.get("url") || "").trim(), status: f.get("status"), category: f.getAll("dist").includes("Ultra") ? "ultra" : "road",
        note: (f.get("note") || "").trim(), entry: f.get("entry") };
      if (nr.country === "Singapore") { nr.venue = nr.city !== "Singapore" ? nr.city : ""; nr.region = "Singapore"; }
      let customs = store.get("customRaces", []);
      if (edit) customs = customs.filter((c) => raceId(c) !== raceId(edit));
      customs.push(nr); store.set("customRaces", customs);
      location.reload();
    });
    const del = $("#delRace");
    if (del) del.addEventListener("click", () => { if (!confirm("Delete this race?")) return; store.set("customRaces", store.get("customRaces", []).filter((c) => raceId(c) !== raceId(edit))); location.reload(); });
  }

  function initRoadmap() {
    RM_FILTERS.forEach((id) => $("#" + id).addEventListener("input", renderRoadmap));
    ["rmMajors", "rmEmc"].forEach((id) => $("#" + id).addEventListener("change", renderRoadmap));
    $$("#rmViews button").forEach((b) => b.addEventListener("click", () => { rmView = b.dataset.v; store.set("rmView", rmView); renderRoadmap(); }));
    $("#rmExpand").addEventListener("click", () => { for (let i = 0; i < 12; i++) rmOpen.add(iso(new Date(monthStart.getFullYear(), monthStart.getMonth() + i, 1))); renderRoadmap(); });
    $("#rmCollapse").addEventListener("click", () => { rmOpen.clear(); renderRoadmap(); });
    $("#rmReset").addEventListener("click", (e) => { e.preventDefault(); RM_FILTERS.forEach((id) => { $("#" + id).value = ""; }); $("#rmMajors").checked = $("#rmEmc").checked = false; renderRoadmap(); });
    $("#addRaceBtn").addEventListener("click", () => openAddRace());
  }

  // =====================================================================
  // "FIND NEW RACES" BUTTON (needs `uv run serve.py`; runs crawl_races.py)
  // =====================================================================
  const crawlBtn = $("#crawlBtn");
  function crawlPanel(inner) {
    drawer.hidden = false; document.body.style.overflow = "hidden";
    $("#drawerBody").innerHTML = `<div class="drawer-head"><div><div class="meta">Race crawler</div><h2>Find new races</h2></div><button class="theme-btn" data-close aria-label="Close">Close</button></div>${inner}`;
  }
  const lastCrawl = () => FOUND ? `<p class="meta">Last crawl ${esc(new Date(FOUND.crawled).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}: ${(FOUND.races || []).length} new races, ${(FOUND.updates || []).length} dates filled in for "Date TBC" races.</p>` : "";
  function sourceTable() {
    if (!FOUND || !FOUND.sources) return "";
    return `<div class="card"><h3>Sources from the last crawl</h3><p class="hint">Add or remove sites in <code>data/race_sources.json</code>.</p><div class="table-scroll"><table><thead><tr><th>Source</th><th class="num">Races read</th><th>Result</th></tr></thead><tbody>${FOUND.sources.map((x) => `<tr><td class="name"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a></td><td class="num">${x.events}</td><td class="name meta">${x.error ? esc(x.error) : x.events ? "OK" : "No race data found on this page"}</td></tr>`).join("")}</tbody></table></div></div>`;
  }
  let polling = null;
  function showProgress(st) {
    const log = (st.log || []).slice(-14).map(esc).join("\n");
    const done = !st.running && st.finished;
    const sum = st.summary;
    crawlPanel(`<div class="card">${done
      ? (st.error ? `<h3>Crawl failed</h3><p class="meta">${esc(st.error)}</p>` : `<h3>Done: ${sum.new} new races, ${sum.updates} dates filled in</h3><p class="hint">${sum.sourcesOk} of ${sum.sources} sources answered. Reloading to show them… New races get a "New find" chip; use the "New finds" filter to see only those.</p>`)
      : `<h3>Crawling race calendars…</h3><p class="hint">This takes a few minutes; it waits politely between pages on each site. You can close this panel.</p>`}
      <pre class="crawl-log">${log || "Starting…"}</pre></div>`);
  }
  async function poll() {
    try {
      const st = await (await fetch("/api/crawl", { cache: "no-store" })).json();
      if (!drawer.hidden && $("#drawerBody .crawl-log")) showProgress(st);
      crawlBtn.textContent = st.running ? "Finding races…" : "Find new races";
      if (!st.running && st.finished) { clearInterval(polling); polling = null; crawlBtn.disabled = false; if (!st.error) setTimeout(() => location.reload(), 2500); }
    } catch (e) { clearInterval(polling); polling = null; crawlBtn.disabled = false; crawlBtn.textContent = "Find new races"; }
  }
  crawlBtn.addEventListener("click", async () => {
    if (!IS_LOCAL) {                                  // hosted copy: a scheduled job does the crawling
      crawlPanel(`<div class="card"><h3>Race list updates automatically</h3><p>A scheduled job searches the race calendars every morning and adds new races here, so there's nothing to run. New races carry a "New find" chip; use the <b>New finds</b> filter to see them.</p>${window.CRAWL_RUN_URL ? `<p class="meta">Owner: <a href="${esc(window.CRAWL_RUN_URL)}" target="_blank" rel="noopener">run it now</a>.</p>` : ""}</div>${lastCrawl()}${sourceTable()}`);
      return;
    }
    if (location.protocol === "file:") {
      // the local server may have started since the page loaded: jump to it and start the crawl there
      if (await serverUp()) { location.replace(LOCAL + "#crawl"); return; }
      crawlPanel(`<div class="card"><h3>One-time setup needed</h3><p>The crawler runs on your Mac through a small background helper, and it isn't running yet. In your <b>garmin-dashboard</b> folder, double-click <b>Install auto-start.command</b> once. After that the helper starts by itself every time you log in, this button just works, and opening <code>index.html</code> takes you to the live dashboard.</p>
        <p class="meta">Prefer not to install anything? Double-click <b>Start dashboard.command</b> instead whenever you want to use the button.</p></div>${lastCrawl()}${sourceTable()}`);
      return;
    }
    crawlBtn.disabled = true;
    try {
      const r = await fetch("/api/crawl", { method: "POST" });
      if (r.status !== 202 && r.status !== 409) throw new Error("HTTP " + r.status);
      showProgress({ running: true, log: [] });
      if (!polling) polling = setInterval(poll, 1500);
    } catch (e) {
      crawlBtn.disabled = false;
      crawlPanel(`<div class="card"><h3>Couldn't reach the crawler</h3><p class="meta">Is <code>uv run serve.py</code> still running? (${esc(e.message)})</p></div>`);
    }
  });
  // Opened from disk? If the background helper is running, switch to the live dashboard.
  const LOCAL = "http://localhost:8765/";
  function serverUp() {
    return Promise.race([fetch(LOCAL + "api/ping", { mode: "no-cors", cache: "no-store" }).then(() => true, () => false), new Promise((r) => setTimeout(() => r(false), 1200))]);
  }
  if (location.protocol === "file:") serverUp().then((up) => { if (up) location.replace(LOCAL + location.hash); });
  if (location.protocol !== "file:" && location.hash === "#crawl") { history.replaceState(null, "", location.pathname); setTimeout(() => crawlBtn.click(), 300); }
  if (location.protocol !== "file:") fetch("/api/crawl", { cache: "no-store" }).then((r) => r.json()).then((st) => { if (st.running) { crawlBtn.disabled = true; polling = setInterval(poll, 1500); } }).catch(() => {});

  initPlanner();
  initRoadmap();
  initLogFilters();
  renderLog();
  renderRaces();
  showTab(PUBLIC && ["garmin", "log"].includes(store.get("tab", "garmin")) ? "roadmap" : store.get("tab", "garmin"));
})();
