/* =========================================================
   Graphiques SVG maison — Bet & Stock
   Ligne cumulée multi-séries avec crosshair + infobulle,
   étiquettes de fin, navigation clavier; mini-sparkline.
   ========================================================= */

const Charts = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";

  function el(name, attrs = {}) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  /* Bornes d'axe arrondies à des valeurs propres (0 / 10 / 20…) */
  function niceTicks(min, max, count = 4) {
    if (min === max) { min -= 1; max += 1; }
    const span = max - min;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const norm = step0 / mag;
    const step = (norm >= 5 ? 10 : norm >= 2.5 ? 5 : norm >= 1.5 ? 2.5 : norm >= 1 ? 1.5 : 1) * mag;
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
    return ticks;
  }

  /* ------------------------------------------------------
     Courbe multi-séries
     opts = { dates: [Date], series: [{name, color, values}],
              format: v => string, ariaLabel }
     ------------------------------------------------------ */
  function lineChart(holder, opts) {
    holder.textContent = "";
    const width = Math.max(holder.clientWidth || 640, 300);
    const narrow = width < 560;
    const height = narrow ? 240 : 300;
    const M = { top: 14, right: narrow ? 84 : 118, bottom: 30, left: 46 };
    const iw = width - M.left - M.right;
    const ih = height - M.top - M.bottom;

    const { dates, series, format } = opts;
    const n = dates.length;
    if (!n || !series.length) return;

    const surface = cssVar("--surface") || "#fff";
    const gridCol = cssVar("--grid") || "#ddd";
    const zeroCol = cssVar("--hairline") || "#bbb";

    const allVals = series.flatMap((s) => s.values);
    const vMin = Math.min(0, ...allVals);
    const vMax = Math.max(0, ...allVals);
    const ticks = niceTicks(vMin, vMax, 4);
    const yLo = ticks[0];
    const yHi = ticks[ticks.length - 1];

    const x = (i) => M.left + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = (v) => M.top + ih - ((v - yLo) / (yHi - yLo)) * ih;

    const svg = el("svg", {
      width, height,
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      tabindex: "0",
      "aria-label": opts.ariaLabel || "Graphique de gains cumulés",
    });

    /* grille horizontale (pointillée, sauf la ligne zéro) */
    for (const t of ticks) {
      const attrs = {
        x1: M.left, x2: M.left + iw, y1: y(t), y2: y(t),
        stroke: t === 0 ? zeroCol : gridCol, "stroke-width": 1,
      };
      if (t !== 0) attrs["stroke-dasharray"] = "3 4";
      svg.appendChild(el("line", attrs));
      const lbl = el("text", { x: M.left - 8, y: y(t) + 3.5, "text-anchor": "end", class: "axis-text" });
      lbl.textContent = format(t, true);
      svg.appendChild(lbl);
    }

    /* repères de dates (~5) */
    const xtCount = narrow ? 3 : 5;
    for (let k = 0; k < xtCount; k++) {
      const i = Math.round((k / (xtCount - 1)) * (n - 1));
      const lbl = el("text", {
        x: x(i), y: M.top + ih + 20,
        "text-anchor": k === 0 ? "start" : k === xtCount - 1 ? "end" : "middle",
        class: "axis-text",
      });
      lbl.textContent = dates[i].toLocaleDateString("fr-CA", { day: "numeric", month: "short" });
      svg.appendChild(lbl);
    }

    /* tracés : ligne 2px, point final ≥8px avec anneau surface.
       dashedTail : dernier segment en tirets + point creux (part non réalisée). */
    series.forEach((s) => {
      const li = s.values.length - 1;
      const tail = !!s.dashedTail && s.values.length >= 2;
      const solidEnd = tail ? li - 1 : li;
      let d = "";
      for (let i = 0; i <= solidEnd; i++) d += `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s.values[i]).toFixed(1)}`;
      svg.appendChild(el("path", {
        d, fill: "none", stroke: s.color, "stroke-width": 2,
        "stroke-linecap": "round", "stroke-linejoin": "round",
      }));
      if (tail) {
        svg.appendChild(el("path", {
          d: `M${x(li - 1).toFixed(1)},${y(s.values[li - 1]).toFixed(1)}L${x(li).toFixed(1)},${y(s.values[li]).toFixed(1)}`,
          fill: "none", stroke: s.color, "stroke-width": 2,
          "stroke-linecap": "round", "stroke-dasharray": "5 5",
        }));
      }
      svg.appendChild(el("circle", {
        cx: x(li), cy: y(s.values[li]), r: 4.5,
        fill: tail ? surface : s.color,
        stroke: tail ? s.color : surface, "stroke-width": 2,
      }));
    });

    /* étiquettes de fin — collision gérée par écartement + ligne-guide */
    const ends = series
      .map((s) => ({ s, yPos: y(s.values[s.values.length - 1]), val: s.values[s.values.length - 1] }))
      .sort((a, b) => a.yPos - b.yPos);
    const MIN_GAP = 30;
    for (let i = 1; i < ends.length; i++) {
      if (ends[i].yPos - ends[i - 1].yPos < MIN_GAP) ends[i].yPos = ends[i - 1].yPos + MIN_GAP;
    }
    ends.forEach((e) => {
      const trueY = y(e.val);
      const lx = M.left + iw + 12;
      if (Math.abs(e.yPos - trueY) > 4) {
        svg.appendChild(el("line", {
          x1: M.left + iw + 5, y1: trueY, x2: lx - 2, y2: e.yPos - 4,
          stroke: gridCol, "stroke-width": 1,
        }));
      }
      const g = el("text", { x: lx, y: e.yPos, class: "end-label" });
      const t1 = el("tspan", { x: lx, dy: 0 });
      t1.textContent = format(e.val);
      const t2 = el("tspan", { x: lx, dy: 14, class: "series-sub" });
      t2.textContent = e.s.name;
      g.appendChild(t1);
      g.appendChild(t2);
      svg.appendChild(g);
    });

    /* infobulle + crosshair */
    const tooltip = document.createElement("div");
    tooltip.className = "chart-tooltip";
    holder.appendChild(tooltip);

    const cross = el("line", {
      y1: M.top, y2: M.top + ih, stroke: zeroCol, "stroke-width": 1, opacity: 0,
    });
    svg.appendChild(cross);

    const dots = series.map((s) => {
      const c = el("circle", { r: 4.5, fill: s.color, stroke: surface, "stroke-width": 2, opacity: 0 });
      svg.appendChild(c);
      return c;
    });

    let activeIdx = -1;

    function showAt(i) {
      activeIdx = i;
      const px = x(i);
      cross.setAttribute("x1", px);
      cross.setAttribute("x2", px);
      cross.setAttribute("opacity", 1);
      series.forEach((s, k) => {
        dots[k].setAttribute("cx", px);
        dots[k].setAttribute("cy", y(s.values[i]));
        dots[k].setAttribute("opacity", 1);
      });

      tooltip.textContent = "";
      const dt = document.createElement("div");
      dt.className = "tt-date";
      dt.textContent = dates[i].toLocaleDateString("fr-CA", { weekday: "short", day: "numeric", month: "short" });
      tooltip.appendChild(dt);
      series.forEach((s) => {
        const row = document.createElement("div");
        row.className = "tt-row";
        const key = document.createElement("span");
        key.className = "tt-key";
        key.style.background = s.color;
        const val = document.createElement("span");
        val.className = "tt-val";
        val.textContent = format(s.values[i]);
        const name = document.createElement("span");
        name.className = "tt-name";
        name.textContent = s.name;
        row.append(key, val, name);
        tooltip.appendChild(row);
        if (s.tailNote && i === n - 1) {
          const note = document.createElement("div");
          note.className = "tt-note";
          note.textContent = s.tailNote;
          tooltip.appendChild(note);
        }
      });
      tooltip.classList.add("visible");

      const hw = holder.clientWidth;
      const tw = tooltip.offsetWidth;
      let left = px + 14;
      if (left + tw > hw - 4) left = px - tw - 14;
      tooltip.style.left = `${Math.max(4, left)}px`;
      tooltip.style.top = `${M.top + 6}px`;
    }

    function hide() {
      activeIdx = -1;
      cross.setAttribute("opacity", 0);
      dots.forEach((d) => d.setAttribute("opacity", 0));
      tooltip.classList.remove("visible");
    }

    svg.addEventListener("pointermove", (ev) => {
      const rect = svg.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const frac = (mx - M.left) / iw;
      const i = Math.max(0, Math.min(n - 1, Math.round(frac * (n - 1))));
      showAt(i);
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
        ev.preventDefault();
        const start = activeIdx === -1 ? n - 1 : activeIdx;
        const next = ev.key === "ArrowRight" ? Math.min(n - 1, start + 1) : Math.max(0, start - 1);
        showAt(next);
      } else if (ev.key === "Escape") hide();
    });
    svg.addEventListener("blur", hide);

    holder.appendChild(svg);
  }

  /* ------------------------------------------------------
     Sparkline 12 points : ligne discrète, dernier point accent
     ------------------------------------------------------ */
  function sparkline(holder, values, { width = 130, height = 36 } = {}) {
    holder.textContent = "";
    if (values.length < 2) return;
    const pad = 5;
    const vMin = Math.min(...values);
    const vMax = Math.max(...values);
    const span = vMax - vMin || 1;
    const x = (i) => pad + (i / (values.length - 1)) * (width - pad * 2);
    const y = (v) => pad + (1 - (v - vMin) / span) * (height - pad * 2);

    const svg = el("svg", { width, height, viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true", class: "spark" });
    const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    svg.appendChild(el("path", {
      d, fill: "none", stroke: cssVar("--ink-3"), "stroke-width": 2,
      "stroke-linecap": "round", "stroke-linejoin": "round", opacity: 0.7,
    }));
    svg.appendChild(el("circle", {
      cx: x(values.length - 1), cy: y(values[values.length - 1]), r: 3.5,
      fill: cssVar("--accent"), stroke: cssVar("--surface"), "stroke-width": 2,
    }));
    holder.appendChild(svg);
  }

  return { lineChart, sparkline };
})();
