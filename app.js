(() => {
  const PALETTE = [
    "#c084fc", "#b8dc8c", "#60a5fa", "#f472b6", "#facc15", "#34d399", "#fb923c", "#38bdf8", "#a3e635", "#e879f9"
  ];

  const state = {
    latest: null,
    history: [],
    selectedSuite: "all", // "all" | "curated" | "simulated"
    selectedTier: "all",
    statusFilter: "all",
    modelFocus: "all",
    search: ""
  };

  const esc = (s) => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  const fmtDate = (iso) => {
    try {
      const d = new Date(iso);
      return d.toLocaleString(undefined, {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
      });
    } catch {
      return iso || "—";
    }
  };

  const heatClass = (pct) => {
    if (pct >= 85) return "heat-hi";
    if (pct >= 70) return "heat-mid";
    if (pct >= 45) return "heat-warn";
    return "heat-low";
  };

  function inSelectedSuite(c) {
    if (state.selectedSuite === "curated") return c.tier <= 10;
    if (state.selectedSuite === "simulated") return c.tier >= 11;
    return true;
  }

  function computeScopedView() {
    const data = state.latest;
    const cases = data.cases.filter(inSelectedSuite);
    const caseIds = new Set(cases.map((c) => c.id));
    const casesById = new Map(cases.map((c) => [c.id, c]));

    const models = data.models.map((m) => {
      const evals = m.results.filter((r) => caseIds.has(r.caseId));
      const total = evals.length || 1;
      const passed = evals.filter((r) => r.status === "pass").length;
      const partial = evals.filter((r) => r.status === "partial").length;
      const failed = evals.filter((r) => r.status === "fail").length;
      const regressed = evals.filter((r) => r.status === "regressed").length;

      const cleanEvals = evals.filter((r) => casesById.get(r.caseId)?.strictNoChange);
      const errorEvals = evals.filter((r) => !casesById.get(r.caseId)?.strictNoChange);
      const cleanPreservationPct = cleanEvals.length
        ? (cleanEvals.filter((r) => r.status === "pass").length * 100) / cleanEvals.length
        : 100;
      const avgWordAccuracyPct = evals.reduce((a, r) => a + r.wordAccuracyPct, 0) / total;
      const avgErrorFixPct = errorEvals.length
        ? errorEvals.reduce((a, r) => a + r.errorFixPct, 0) / errorEvals.length
        : 100;
      const avgLatencyMs = evals.reduce((a, r) => a + r.totalMs, 0) / total;

      const tiersMap = new Map();
      for (const c of cases) {
        if (!tiersMap.has(c.tier)) {
          tiersMap.set(c.tier, { tier: c.tier, tierName: c.tierName, ids: new Set() });
        }
        tiersMap.get(c.tier).ids.add(c.id);
      }
      const tiers = [...tiersMap.values()]
        .sort((a, b) => a.tier - b.tier)
        .map((t) => {
          const te = evals.filter((r) => t.ids.has(r.caseId));
          const tp = te.filter((r) => r.status === "pass").length;
          return {
            tier: t.tier,
            tierName: t.tierName,
            total: te.length,
            passed: tp,
            passRatePct: te.length ? (tp * 100) / te.length : 0,
            avgWordAccuracyPct: te.length ? te.reduce((a, r) => a + r.wordAccuracyPct, 0) / te.length : 0
          };
        });

      return {
        spec: m.spec,
        totalCases: evals.length,
        passed,
        partial,
        failed,
        regressed,
        passRatePct: (passed * 100) / total,
        cleanPreservationPct,
        avgWordAccuracyPct,
        avgErrorFixPct,
        avgLatencyMs,
        tiers,
        results: evals
      };
    });

    return { cases, models };
  }

  function highlightAgainstExpected(actual, expected) {
    const aWords = actual.split(/(\s+)/);
    const eSet = new Set(
      expected.toLowerCase().replace(/\u2019/g, "'").split(/\s+/).filter(Boolean)
    );
    return aWords.map((tok) => {
      if (/^\s+$/.test(tok)) return esc(tok);
      const norm = tok.toLowerCase().replace(/\u2019/g, "'");
      if (eSet.has(norm)) return esc(tok);
      return `<span class="diff-miss">${esc(tok)}</span>`;
    }).join("");
  }

  async function init() {
    const bust = Date.now();
    try {
      const [latestRes, histRes] = await Promise.all([
        fetch(`./data/latest.json?t=${bust}`),
        fetch(`./data/history.json?t=${bust}`)
      ]);
      if (!latestRes.ok) throw new Error(`HTTP ${latestRes.status} loading latest.json`);
      state.latest = await latestRes.json();
      state.history = histRes.ok ? await histRes.json() : [];
      renderAll();
      bindEvents();
    } catch (err) {
      document.getElementById("changeNote").textContent =
        `Could not load benchmark results yet (${err.message}).`;
    }
  }

  function renderAll() {
    const data = state.latest;
    if (!data) return;

    const curatedCount = data.cases.filter((c) => c.tier <= 10).length;
    const simCases = data.cases.filter((c) => c.tier >= 11);
    const simCount = simCases.length;
    const maxSimIdx = simCases.length ? Math.max(...simCases.map((c) => c.tier)) - 11 : 3;
    const tabs = document.querySelectorAll("#suiteTabs .suite-tab");
    tabs.forEach((btn) => {
      const s = btn.dataset.suite;
      btn.classList.toggle("active", s === state.selectedSuite);
      if (s === "all") btn.textContent = `All Suites (${data.totalCases})`;
      if (s === "curated") btn.textContent = `Curated Ladder T0–T10 (${curatedCount})`;
      if (s === "simulated") btn.textContent = `Simulated Physics Sim 0–${maxSimIdx} (${simCount})`;
    });
    if (simCount === 0) {
      document.getElementById("suiteTabs").style.display = "none";
    } else {
      document.getElementById("suiteTabs").style.display = "flex";
    }

    document.getElementById("versionPill").textContent = `v${data.appVersion}`;
    document.getElementById("casesPill").textContent = `${data.totalCases} cases • ${data.models.length} models`;
    document.getElementById("updatedPill").textContent = `Updated ${fmtDate(data.timestampIso)}`;
    document.getElementById("changeNote").textContent = data.changeNote || "";
    document.getElementById("pipelineDesc").textContent = data.pipelineDescription || "";
    document.getElementById("footerRunId").textContent = `Run ID: ${data.runId}`;

    const modelSel = document.getElementById("modelFocus");
    modelSel.innerHTML = `<option value="all">Models: Show all (${data.models.length})</option>` +
      data.models.map((m) => `<option value="${esc(m.spec.id)}">${esc(m.spec.displayName)}</option>`).join("");
    modelSel.value = state.modelFocus;

    renderScopedViews();
    renderHistory();
  }

  function renderScopedViews() {
    const view = computeScopedView();
    renderLeaderboard(view);
    renderMatrix(view);
    renderTierChips(view);
    renderCases(view);
  }

  function renderLeaderboard(view) {
    const grid = document.getElementById("leaderboardGrid");
    const sorted = [...view.models].sort((a, b) =>
      b.passRatePct - a.passRatePct || b.avgWordAccuracyPct - a.avgWordAccuracyPct
    );

    grid.innerHTML = sorted.map((m) => {
      const denom = m.totalCases || 1;
      const passW = (m.passed / denom) * 100;
      const partW = (m.partial / denom) * 100;
      const failW = (m.failed / denom) * 100;
      const regW = (m.regressed / denom) * 100;
      const active = state.modelFocus === m.spec.id ? "active" : "";
      const ceilingCls = m.spec.category === "ceiling" ? "is-ceiling" : (m.spec.category === "finetuned" ? "is-finetuned" : "");
      const tagClass = `tag-${m.spec.category}`;
      const sizeStr = m.spec.category === "ceiling" ? "Cloud" : (m.spec.phoneSizeMb > 0 ? `${m.spec.phoneSizeMb} MB` : "0 MB");
      const latStr = m.spec.category === "ceiling" ? "Blind" : `${m.avgLatencyMs.toFixed(0)} ms`;

      return `
        <article class="model-card ${active} ${ceilingCls}" data-model-id="${esc(m.spec.id)}">
          <div class="model-card-top">
            <div class="model-name">${esc(m.spec.displayName)}</div>
            <span class="model-tag ${tagClass}">${esc(m.spec.category)}</span>
          </div>
          <div class="big-score">
            <span class="big-pct">${m.passRatePct.toFixed(1)}%</span>
            <span class="big-frac">${m.passed}/${m.totalCases} passed</span>
          </div>
          <div class="bar-track" title="Pass ${m.passed} • Partial ${m.partial} • Fail ${m.failed} • Regressed ${m.regressed}">
            <div class="bar-pass" style="width:${passW}%"></div>
            <div class="bar-partial" style="width:${partW}%"></div>
            <div class="bar-fail" style="width:${failW}%"></div>
            <div class="bar-regress" style="width:${regW}%"></div>
          </div>
          <div class="model-metrics">
            <div class="metric-item"><span>Clean</span><span class="metric-val ${m.cleanPreservationPct === 100 ? "good" : "bad"}">${m.cleanPreservationPct.toFixed(0)}%</span></div>
            <div class="metric-item"><span>Word Acc</span><span class="metric-val">${m.avgWordAccuracyPct.toFixed(1)}%</span></div>
            <div class="metric-item"><span>Regressions</span><span class="metric-val ${m.regressed > 0 ? "bad" : "good"}">${m.regressed}</span></div>
            <div class="metric-item"><span>Phone Size</span><span class="metric-val">${sizeStr}</span></div>
            <div class="metric-item"><span>PC Avg</span><span class="metric-val">${latStr}</span></div>
            <div class="metric-item"><span>Err Fixed</span><span class="metric-val">${m.avgErrorFixPct.toFixed(0)}%</span></div>
          </div>
          <div class="model-note">${esc(m.spec.note)}</div>
        </article>
      `;
    }).join("");

    grid.querySelectorAll(".model-card").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.modelId;
        state.modelFocus = state.modelFocus === id ? "all" : id;
        document.getElementById("modelFocus").value = state.modelFocus;
        renderScopedViews();
      });
    });
  }

  function renderMatrix(view) {
    const table = document.getElementById("matrixTable");
    const models = [...view.models].sort((a, b) =>
      b.passRatePct - a.passRatePct || b.avgWordAccuracyPct - a.avgWordAccuracyPct
    );
    const tiers = models[0]?.tiers || [];

    const headCols = tiers.map((t) => {
      const shortPrefix = t.tier >= 11 ? `Sim-${t.tier - 11}` : `T${t.tier}`;
      const shortName = t.tierName.replace(/^Sim-\d+:\s*/, "");
      return `<th>${shortPrefix}<br/>${esc(shortName)}</th>`;
    }).join("");

    const rows = models.map((m) => {
      const cells = m.tiers.map((t) => `
        <td>
          <button class="cell-btn ${heatClass(t.passRatePct)}" data-tier="${t.tier}" data-model="${esc(m.spec.id)}" title="Word accuracy: ${t.avgWordAccuracyPct.toFixed(1)}%">
            <span class="cell-pct">${t.passRatePct.toFixed(0)}%</span>
            <span class="cell-frac">${t.passed}/${t.total} • ${t.avgWordAccuracyPct.toFixed(0)}%w</span>
          </button>
        </td>
      `).join("");
      return `
        <tr>
          <td><strong>${esc(m.spec.displayName)}</strong></td>
          <td><span class="pill pill-accent">${m.passRatePct.toFixed(1)}%</span></td>
          ${cells}
        </tr>
      `;
    }).join("");

    table.innerHTML = `
      <thead>
        <tr>
          <th>Model</th>
          <th>Overall</th>
          ${headCols}
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    `;

    table.querySelectorAll(".cell-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedTier = btn.dataset.tier;
        state.modelFocus = btn.dataset.model;
        document.getElementById("modelFocus").value = state.modelFocus;
        renderScopedViews();
        document.getElementById("explorerSection").scrollIntoView({ behavior: "smooth" });
      });
    });
  }

  function renderHistory() {
    const hist = state.history || [];
    const wrap = document.getElementById("historyChartWrap");
    const legend = document.getElementById("historyLegend");
    const table = document.getElementById("historyTable");

    if (!hist.length) {
      wrap.innerHTML = `<div class="empty-state">No historical runs recorded yet.</div>`;
      return;
    }

    const latestModels = state.latest.models;
    const modelIds = latestModels.map((m) => m.spec.id);
    const modelNames = Object.fromEntries(latestModels.map((m) => [m.spec.id, m.spec.displayName]));

    const W = 760, H = 210, padL = 44, padR = 24, padT = 18, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const xFor = (i) => hist.length === 1 ? padL + plotW / 2 : padL + (i / (hist.length - 1)) * plotW;
    const yFor = (pct) => padT + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

    let gridSvg = "";
    for (const v of [0, 25, 50, 75, 100]) {
      const y = yFor(v);
      gridSvg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#262e3d" stroke-width="1"/>`;
      gridSvg += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#8b96aa" font-size="11">${v}%</text>`;
    }

    let xLabels = "";
    hist.forEach((entry, idx) => {
      const x = xFor(idx);
      xLabels += `<text x="${x}" y="${H - 10}" text-anchor="middle" fill="#8b96aa" font-size="10.5">v${esc(entry.appVersion.replace("-smartboard", ""))}</text>`;
    });

    let seriesSvg = "";
    modelIds.forEach((id, mIdx) => {
      const color = PALETTE[mIdx % PALETTE.length];
      const pts = [];
      hist.forEach((entry, idx) => {
        const found = entry.models.find((mm) => mm.id === id);
        if (found) pts.push({ x: xFor(idx), y: yFor(found.passRatePct), pct: found.passRatePct, ver: entry.appVersion });
      });
      if (pts.length > 1) {
        const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        seriesSvg += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round"/>`;
      }
      pts.forEach((p) => {
        seriesSvg += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="${color}" stroke="#0f1217" stroke-width="1.5"><title>${esc(modelNames[id])} (v${esc(p.ver)}): ${p.pct.toFixed(1)}%</title></circle>`;
      });
    });

    wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${gridSvg}${xLabels}${seriesSvg}</svg>`;
    legend.innerHTML = modelIds.map((id, i) => `
      <span class="legend-item">
        <span class="legend-dot" style="background:${PALETTE[i % PALETTE.length]}"></span>
        <span>${esc(modelNames[id])}</span>
      </span>
    `).join("");

    const rows = [...hist].reverse().map((h) => {
      const bestOnDevice = h.models
        .filter((m) => m.category === "on-device" || m.category === "finetuned")
        .sort((a, b) => b.passRatePct - a.passRatePct)[0];
      return `
        <tr>
          <td><strong>v${esc(h.appVersion)}</strong></td>
          <td>${fmtDate(h.timestampIso)}</td>
          <td style="text-align:left">${esc(h.changeNote)}</td>
          <td>${h.totalCases}</td>
          <td>${bestOnDevice ? `${esc(bestOnDevice.displayName)}: <strong>${bestOnDevice.passRatePct.toFixed(1)}%</strong> (${bestOnDevice.avgWordAccuracyPct.toFixed(1)}%w)` : "—"}</td>
          <td>${bestOnDevice ? `${bestOnDevice.regressed}` : "—"}</td>
        </tr>
      `;
    }).join("");

    table.innerHTML = `
      <thead>
        <tr>
          <th>Version</th>
          <th>Date</th>
          <th style="text-align:left">Change Note</th>
          <th>Cases</th>
          <th>Best On-Device</th>
          <th>Regressions</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    `;
  }

  function renderTierChips(view) {
    const wrap = document.getElementById("tierChips");
    const tiers = view.models[0]?.tiers || [];
    const chips = [
      { key: "all", label: `All Tiers (${view.cases.length})` },
      ...tiers.map((t) => ({
        key: String(t.tier),
        label: t.tier >= 11 ? `${t.tierName} (${t.total})` : `T${t.tier}: ${t.tierName} (${t.total})`
      }))
    ];
    wrap.innerHTML = chips.map((c) => `
      <button class="chip ${state.selectedTier === c.key ? "active" : ""}" data-tier="${c.key}">${esc(c.label)}</button>
    `).join("");

    wrap.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedTier = btn.dataset.tier;
        renderScopedViews();
      });
    });
  }

  function renderCases(view) {
    const list = document.getElementById("casesList");
    const q = state.search.trim().toLowerCase();

    const modelsToShow = state.modelFocus === "all"
      ? view.models
      : view.models.filter((m) => m.spec.id === state.modelFocus);

    const evalMap = new Map();
    view.models.forEach((m) => {
      const mMap = new Map();
      m.results.forEach((r) => mMap.set(r.caseId, r));
      evalMap.set(m.spec.id, mMap);
    });

    const filtered = view.cases.filter((c) => {
      if (state.selectedTier !== "all" && String(c.tier) !== state.selectedTier) return false;
      if (q) {
        const hay = `${c.id} ${c.label} ${c.tierName} ${c.input} ${c.expected}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const statuses = modelsToShow.map((m) => evalMap.get(m.spec.id)?.get(c.id)?.status || "fail");
      if (state.statusFilter === "any_miss" && !statuses.some((s) => s !== "pass")) return false;
      if (state.statusFilter === "any_regressed" && !statuses.some((s) => s === "regressed")) return false;
      if (state.statusFilter === "all_passed" && !statuses.every((s) => s === "pass")) return false;
      if (state.statusFilter === "diff_models" && new Set(statuses).size <= 1) return false;
      return true;
    });

    document.getElementById("explorerCount").textContent =
      `Showing ${filtered.length} of ${view.cases.length} cases`;

    if (!filtered.length) {
      list.innerHTML = `<div class="card empty-state">No test cases match your current filters.</div>`;
      return;
    }

    const stage1Model = view.models.find((m) => m.spec.id === "char_decoder_only") || view.models[0];
    list.innerHTML = filtered.map((c) => {
      const firstEval = evalMap.get(stage1Model.spec.id)?.get(c.id);
      const stage1Text = firstEval?.stage1Output ?? c.input;
      const stage1Changed = stage1Text !== c.input;
      const tierBadge = c.tier >= 11 ? esc(c.tierName) : `T${c.tier} • ${esc(c.tierName)}`;

      const rowsHtml = modelsToShow.map((m) => {
        const ev = evalMap.get(m.spec.id)?.get(c.id);
        if (!ev) return "";
        const outHtml = ev.status === "pass"
          ? esc(ev.finalOutput)
          : highlightAgainstExpected(ev.finalOutput, c.expected);
        const rawBlock = ev.rawLlmOutput
          ? `<details class="raw-llm"><summary>Raw LLM output</summary><pre>${esc(ev.rawLlmOutput)}</pre></details>`
          : "";
        return `
          <div class="model-row">
            <div class="row-model">${esc(m.spec.displayName)}</div>
            <div><span class="status-badge st-${esc(ev.status)}">${esc(ev.status)}</span></div>
            <div class="row-output">${outHtml}${rawBlock}</div>
            <div class="row-meta">${ev.wordAccuracyPct.toFixed(0)}%w • ${ev.totalMs.toFixed(0)}ms</div>
          </div>
        `;
      }).join("");

      return `
        <article class="case-card">
          <div class="case-header">
            <div class="case-title-wrap">
              <span class="tier-badge">${tierBadge}</span>
              <span class="case-label">${esc(c.label)}</span>
            </div>
            <span class="case-id">${esc(c.id)}</span>
          </div>
          <div class="io-grid">
            <div class="io-box">
              <div class="io-label">Typed Input</div>
              <div class="io-text">${esc(c.input)}</div>
            </div>
            <div class="io-box">
              <div class="io-label">Expected Target ${c.strictNoChange ? "(Must Not Edit)" : ""}</div>
              <div class="io-text">${esc(c.expected)}</div>
            </div>
            <div class="io-box">
              <div class="io-label">Stage 1 CharDecoder (&lt;3ms) ${stage1Changed ? "• Repaired" : "• Unchanged"}</div>
              <div class="io-text">${esc(stage1Text)}</div>
            </div>
          </div>
          <div class="model-rows">${rowsHtml}</div>
        </article>
      `;
    }).join("");
  }

  function bindEvents() {
    document.querySelectorAll("#suiteTabs .suite-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedSuite = btn.dataset.suite;
        state.selectedTier = "all";
        renderAll();
      });
    });
    document.getElementById("searchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      renderScopedViews();
    });
    document.getElementById("statusFilter").addEventListener("change", (e) => {
      state.statusFilter = e.target.value;
      renderScopedViews();
    });
    document.getElementById("modelFocus").addEventListener("change", (e) => {
      state.modelFocus = e.target.value;
      renderScopedViews();
    });
  }

  init();
})();
