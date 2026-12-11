(() => {
  const PALETTE = [
    "#c084fc", "#b8dc8c", "#60a5fa", "#f472b6", "#facc15", "#34d399", "#fb923c", "#38bdf8", "#a3e635", "#e879f9"
  ];

  const state = {
    latest: null,
    history: [],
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

    document.getElementById("versionPill").textContent = `v${data.appVersion}`;
    document.getElementById("casesPill").textContent = `${data.totalCases} cases • ${data.models.length} models`;
    document.getElementById("updatedPill").textContent = `Updated ${fmtDate(data.timestampIso)}`;
    document.getElementById("changeNote").textContent = data.changeNote || "";
    document.getElementById("pipelineDesc").textContent = data.pipelineDescription || "";
    document.getElementById("footerRunId").textContent = `Run ID: ${data.runId}`;

    // Populate model dropdown
    const modelSel = document.getElementById("modelFocus");
    modelSel.innerHTML = `<option value="all">Models: Show all (${data.models.length})</option>` +
      data.models.map((m) => `<option value="${esc(m.spec.id)}">${esc(m.spec.displayName)}</option>`).join("");
    modelSel.value = state.modelFocus;

    renderLeaderboard();
    renderMatrix();
    renderHistory();
    renderTierChips();
    renderCases();
  }

  function renderLeaderboard() {
    const grid = document.getElementById("leaderboardGrid");
    const sorted = [...state.latest.models].sort((a, b) =>
      b.passRatePct - a.passRatePct || b.avgWordAccuracyPct - a.avgWordAccuracyPct
    );

    grid.innerHTML = sorted.map((m) => {
      const passW = (m.passed / m.totalCases) * 100;
      const partW = (m.partial / m.totalCases) * 100;
      const failW = (m.failed / m.totalCases) * 100;
      const regW = (m.regressed / m.totalCases) * 100;
      const active = state.modelFocus === m.spec.id ? "active" : "";
      const ceilingCls = m.spec.category === "ceiling" ? "is-ceiling" : "";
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
            <div class="metric-item"><span>Clean (T0)</span><span class="metric-val ${m.cleanPreservationPct === 100 ? "good" : "bad"}">${m.cleanPreservationPct.toFixed(0)}%</span></div>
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
        renderLeaderboard();
        renderCases();
      });
    });
  }

  function renderMatrix() {
    const table = document.getElementById("matrixTable");
    const models = [...state.latest.models].sort((a, b) => b.passRatePct - a.passRatePct);
    const tiers = models[0]?.tiers || [];

    const headCols = tiers.map((t) =>
      `<th>T${t.tier}<br/>${esc(t.tierName)}</th>`
    ).join("");

    const rows = models.map((m) => {
      const cells = m.tiers.map((t) => `
        <td>
          <button class="cell-btn ${heatClass(t.passRatePct)}" data-tier="${t.tier}" data-model="${esc(m.spec.id)}">
            <span class="cell-pct">${t.passRatePct.toFixed(0)}%</span>
            <span class="cell-frac">${t.passed}/${t.total}</span>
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
        renderLeaderboard();
        renderTierChips();
        renderCases();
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
      xLabels += `<text x="${x}" y="${H - 10}" text-anchor="middle" fill="#8b96aa" font-size="11">v${esc(entry.appVersion)}</text>`;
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

    // Run history log table (newest first)
    const rows = [...hist].reverse().map((h) => {
      const bestOnDevice = h.models
        .filter((m) => m.category === "on-device")
        .sort((a, b) => b.passRatePct - a.passRatePct)[0];
      return `
        <tr>
          <td><strong>v${esc(h.appVersion)}</strong></td>
          <td>${fmtDate(h.timestampIso)}</td>
          <td style="text-align:left">${esc(h.changeNote)}</td>
          <td>${h.totalCases}</td>
          <td>${bestOnDevice ? `${esc(bestOnDevice.displayName)}: <strong>${bestOnDevice.passRatePct.toFixed(1)}%</strong>` : "—"}</td>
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
          <th>Flagship Score</th>
          <th>Regressions</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    `;
  }

  function renderTierChips() {
    const wrap = document.getElementById("tierChips");
    const tiers = state.latest.models[0]?.tiers || [];
    const chips = [
      { key: "all", label: `All Tiers (${state.latest.totalCases})` },
      ...tiers.map((t) => ({ key: String(t.tier), label: `T${t.tier}: ${t.tierName} (${t.total})` }))
    ];
    wrap.innerHTML = chips.map((c) => `
      <button class="chip ${state.selectedTier === c.key ? "active" : ""}" data-tier="${c.key}">${esc(c.label)}</button>
    `).join("");

    wrap.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedTier = btn.dataset.tier;
        renderTierChips();
        renderCases();
      });
    });
  }

  function renderCases() {
    const list = document.getElementById("casesList");
    const data = state.latest;
    const q = state.search.trim().toLowerCase();

    // Index evaluations by (modelId -> caseId)
    const modelsToShow = state.modelFocus === "all"
      ? data.models
      : data.models.filter((m) => m.spec.id === state.modelFocus);

    const evalMap = new Map();
    data.models.forEach((m) => {
      const mMap = new Map();
      m.results.forEach((r) => mMap.set(r.caseId, r));
      evalMap.set(m.spec.id, mMap);
    });

    const filtered = data.cases.filter((c) => {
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
      `Showing ${filtered.length} of ${data.cases.length} cases`;

    if (!filtered.length) {
      list.innerHTML = `<div class="card empty-state">No test cases match your current filters.</div>`;
      return;
    }

    const stage1Model = data.models.find((m) => m.spec.id === "char_decoder_only") || data.models[0];
    list.innerHTML = filtered.map((c) => {
      const firstEval = evalMap.get(stage1Model.spec.id)?.get(c.id);
      const stage1Text = firstEval?.stage1Output ?? c.input;
      const stage1Changed = stage1Text !== c.input;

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
            <div class="row-meta">${ev.wordAccuracyPct.toFixed(0)}% • ${ev.totalMs.toFixed(0)}ms</div>
          </div>
        `;
      }).join("");

      return `
        <article class="case-card">
          <div class="case-header">
            <div class="case-title-wrap">
              <span class="tier-badge">T${c.tier} • ${esc(c.tierName)}</span>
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
    document.getElementById("searchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      renderCases();
    });
    document.getElementById("statusFilter").addEventListener("change", (e) => {
      state.statusFilter = e.target.value;
      renderCases();
    });
    document.getElementById("modelFocus").addEventListener("change", (e) => {
      state.modelFocus = e.target.value;
      renderLeaderboard();
      renderCases();
    });
  }

  init();
})();
