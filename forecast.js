// 将来の資産見通し（資産ページの「将来の見通し」）。
// app.js（ビルド済み）が資産ページを描くたびに KakeiboForecast.render(...) を呼び、記録・口座・保存の窓口を渡す。
(() => {
  const MONTHS = 6; // 毎月の収支の平均に使う、直近の月数（今月は途中なので入れない）
  const DEFAULTS = { start: null, save: null, rate: 0, years: 20, events: [] };

  /* ---------- 計算（画面に依存しない） ---------- */
  const addMonths = (ym, n) => {
    const [y, m] = ym.split("-").map(Number), t = y * 12 + m - 1 + n;
    return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`;
  };

  // 記録がある月だけで平均する。1か月分もなければ null。
  function average(entries, month) {
    const from = addMonths(month, -MONTHS), by = {};
    for (const e of entries) {
      const k = String(e.date || "").slice(0, 7);
      if (k < from || k >= month) continue;
      by[k] = (by[k] || 0) + (e.type === "in" ? 1 : -1) * (+e.amt || 0);
    }
    const v = Object.values(by);
    return v.length ? { value: Math.round(v.reduce((a, b) => a + b, 0) / v.length), months: v.length } : null;
  }

  // 月ごとに「利回り → 貯蓄」の順で足し、大きな支出はその年の年末に引く。
  // 月の利回りは、12か月でちょうど年利になる値。資産がマイナスの間は利回りをかけない。
  function project({ start, save, rate, years, events, month }) {
    const [y0, m0] = month.split("-").map(Number), i = Math.pow(1 + rate / 100, 1 / 12) - 1;
    const rows = [{ year: y0, now: true, grow: 0, spend: 0, names: [], total: start }];
    let total = start;
    for (let y = y0; y <= y0 + years; y++) {
      const n = y === y0 ? 12 - m0 : 12, ev = events.filter(e => e.y === y);
      if (!n && !ev.length) continue;
      const before = total;
      for (let k = 0; k < n; k++) total += Math.max(total, 0) * i + save;
      const spend = ev.reduce((a, e) => a + e.amt, 0), grow = total - before;
      total -= spend;
      rows.push({ year: y, now: false, grow, spend, names: ev.map(e => e.n), total });
    }
    return rows;
  }

  // 全角の数字や「¥」「,」が混ざっていても読む。空欄は null。
  function parse(s) {
    const t = String(s ?? "").normalize("NFKC").replace(/[−ー–]/g, "-").replace(/[^\d.-]/g, "");
    if (!/\d/.test(t)) return null;
    const v = parseFloat(t.replace(/(?!^)-/g, ""));
    return Number.isFinite(v) ? v : null;
  }
  const parseYen = s => { const v = parse(s); return v === null ? null : Math.max(-1e11, Math.min(1e11, Math.round(v))); };
  const parseRate = s => Math.max(0, Math.min(20, parse(s) ?? 0));

  if (typeof module !== "undefined" && module.exports) { module.exports = { average, project, parseYen, parseRate, addMonths }; return; }

  /* ---------- 画面 ---------- */
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const yen = n => { const r = Math.round(n); return (r < 0 ? "−" : "") + "¥" + Math.abs(r).toLocaleString("ja-JP"); };
  const comma = n => n === null || n === undefined ? "" : Number(n).toLocaleString("ja-JP");
  const short = n => {
    const a = Math.abs(n), s = n < 0 ? "−" : "";
    return a >= 1e8 ? s + +(a / 1e8).toFixed(2) + "億" : a >= 1e4 ? s + +(a / 1e4).toFixed(1).toLocaleString("ja-JP") + "万" : s + a.toLocaleString("ja-JP");
  };
  let api = null, rows = [], view = "now", armed = null;

  const events = () => (api && Array.isArray(api.fc.events) ? api.fc.events : []).filter(e => e && e.id && +e.y && +e.amt > 0)
    .map(e => ({ id: String(e.id), y: +e.y, amt: +e.amt, n: String(e.n || "") })).sort((a, b) => a.y - b.y);

  function render(a) {
    api = a;
    const fc = { ...DEFAULTS, ...a.fc }, set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
    set("fcStart", comma(fc.start)); set("fcSave", comma(fc.save)); set("fcRate", String(fc.rate)); set("fcYears", String(fc.years));
    if (!$("fcYears").value) $("fcYears").value = String(DEFAULTS.years);
    const y0 = +a.month.slice(0, 4);
    if ($("fcEvYear").dataset.from !== String(y0)) {
      $("fcEvYear").dataset.from = y0;
      $("fcEvYear").innerHTML = [...Array(41)].map((_, k) => `<option value="${y0 + k}">${y0 + k}年</option>`).join("");
      $("fcEvYear").value = String(y0 + 1);
    }
    draw();
  }

  function draw() {
    if (!api) return;
    const avg = average(api.entries, api.month), typedStart = parseYen($("fcStart").value), typedSave = parseYen($("fcSave").value);
    const start = typedStart ?? (api.hasAccounts ? api.total : null), save = typedSave ?? (avg ? avg.value : null);
    const years = +$("fcYears").value, evs = events();

    $("fcStart").placeholder = api.hasAccounts ? comma(api.total) : "例：3,000,000";
    $("fcStartHint").textContent = api.hasAccounts ? `空欄なら、登録した口座の合計 ${yen(api.total)} を使います。` : "口座が未登録です。だいたいの金額を入れてください。";
    $("fcSave").placeholder = avg ? comma(avg.value) : "例：50,000";
    $("fcSaveHint").textContent = avg ? `空欄なら、最近の記録${avg.months}か月分の収支の平均 ${yen(avg.value)} を使います（今月は除く）。`
      : "まだ平均を出せる記録（先月まで）がありません。毎月いくら貯めるかを入れてください。";

    const ok = start !== null || save !== null;
    $("fcEmpty").hidden = ok; $("fcResult").hidden = $("fcTableCard").hidden = !ok;
    const y0 = +api.month.slice(0, 4), last = y0 + years;
    $("fcEvents").innerHTML = evs.length ? evs.map(e => `<li><span class="t">${esc(e.n)}<small>${e.y}年${e.y < y0 ? " · 過ぎた年なので計算に入りません" : e.y > last ? " · 期間の外なので計算に入りません" : ""}</small></span><span class="v num">${yen(e.amt)}</span><button class="mv" data-ev="${esc(e.id)}" aria-label="${esc(e.n)}を削除">×</button></li>`).join("")
      : '<li class="empty" style="display:block">車の買い替え・家の修理・教育費など、まとまった支出を足せます</li>';
    armed = null;
    rows = ok ? project({ start: start ?? 0, save: save ?? 0, rate: parseRate($("fcRate").value), years, events: evs, month: api.month }) : [];
    if (!ok) return;

    const end = rows[rows.length - 1], minus = rows.find(r => r.total < 0);
    $("fcEndLbl").textContent = `${last}年末の資産の見込み`;
    $("fcEnd").textContent = yen(end.total); $("fcEnd").className = "big num" + (end.total < 0 ? " neg" : "");
    $("fcFrom").textContent = `今の資産 ${yen(start ?? 0)} ／ 毎月 ${yen(save ?? 0)} ／ 年利 ${parseRate($("fcRate").value)}%`;
    $("fcMinus").hidden = !minus;
    if (minus) $("fcMinus").textContent = minus.now ? "今の資産がマイナス（借入のほうが多い状態）から始まります。" : `${minus.year}年末に資産がマイナスになる見込みです。`;
    $("fcRows").innerHTML = rows.map(r => `<tr><td>${r.now ? "今" : r.year + "年"}${r.names.length ? `<small class="fcn">${esc(r.names.join("、"))}</small>` : ""}</td><td class="num">${r.now ? "—" : yen(r.grow)}</td><td class="num${r.spend ? " neg" : " dim"}">${r.spend ? yen(-r.spend) : "—"}</td><td class="num${r.total < 0 ? " neg" : ""}"><b>${yen(r.total)}</b></td></tr>`).join("");
    chart();
  }

  // 目盛りは 1・2・2.5・5 のきりのよい間隔
  function ticks(lo, hi) {
    const raw = (hi - lo) / 4 || 1, p = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].find(s => s * p >= raw) * p, out = [];
    for (let k = Math.floor(lo / step); k <= Math.ceil(hi / step); k++) out.push(k * step);
    return out;
  }

  let geo = null;
  function chart(pick) {
    const svg = $("fcChart"), w = svg.clientWidth, h = svg.clientHeight;
    if (!w || rows.length < 2) return;
    const v = rows.map(r => r.total), tk = ticks(Math.min(0, ...v), Math.max(1, ...v)), lo = tk[0], hi = tk[tk.length - 1];
    const left = Math.max(...tk.map(t => short(t).length)) * 7 + 10, right = 14, top = 10, bottom = 24;
    const x = k => left + (w - left - right) * k / (rows.length - 1), y = n => top + (h - top - bottom) * (1 - (n - lo) / (hi - lo));
    geo = { x, n: rows.length };
    let s = tk.map(t => `<line x1="${left}" x2="${w - right}" y1="${y(t)}" y2="${y(t)}" stroke="${t === 0 ? "var(--mut)" : "var(--line)"}"/><text x="${left - 6}" y="${y(t) + 3.5}" text-anchor="end" font-size="10" fill="var(--mut)" class="num">${short(t)}</text>`).join("");
    const every = Math.max(1, Math.ceil((rows.length - 1) / 5));
    rows.forEach((r, k) => {
      if (k % every && k !== rows.length - 1 || k !== rows.length - 1 && rows.length - 1 - k < every * .7) return;
      s += `<text x="${x(k)}" y="${h - 6}" text-anchor="${k === rows.length - 1 ? "end" : "middle"}" font-size="10" fill="var(--mut)">${r.now ? "今" : r.year}</text>`;
    });
    s += `<polyline points="${rows.map((r, k) => `${x(k).toFixed(1)},${y(r.total).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--inc)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const dot = (k, c) => `<circle cx="${x(k)}" cy="${y(rows[k].total)}" r="4.5" fill="${c}" stroke="var(--card)" stroke-width="2"/>`;
    rows.forEach((r, k) => { if (r.spend) s += dot(k, "var(--acc)"); });
    if (!rows[rows.length - 1].spend) s += dot(rows.length - 1, "var(--inc)");
    if (pick !== undefined) s += `<line x1="${x(pick)}" x2="${x(pick)}" y1="${top}" y2="${h - bottom}" stroke="var(--ink)" stroke-width="1"/>` + dot(pick, "var(--ink)");
    svg.innerHTML = s;
    const r = rows[pick];
    $("fcRead").textContent = r ? `${r.now ? "今" : r.year + "年末"}　${yen(r.total)}${r.spend ? `（${r.names.join("、")} ${yen(-r.spend)}）` : ""}` : "なぞると年ごとの金額が出ます";
    $("fcLeg").hidden = !rows.some(q => q.spend);
  }

  const patch = p => { if (api) { api.save(p); draw(); } };
  const show = v => {
    view = v;
    $("asNowTab").classList.toggle("on", v === "now"); $("asFcTab").classList.toggle("on", v === "fc");
    $("asNowTab").setAttribute("aria-pressed", v === "now"); $("asFcTab").setAttribute("aria-pressed", v === "fc");
    $("asNowView").hidden = v !== "now"; $("asFcView").hidden = v !== "fc";
    draw();
  };
  $("asNowTab").onclick = () => show("now");
  $("asFcTab").onclick = () => show("fc");

  for (const id of ["fcStart", "fcSave", "fcRate"]) $(id).oninput = draw;
  const commit = { fcStart: () => ({ start: parseYen($("fcStart").value) }), fcSave: () => ({ save: parseYen($("fcSave").value) }), fcRate: () => ({ rate: parseRate($("fcRate").value) }) };
  const tidy = id => { const v = Object.values(commit[id]())[0]; $(id).value = id === "fcRate" ? String(v) : comma(v); };
  for (const id in commit) $(id).onchange = () => { patch(commit[id]()); tidy(id); };
  $("fcYears").onchange = () => patch({ years: +$("fcYears").value });
  // iPhoneの数字キーボードには「−」がないので、ボタンで切り替える
  for (const [btn, id] of [["fcStartSign", "fcStart"], ["fcSaveSign", "fcSave"]]) $(btn).onclick = () => {
    const v = parseYen($(id).value);
    if (v) { $(id).value = comma(-v); patch(commit[id]()); }
    else { $(id).value = $(id).value.trim() === "-" ? "" : "-"; $(id).focus(); }
  };

  $("fcEvAdd").onclick = () => {
    const n = $("fcEvName").value.trim(), amt = Math.abs(parseYen($("fcEvAmt").value) || 0);
    $("fcEvErr").textContent = !n ? "名前を入力してください" : !amt ? "金額を入力してください" : "";
    if (!n || !amt || !api) return;
    const id = "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    $("fcEvName").value = $("fcEvAmt").value = "";
    patch({ events: [...events(), { id, y: +$("fcEvYear").value, amt, n }] });
  };
  $("fcEvents").onclick = e => {
    const b = e.target.closest("button[data-ev]");
    if (!b) return;
    if (armed !== b.dataset.ev) {
      $("fcEvents").querySelectorAll("button[data-ev]").forEach(q => { q.textContent = "×"; q.style.color = ""; });
      armed = b.dataset.ev; b.textContent = "削除"; b.style.color = "var(--acc)"; return;
    }
    patch({ events: events().filter(q => q.id !== b.dataset.ev) });
  };

  const svg = $("fcChart"), point = e => {
    if (!geo) return;
    const px = e.clientX - svg.getBoundingClientRect().left, k = Math.round((px - geo.x(0)) / (geo.x(geo.n - 1) - geo.x(0)) * (geo.n - 1));
    chart(Math.max(0, Math.min(geo.n - 1, k)));
  };
  svg.addEventListener("pointerdown", point);
  svg.addEventListener("pointermove", point);
  svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") chart(); });
  new ResizeObserver(() => chart()).observe(svg);

  window.KakeiboForecast = { render };
})();
