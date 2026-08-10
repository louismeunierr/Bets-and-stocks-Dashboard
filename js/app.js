/* =========================================================
   Bet & Stock — logique applicative
   Rendu des onglets, calculs de performance, formulaires,
   thème. Les données viennent de js/data.js (futur Supabase);
   les saisies personnelles vivent dans localStorage.
   ========================================================= */

(() => {
  "use strict";

  /* ---------- Persistance locale ---------- */
  const LS = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch { return fallback; }
    },
    set(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* stockage privé indisponible */ }
    },
  };

  const state = {
    settings: { ...DB.settings, ...LS.get("bs_settings", {}) },
    theme: LS.get("bs_theme", "dark"), // terminal sombre par défaut; « auto » suit l'OS
    myTrades: LS.get("bs_my_trades", []),
    myBets: LS.get("bs_my_bets", []),
    range: "all",
    remote: false, // vrai quand les données viennent de Supabase
  };

  /* ---------- Formats (fr-CA) ---------- */
  const fmtMoney = (v, { sign = false, decimals = 2 } = {}) => {
    const abs = Math.abs(v).toLocaleString("fr-CA", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    const s = v < -0.004 ? "−" : sign && v > 0.004 ? "+" : "";
    return `${s}${abs} $`;
  };
  const fmtPct = (v, { sign = true } = {}) => {
    const abs = Math.abs(v).toLocaleString("fr-CA", { maximumFractionDigits: 1 });
    const s = v < -0.04 ? "−" : sign && v > 0.04 ? "+" : "";
    return `${s}${abs} %`;
  };
  const fmtOdds = (o) => o.toLocaleString("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const parseDate = (s) => new Date(`${s}T12:00:00`);
  const fmtDateShort = (s) => parseDate(s).toLocaleDateString("fr-CA", { day: "numeric", month: "short" });

  let TODAY = DB.brief.date; // réévalué après le chargement Supabase

  /* ---------- Calculs ---------- */
  const stockAmount = (p) => (p.pct_bankroll / 100) * state.settings.bankroll_stocks;
  const isShort = (p) => p.direction === "vente";
  /* P&L directionnel : un short gagne quand le cours baisse. */
  const stockPnlPct = (p) => {
    const ref = p.status === "open" ? p.current_price : p.exit_price;
    if (!ref) return 0;
    const move = (ref / p.entry_price - 1) * 100;
    return isShort(p) ? -move : move;
  };
  const stockPnl = (p) => stockAmount(p) * (stockPnlPct(p) / 100);

  /* Mise : ¼ Kelly si l'analyse fournit une probabilité estimée, sinon % fixe.
     Kelly = (p·cote − 1)/(cote − 1); on en prend le quart, plafonné à 3 %. */
  const betStake = (b) => {
    const bk = state.settings.bankroll_bets;
    if (b.prob_est) {
      const kelly = (b.prob_est * b.odds - 1) / (b.odds - 1);
      return Math.max(0, Math.min(kelly * 0.25, 0.03)) * bk;
    }
    return (b.pct_bankroll / 100) * bk;
  };
  const betValue = (b) => (b.prob_est ? b.prob_est * b.odds - 1 : null);
  const betProfit = (b) => {
    if (b.status === "gagnant") return betStake(b) * (b.odds - 1);
    if (b.status === "perdant") return -betStake(b);
    return 0; // nul ou pending
  };

  const rangeStart = () => {
    if (state.range === "all") return null;
    const d = parseDate(TODAY);
    d.setDate(d.getDate() - Number(state.range));
    return d;
  };

  /* Séries cumulées quotidiennes (réalisées) depuis la première reco */
  function buildCumulative() {
    const dateStrs = [...DB.stock_picks.map((p) => p.date), ...DB.bet_picks.map((b) => b.date)];
    const start = dateStrs.length
      ? parseDate(dateStrs.reduce((a, b) => (a < b ? a : b)))
      : parseDate(TODAY);
    const end = parseDate(TODAY);
    const dates = [];
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) dates.push(new Date(d));

    const stocksByDay = new Map();
    DB.stock_picks.forEach((p) => {
      if (p.status === "open" || p.is_backup) return;
      const k = p.settle_date;
      stocksByDay.set(k, (stocksByDay.get(k) || 0) + stockPnl(p));
    });
    const betsByDay = new Map();
    DB.bet_picks.forEach((b) => {
      if (b.status === "pending" || b.is_backup) return;
      betsByDay.set(b.date, (betsByDay.get(b.date) || 0) + betProfit(b));
    });

    let cs = 0, cb = 0;
    const stocks = [], bets = [];
    dates.forEach((d) => {
      const k = d.toISOString().slice(0, 10);
      cs += stocksByDay.get(k) || 0;
      cb += betsByDay.get(k) || 0;
      stocks.push(cs);
      bets.push(cb);
    });
    return { dates, stocks, bets };
  }

  function sliceRange(cum) {
    const start = rangeStart();
    if (!start) return cum;
    const i0 = cum.dates.findIndex((d) => d >= start);
    if (i0 <= 0) return cum;
    // repartir de zéro au début de la fenêtre : gains SUR la période
    const s0 = cum.stocks[i0 - 1], b0 = cum.bets[i0 - 1];
    return {
      dates: cum.dates.slice(i0),
      stocks: cum.stocks.slice(i0).map((v) => v - s0),
      bets: cum.bets.slice(i0).map((v) => v - b0),
    };
  }

  /* ---------- Fragments réutilisables ---------- */
  const icon = (id, size = 14) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#${id}`);
    svg.appendChild(use);
    return svg;
  };

  const div = (cls, text) => {
    const n = document.createElement("div");
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const span = (cls, text) => {
    const n = document.createElement("span");
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function resultChip(status) {
    const chip = span("result-chip");
    if (status === "gagnant") {
      chip.classList.add("win");
      chip.append(icon("i-check", 12), "Gagné");
    } else if (status === "perdant") {
      chip.classList.add("loss");
      chip.append(icon("i-x", 12), "Perdu");
    } else if (status === "nul") {
      chip.classList.add("wait");
      chip.append("Remboursé");
    } else {
      chip.classList.add("wait");
      chip.append(icon("i-clock", 12), "En cours");
    }
    return chip;
  }

  /* ---------- Masthead ---------- */
  function renderMasthead() {
    document.getElementById("edition-no").textContent = DB.meta.edition
      ? `Édition nº ${DB.meta.edition}`
      : "Premier brief à venir";
    const d = parseDate(TODAY).toLocaleDateString("fr-CA", {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
    });
    document.getElementById("edition-date").textContent = d.charAt(0).toUpperCase() + d.slice(1);
  }

  /* ---------- Onglet Aujourd'hui ---------- */
  function renderToday() {
    const waiting = !DB.brief.lead && !DB.brief.bullets.length;
    document.getElementById("brief-lead").textContent = waiting
      ? "Le premier brief n'est pas encore publié. L'agent passe chaque matin vers 7 h — le récap des marchés, les picks du jour et la veille IA apparaîtront ici."
      : DB.brief.lead;
    document.querySelector(".market-col").style.display = DB.brief.market_snapshot.length ? "" : "none";

    const ul = document.getElementById("brief-bullets");
    ul.textContent = "";
    DB.brief.bullets.forEach((b) => {
      const li = document.createElement("li");
      li.append(b.text);
      const a = document.createElement("a");
      a.className = "brief-source";
      a.href = b.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.append(b.source, icon("i-ext", 11));
      li.appendChild(a);
      ul.appendChild(li);
    });

    /* change_pct peut arriver en nombre (1.7) ou en chaîne française (« +1,7 % ») */
    const toPct = (v) => {
      if (typeof v === "number" && Number.isFinite(v)) return v;
      if (typeof v === "string") {
        const n = Number(v.replace(/[%\s −]/g, "").replace(",", ".").replace("−", "-"));
        return Number.isFinite(n) ? (v.includes("−") && n > 0 ? -n : n) : null;
      }
      return null;
    };
    const snap = document.getElementById("market-snapshot");
    snap.textContent = "";
    DB.brief.market_snapshot.forEach((m) => {
      const tile = div("market-tile");
      tile.append(div("label", m.label), div("value", m.value));
      const pct = toPct(m.change_pct);
      if (pct !== null) {
        const delta = span(`delta ${pct >= 0 ? "up" : "down"}`);
        delta.append(icon(pct >= 0 ? "i-up" : "i-down"), `${fmtPct(pct)}`);
        tile.appendChild(delta);
      }
      snap.appendChild(tile);
    });

    /* Bandeau ticker : mêmes données que les tuiles, dupliquées pour une boucle continue */
    const ticker = document.getElementById("ticker");
    const track = document.getElementById("ticker-track");
    track.textContent = "";
    if (DB.brief.market_snapshot.length) {
      const makeSet = () => {
        const set = div("ticker-set");
        DB.brief.market_snapshot.forEach((m) => {
          const it = span("ticker-item");
          it.append(span("t-label", m.label), span("t-val", m.value));
          const pct = toPct(m.change_pct);
          if (pct !== null) {
            const delta = span(`delta ${pct >= 0 ? "up" : "down"}`);
            delta.append(icon(pct >= 0 ? "i-up" : "i-down"), fmtPct(pct));
            it.appendChild(delta);
          }
          set.appendChild(it);
        });
        return set;
      };
      track.append(makeSet(), makeSet());
      track.style.setProperty("--ticker-dur", `${Math.max(30, DB.brief.market_snapshot.length * 7)}s`);
      ticker.hidden = false;
    } else {
      ticker.hidden = true;
    }

    renderTickets();
    renderPositions();
    renderGuardrails();
  }

  function renderTickets() {
    const grid = document.getElementById("tickets-today");
    grid.textContent = "";
    const stocksToday = DB.stock_picks.filter((p) => p.date === TODAY);
    const betsToday = DB.bet_picks.filter((b) => b.date === TODAY);

    const loss = weeklyLossState();
    if (loss.ratio >= 1) {
      const banner = div("warn-banner");
      banner.append(icon("i-info", 16),
        ` Limite de perte hebdo dépassée (${fmtMoney(loss.used, { decimals: 0 })} sur ${fmtMoney(loss.limit, { decimals: 0 })}). Les picks continuent — mais c'est exactement le moment où les mauvaises décisions se prennent. Prudence.`);
      grid.appendChild(banner);
    }

    const byProb = (a, b) => (b.prob_est || 0) - (a.prob_est || 0);
    const mainStocks = stocksToday.filter((p) => !p.is_backup).sort(byProb);
    const mainBets = betsToday.filter((b) => !b.is_backup).sort(byProb);
    const backups = [
      ...stocksToday.filter((p) => p.is_backup).sort(byProb),
      ...betsToday.filter((b) => b.is_backup).sort(byProb),
    ];

    if (!mainStocks.length && !mainBets.length) {
      grid.appendChild(div("empty-note",
        "Aucune occasion assez claire aujourd'hui — on garde les munitions pour un meilleur jour."));
    } else {
      mainStocks.forEach((p) => grid.appendChild(stockTicket(p)));
      mainBets.forEach((b) => grid.appendChild(betTicket(b)));
    }

    if (backups.length) {
      const head = div("backup-head");
      const title = document.createElement("h3");
      title.className = "backup-title";
      title.textContent = "Si tu veux absolument jouer";
      head.appendChild(title);
      head.appendChild(div("section-sub",
        "Ces options ne passent pas la barre de value — mises réduites, exclues du bilan de performance. La meilleure décision reste souvent de passer ton tour."));
      grid.appendChild(head);
      backups.forEach((x) =>
        grid.appendChild(x.ticker ? stockTicket(x) : betTicket(x)));
    }
  }

  function ticketShell(kindText, spineClass, isBackup) {
    const t = document.createElement("article");
    t.className = `ticket ${spineClass}${isBackup ? " is-backup" : ""}`;
    const main = div("ticket-main");
    const head = div("ticket-head");
    head.appendChild(span("ticket-kind", kindText));
    t.appendChild(main);
    return { t, main, head };
  }

  function backupChip() {
    const tag = span("chip risk-élevé");
    tag.append("Pas une reco");
    return tag;
  }

  function stockTicket(p) {
    const { t, main, head } = ticketShell(
      isShort(p) ? "Ordre — Vente à découvert" : "Ordre — Achat",
      "is-stock", p.is_backup);
    const chips = span("chip-group");
    if (p.is_backup) chips.appendChild(backupChip());
    if (p.prob_est) {
      const prob = span("chip risk-faible");
      prob.append(`Prob. cible ${Math.round(p.prob_est * 100)} %`);
      chips.appendChild(prob);
    }
    const risk = span(`chip risk-${p.risk}`);
    risk.append(`Risque ${p.risk}`);
    chips.appendChild(risk);
    head.appendChild(chips);
    main.appendChild(head);

    const title = div("ticket-title");
    title.append(span("ticket-symbol", p.ticker), span("ticket-name", p.name));
    main.appendChild(title);
    main.appendChild(div("ticket-thesis", p.thesis));

    const meta = div("ticket-meta");
    const m1 = span();
    m1.append(span("k", "Entrée "), span("v", fmtMoney(p.entry_price)));
    meta.append(m1);
    if (p.stop_price) {
      const ms = span();
      ms.append(span("k", "Stop "), span("v v-loss", fmtMoney(p.stop_price)));
      const mc = span();
      mc.append(span("k", "Cible "), span("v v-win", fmtMoney(p.target_price)));
      meta.append(ms, mc);
    }
    const m2 = span();
    m2.append(span("k", "Horizon "), span("v", `~${p.horizon_days} jours`));
    meta.append(m2);
    main.appendChild(meta);

    const src = div("ticket-sources");
    p.sources.forEach((s) => src.appendChild(span("source-chip", s)));
    main.appendChild(src);

    const stub = div("ticket-stub");
    const wrap = div();
    wrap.append(
      div("stub-label", "Montant"),
      div("stub-amount", fmtMoney(stockAmount(p), { decimals: 0 })),
      div("stub-note", `${p.pct_bankroll.toLocaleString("fr-CA")} % de la bankroll stocks`),
    );
    stub.appendChild(wrap);
    if (p.stop_price) {
      const maxLoss = stockAmount(p) * Math.abs(p.entry_price - p.stop_price) / p.entry_price;
      const extra = div("stub-extra");
      extra.append("Risque max ≈ ", span("v v-loss", fmtMoney(maxLoss)));
      stub.appendChild(extra);
    }
    t.appendChild(stub);
    return t;
  }

  function betTicket(b) {
    const { t, main, head } = ticketShell(`Pari — ${b.sport}`, "is-bet", b.is_backup);
    const chips = span("chip-group");
    if (b.is_backup) chips.appendChild(backupChip());
    const ev = betValue(b);
    if (ev !== null && ev > 0) {
      const vc = span("chip risk-faible");
      vc.append(`Value +${(ev * 100).toLocaleString("fr-CA", { maximumFractionDigits: 0 })} %`);
      chips.appendChild(vc);
    }
    const odds = span("chip risk-modéré");
    odds.append(`Cote ${fmtOdds(b.odds)}`);
    chips.appendChild(odds);
    head.appendChild(chips);
    main.appendChild(head);

    const title = div("ticket-title");
    title.append(span("ticket-symbol", b.selection), span("ticket-name", b.event));
    main.appendChild(title);
    if (b.rationale) main.appendChild(div("ticket-thesis", b.rationale));

    const meta = div("ticket-meta");
    const m1 = span();
    m1.append(span("k", "Marché "), span("v", b.market));
    meta.append(m1);
    if (b.prob_est) {
      const m2 = span();
      m2.append(span("k", "Prob. estimée "), span("v", `${Math.round(b.prob_est * 100)} %`));
      const m3 = span();
      m3.append(span("k", "Implicite "), span("v", `${Math.round((1 / b.odds) * 100)} %`));
      meta.append(m2, m3);
    }
    main.appendChild(meta);

    const src = div("ticket-sources");
    (b.sources || []).forEach((s) => src.appendChild(span("source-chip", s)));
    main.appendChild(src);

    const stake = betStake(b);
    const stub = div("ticket-stub");
    const wrap = div();
    const pctBk = state.settings.bankroll_bets
      ? (stake / state.settings.bankroll_bets) * 100
      : 0;
    wrap.append(
      div("stub-label", "Mise"),
      div("stub-amount", fmtMoney(stake, { decimals: 0 })),
      div("stub-note", b.prob_est
        ? `${pctBk.toLocaleString("fr-CA", { maximumFractionDigits: 1 })} % de la bankroll · ¼ Kelly`
        : `${b.pct_bankroll.toLocaleString("fr-CA")} % de la bankroll paris`),
    );
    const extra = div("stub-extra");
    extra.append("Retour potentiel ", span("v", fmtMoney(stake * b.odds)));
    stub.append(wrap, extra);
    t.appendChild(stub);
    return t;
  }

  /* ---------- Positions ouvertes : quand vendre ---------- */
  function positionVerdict(p) {
    const cur = p.current_price;
    const short = isShort(p);
    const stopHit = p.stop_price && (short ? cur >= p.stop_price : cur <= p.stop_price);
    const targetHit = p.target_price && (short ? cur <= p.target_price : cur >= p.target_price);
    const deadline = parseDate(p.date);
    deadline.setDate(deadline.getDate() + p.horizon_days);
    const deadlineTxt = deadline.toLocaleDateString("fr-CA", { day: "numeric", month: "long" });
    const daysLeft = Math.round((deadline - parseDate(TODAY)) / 86400000);

    if (stopHit) {
      return {
        chip: "loss", label: "Fermer — stop touché",
        text: `Le stop de ${fmtMoney(p.stop_price)} est touché : on ferme la position aujourd'hui pour protéger le capital. Pas de négociation avec un stop.`,
      };
    }
    if (targetHit) {
      return {
        chip: "win", label: "Fermer — cible atteinte",
        text: `La cible de ${fmtMoney(p.target_price)} est atteinte : on encaisse le gain aujourd'hui.`,
      };
    }
    if (daysLeft <= 3) {
      return {
        chip: "warn", label: `Échéance dans ${Math.max(daysLeft, 0)} j`,
        text: `L'horizon se termine le ${deadlineTxt} : on ferme d'ici là, même sans stop ni cible touchés — une thèse qui n'a pas livré à temps est une thèse finie.`,
      };
    }
    if (p.target_price && (cur - p.entry_price) / (p.target_price - p.entry_price) >= 0.8) {
      return {
        chip: "warn", label: "Surveiller — proche de la cible",
        text: `À ${fmtMoney(cur)}, la cible de ${fmtMoney(p.target_price)} est toute proche : alerte à la vente dès qu'elle est touchée.`,
      };
    }
    return {
      chip: "wait", label: "Garder",
      text: `Entre le stop${p.stop_price ? ` (${fmtMoney(p.stop_price)})` : ""} et la cible${p.target_price ? ` (${fmtMoney(p.target_price)})` : ""} : on laisse la thèse travailler jusqu'au ${deadlineTxt}.`,
    };
  }

  function verdictChip(kind, label) {
    const chip = span("result-chip");
    if (kind === "loss") { chip.classList.add("loss"); chip.append(icon("i-down", 12), label); }
    else if (kind === "win") { chip.classList.add("win"); chip.append(icon("i-up", 12), label); }
    else if (kind === "warn") { chip.classList.add("warn"); chip.append(icon("i-clock", 12), label); }
    else { chip.classList.add("wait"); chip.append(icon("i-check", 12), label); }
    return chip;
  }

  function renderPositions() {
    const grid = document.getElementById("positions");
    grid.textContent = "";
    const open = DB.stock_picks.filter((p) => !p.is_backup && p.status === "open" && p.date !== TODAY);

    if (!open.length) {
      grid.appendChild(div("empty-note", "Aucune position ouverte en ce moment."));
      return;
    }

    open.forEach((p) => {
      const card = document.createElement("article");
      card.className = "card pos-card";

      const v = positionVerdict(p);
      const head = div("pos-head");
      const idBlock = span();
      idBlock.append(span("pos-ticker", p.ticker), span("ticket-name", isShort(p) ? `${p.name} · short` : p.name));
      head.append(idBlock, verdictChip(v.chip, v.label));
      card.appendChild(head);

      const pnl = stockPnl(p);
      const nums = div("pos-nums");
      nums.append(
        span("k", "Investi "), span("v", fmtMoney(stockAmount(p), { decimals: 0 })),
        span("k", " · P&L latent "),
        span(`v ${pnl >= 0 ? "v-win" : "v-loss"}`, `${fmtMoney(pnl, { sign: true })} (${fmtPct(stockPnlPct(p))})`),
      );
      card.appendChild(nums);

      if (p.stop_price && p.target_price) {
        const range = div("pos-range");
        const track = div("pos-track");
        const pct = Math.max(0, Math.min(1, (p.current_price - p.stop_price) / (p.target_price - p.stop_price)));
        const entryPct = Math.max(0, Math.min(1, (p.entry_price - p.stop_price) / (p.target_price - p.stop_price)));
        const tick = span("pos-entry");
        tick.style.left = `${entryPct * 100}%`;
        tick.title = `Entrée ${fmtMoney(p.entry_price)}`;
        const dot = span(`pos-dot ${pnl >= 0 ? "up" : "down"}`);
        dot.style.left = `${pct * 100}%`;
        dot.title = `Cours actuel ${fmtMoney(p.current_price)}`;
        track.append(tick, dot);
        const scale = div("pos-scale");
        scale.append(
          span("v-loss", `Stop ${fmtMoney(p.stop_price)}`),
          span("pos-current", fmtMoney(p.current_price)),
          span("v-win", `Cible ${fmtMoney(p.target_price)}`),
        );
        range.append(track, scale);
        card.appendChild(range);
      }

      card.appendChild(div("pos-verdict", v.text));
      grid.appendChild(card);
    });
  }

  /* ---------- Garde-fous ---------- */
  function weeklyLossState() {
    const today = parseDate(TODAY);
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    const weekBets = DB.bet_picks.filter(
      (b) => !b.is_backup && b.status !== "pending" && parseDate(b.date) >= monday,
    );
    const net = weekBets.reduce((s, b) => s + betProfit(b), 0);
    const used = Math.max(0, -net);
    const limit = state.settings.weekly_loss_limit || 0;
    return { net, used, limit, ratio: limit ? Math.min(1, used / limit) : 0 };
  }

  function renderGuardrails() {
    const card = document.getElementById("guard-week");
    card.textContent = "";

    const { net, used, limit, ratio } = weeklyLossState();

    const h = document.createElement("h3");
    h.className = "card-title";
    h.textContent = "Limite de perte — cette semaine";
    card.appendChild(h);

    const meter = div("meter");
    const fill = span(`meter-fill ${ratio >= 0.85 ? "danger" : ratio >= 0.5 ? "warn" : ""}`);
    fill.style.width = `${Math.max(ratio * 100, used > 0 ? 4 : 0)}%`;
    meter.appendChild(fill);
    card.appendChild(meter);

    const line = div("guard-line");
    line.append(
      span("v", fmtMoney(used, { decimals: 0 })),
      ` de pertes nettes sur une limite de `,
      span("v", fmtMoney(limit, { decimals: 0 })),
    );
    card.appendChild(line);

    card.appendChild(div("card-sub guard-status", used === 0
      ? `Semaine ${net > 0 ? "positive" : "neutre"} jusqu'ici (${fmtMoney(net, { sign: true })}) — limite intacte.`
      : ratio >= 1
        ? "Limite dépassée. Les recos continuent, mais chaque mise de plus cette semaine sort de ton plan — c'est un avertissement, pas une interdiction."
        : `Il reste ${fmtMoney(limit - used, { decimals: 0 })} de marge avant l'avertissement.`));

    const maxStake = state.settings.bankroll_bets * 0.03;
    card.appendChild(div("card-sub", `Mise maximale par pari : ${fmtMoney(maxStake, { decimals: 0 })} (3 % de la bankroll).`));
  }

  /* ---------- Onglet Veille IA ---------- */
  const EFFORT_CHIP = { faible: "risk-faible", moyen: "risk-modéré", élevé: "risk-élevé" };

  function renderAI() {
    const ai = DB.ai_brief;
    document.getElementById("ai-lead").textContent = ai.lead;

    const secs = document.getElementById("ai-sections");
    secs.textContent = "";
    ai.sections.forEach((sec) => {
      const h = document.createElement("h3");
      h.className = "ai-section-title";
      h.textContent = sec.title;
      secs.appendChild(h);
      const ul = document.createElement("ul");
      ul.className = "brief-bullets";
      sec.items.forEach((it) => {
        const li = document.createElement("li");
        li.append(it.text);
        const a = document.createElement("a");
        a.className = "brief-source";
        a.href = it.url;
        a.target = "_blank";
        a.rel = "noopener";
        a.append(it.source, icon("i-ext", 11));
        li.appendChild(a);
        ul.appendChild(li);
      });
      secs.appendChild(ul);
    });

    const srcs = document.getElementById("ai-sources");
    srcs.textContent = "";
    ai.watch_sources.forEach((s) => {
      const a = document.createElement("a");
      a.className = "source-row";
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener";
      const top = div("source-row-head");
      top.append(span("cell-main", s.name), span("kind-chip", s.kind));
      a.append(top, div("cell-sub", s.note));
      srcs.appendChild(a);
    });

    const opps = document.getElementById("ai-opps");
    opps.textContent = "";
    ai.opportunities.forEach((o) => {
      const card = document.createElement("article");
      card.className = "card opp-card";
      const head = div("ticket-head");
      const title = document.createElement("h3");
      title.className = "opp-title";
      title.textContent = o.title;
      const chip = span(`chip ${EFFORT_CHIP[o.effort] || "risk-modéré"}`);
      chip.append(`Effort ${o.effort}`);
      head.append(title, chip);
      card.appendChild(head);
      card.appendChild(div("ticket-thesis", o.idea));
      const app = div("opp-apply");
      app.append(span("k", "Pour DL Optimisation : "), o.application);
      card.appendChild(app);
      opps.appendChild(card);
    });
  }

  /* ---------- Onglet Performance ---------- */
  function renderPerf() {
    const cumFull = buildCumulative();
    const cum = sliceRange(cumFull);
    const start = rangeStart();

    const inRange = (dateStr) => !start || parseDate(dateStr) >= start;

    /* KPI — calculés sur la fenêtre affichée */
    const settledStocks = DB.stock_picks.filter((p) => !p.is_backup && p.status !== "open" && inRange(p.settle_date));
    const openStocks = DB.stock_picks.filter((p) => !p.is_backup && p.status === "open" && p.date !== TODAY);
    const settledBets = DB.bet_picks.filter((b) => !b.is_backup && b.status !== "pending" && inRange(b.date));

    const stocksRealized = settledStocks.reduce((s, p) => s + stockPnl(p), 0);
    const stocksLatent = state.range === "all" ? openStocks.reduce((s, p) => s + stockPnl(p), 0) : 0;
    const betsProfit = settledBets.reduce((s, b) => s + betProfit(b), 0);
    const totalPnl = stocksRealized + stocksLatent + betsProfit;

    const wins = settledBets.filter((b) => b.status === "gagnant").length;
    const losses = settledBets.filter((b) => b.status === "perdant").length;
    const staked = settledBets.reduce((s, b) => s + betStake(b), 0);
    const stockWins = settledStocks.filter((p) => p.status === "gagnant").length;

    const row = document.getElementById("kpi-row");
    row.textContent = "";

    const hero = div("kpi hero");
    hero.appendChild(div("label", "Gain total — recos suivies"));
    const hv = div(`value ${totalPnl >= 0 ? "pos" : "neg"}`, fmtMoney(totalPnl, { sign: true }));
    hero.appendChild(hv);
    const sinceTxt = cumFull.dates[0].toLocaleDateString("fr-CA", { day: "numeric", month: "long" });
    hero.appendChild(div("sub", state.range === "all"
      ? `Depuis le ${sinceTxt}, positions ouvertes incluses`
      : `Sur les ${state.range} derniers jours (réalisé)`));
    const sparkHolder = span("spark");
    hero.appendChild(sparkHolder);
    row.appendChild(hero);

    const combined = cum.stocks.map((v, i) => v + cum.bets[i]);
    const sampled = [];
    for (let k = 0; k < 12; k++) sampled.push(combined[Math.round((k / 11) * (combined.length - 1))]);
    Charts.sparkline(sparkHolder, sampled);

    const k2 = div("kpi");
    k2.appendChild(div("label", "Stocks — rendement"));
    const roiStocks = ((stocksRealized + stocksLatent) / state.settings.bankroll_stocks) * 100;
    k2.appendChild(div(`value ${roiStocks >= 0 ? "pos" : "neg"}`, fmtPct(roiStocks)));
    k2.appendChild(div("sub", `${stockWins} recos gagnantes sur ${settledStocks.length} réglées`));
    row.appendChild(k2);

    const k3 = div("kpi");
    k3.appendChild(div("label", "Paris — fiche"));
    k3.appendChild(div("value", `${wins}–${losses}`));
    const wr = wins + losses ? (wins / (wins + losses)) * 100 : 0;
    const withClose = settledBets.filter((b) => b.closing_odds);
    const avgClv = withClose.length
      ? (withClose.reduce((s, b) => s + (b.odds / b.closing_odds - 1), 0) / withClose.length) * 100
      : null;
    const sub3 = div("sub", `Taux de réussite ${wr.toLocaleString("fr-CA", { maximumFractionDigits: 0 })} %${avgClv !== null ? ` · CLV moyen ${fmtPct(avgClv)}` : ""}`);
    sub3.title = "CLV : écart entre la cote prise et la cote de clôture. Positif = les recos battent le marché avant qu'il s'ajuste — le meilleur indicateur de skill au betting.";
    k3.appendChild(sub3);
    row.appendChild(k3);

    const k4 = div("kpi");
    k4.appendChild(div("label", "Paris — rendement"));
    const roiBets = staked ? (betsProfit / staked) * 100 : 0;
    k4.appendChild(div(`value ${roiBets >= 0 ? "pos" : "neg"}`, fmtPct(roiBets)));
    k4.appendChild(div("sub", `${fmtMoney(betsProfit, { sign: true })} sur ${fmtMoney(staked, { decimals: 0 })} misés`));
    row.appendChild(k4);

    /* Courbe — le dernier point stocks inclut le latent des positions ouvertes
       (segment en tirets + point creux : pas encore encaissé) */
    const stocksVals = [...cum.stocks];
    const hasTail = stocksLatent !== 0 && stocksVals.length >= 2;
    if (hasTail) stocksVals[stocksVals.length - 1] += stocksLatent;
    const holder = document.getElementById("perf-chart");
    Charts.lineChart(holder, {
      dates: cum.dates,
      series: [
        {
          name: "Stocks",
          color: getComputedStyle(document.documentElement).getPropertyValue("--c-stocks").trim(),
          values: stocksVals,
          dashedTail: hasTail,
          tailNote: hasTail ? `dont latent ${fmtMoney(stocksLatent, { sign: true })}` : undefined,
        },
        { name: "Paris", color: getComputedStyle(document.documentElement).getPropertyValue("--c-bets").trim(), values: cum.bets },
      ],
      format: (v, axis) => fmtMoney(v, { sign: !axis, decimals: 0 }),
      ariaLabel: "Gains cumulés des recommandations, stocks et paris, en dollars — le dernier point stocks inclut le latent des positions ouvertes",
    });

    /* Tableau jumeau (hebdomadaire) */
    const table = document.getElementById("perf-table");
    table.textContent = "";
    const thead = document.createElement("thead");
    const trh = document.createElement("tr");
    ["Semaine du", "Stocks", "Paris", "Total"].forEach((h, i) => {
      const th = document.createElement("th");
      if (i) th.className = "num";
      th.textContent = h;
      trh.appendChild(th);
    });
    thead.appendChild(trh);
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    for (let i = 0; i < cum.dates.length; i += 7) {
      const j = Math.min(i + 6, cum.dates.length - 1);
      const tr = document.createElement("tr");
      const td0 = document.createElement("td");
      td0.textContent = cum.dates[i].toLocaleDateString("fr-CA", { day: "numeric", month: "short" });
      tr.appendChild(td0);
      [cum.stocks[j], cum.bets[j], cum.stocks[j] + cum.bets[j]].forEach((v) => {
        const td = document.createElement("td");
        td.className = `num ${v > 0.004 ? "pos" : v < -0.004 ? "neg" : ""}`;
        td.textContent = fmtMoney(v, { sign: true });
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    renderSegments(inRange);
    renderHistories(inRange);
  }

  /* Répartition des gains par segment (sport / niveau de risque) */
  function renderSegments(inRange) {
    const segBets = document.getElementById("seg-bets");
    segBets.textContent = "";
    segBets.appendChild(tableHead(["Sport", "Fiche", { t: "Profit", num: true }]));
    const bySport = new Map();
    DB.bet_picks
      .filter((b) => !b.is_backup && b.status !== "pending" && inRange(b.date))
      .forEach((b) => {
        const s = bySport.get(b.sport) || { w: 0, l: 0, profit: 0 };
        if (b.status === "gagnant") s.w++;
        else if (b.status === "perdant") s.l++;
        s.profit += betProfit(b);
        bySport.set(b.sport, s);
      });
    const tbodyB = document.createElement("tbody");
    [...bySport.entries()]
      .sort((a, b) => b[1].profit - a[1].profit)
      .forEach(([sport, s]) => {
        const tr = document.createElement("tr");
        const td0 = document.createElement("td");
        td0.appendChild(span("cell-main", sport));
        tr.appendChild(td0);
        tr.appendChild(tdText(`${s.w}–${s.l}`));
        tr.appendChild(tdNum(s.profit));
        tbodyB.appendChild(tr);
      });
    segBets.appendChild(tbodyB);

    const segStocks = document.getElementById("seg-stocks");
    segStocks.textContent = "";
    segStocks.appendChild(tableHead(["Risque", "Fiche", { t: "P&L réalisé", num: true }]));
    const byRisk = new Map([["faible", { w: 0, l: 0, pnl: 0 }], ["modéré", { w: 0, l: 0, pnl: 0 }], ["élevé", { w: 0, l: 0, pnl: 0 }]]);
    DB.stock_picks
      .filter((p) => !p.is_backup && p.status !== "open" && inRange(p.settle_date))
      .forEach((p) => {
        const r = byRisk.get(p.risk);
        if (!r) return;
        if (p.status === "gagnant") r.w++;
        else r.l++;
        r.pnl += stockPnl(p);
      });
    const tbodyS = document.createElement("tbody");
    byRisk.forEach((r, risk) => {
      if (!r.w && !r.l) return;
      const tr = document.createElement("tr");
      const td0 = document.createElement("td");
      td0.appendChild(span("cell-main", `Risque ${risk}`));
      tr.appendChild(td0);
      tr.appendChild(tdText(`${r.w}–${r.l}`));
      tr.appendChild(tdNum(r.pnl));
      tbodyS.appendChild(tr);
    });
    segStocks.appendChild(tbodyS);
  }

  function renderHistories(inRange) {
    /* Stocks */
    const ts = document.getElementById("hist-stocks");
    ts.textContent = "";
    ts.appendChild(tableHead(["Date", "Titre", "Entrée → Sortie", "Résultat", { t: "P&L", num: true }]));
    const tbs = document.createElement("tbody");
    DB.stock_picks
      .filter((p) => p.date !== TODAY && (p.status === "open" || inRange(p.settle_date)))
      .forEach((p) => {
        const tr = document.createElement("tr");
        tr.appendChild(tdText(fmtDateShort(p.date)));
        const tdT = document.createElement("td");
        tdT.append(div("cell-main", p.ticker),
          div("cell-sub", `${p.name}${isShort(p) ? " · short" : ""}${p.is_backup ? " · secours" : ""}`));
        tr.appendChild(tdT);
        const exit = p.status === "open" ? p.current_price : p.exit_price;
        const tdRange = tdText(`${fmtMoney(p.entry_price)} → ${exit ? fmtMoney(exit) : "—"}`);
        tdRange.className = "cell-range";
        tr.appendChild(tdRange);
        const tdR = document.createElement("td");
        tdR.appendChild(resultChip(p.status === "open" ? "pending" : p.status));
        tr.appendChild(tdR);
        tr.appendChild(tdNum(stockPnl(p), fmtPct(stockPnlPct(p))));
        tbs.appendChild(tr);
      });
    ts.appendChild(tbs);

    /* Paris */
    const tb = document.getElementById("hist-bets");
    tb.textContent = "";
    tb.appendChild(tableHead(["Date", "Pari", { t: "Cote", num: true }, "Résultat", { t: "Profit", num: true }]));
    const tbb = document.createElement("tbody");
    DB.bet_picks
      .filter((b) => b.date !== TODAY && inRange(b.date))
      .forEach((b) => {
        const tr = document.createElement("tr");
        tr.appendChild(tdText(fmtDateShort(b.date)));
        const tdT = document.createElement("td");
        tdT.append(div("cell-main", b.selection), div("cell-sub", `${b.sport} · ${b.event}${b.is_backup ? " · secours" : ""}`));
        tr.appendChild(tdT);
        const tdO = document.createElement("td");
        tdO.className = "num";
        tdO.textContent = fmtOdds(b.odds);
        tr.appendChild(tdO);
        const tdR = document.createElement("td");
        tdR.appendChild(resultChip(b.status));
        tr.appendChild(tdR);
        /* Mise suggérée nulle (secours à EV négative) : pas de profit à afficher. */
        tr.appendChild(tdNum(b.status === "pending" || betStake(b) <= 0 ? null : betProfit(b)));
        tbb.appendChild(tr);
      });
    tb.appendChild(tbb);
  }

  function tableHead(cols) {
    const thead = document.createElement("thead");
    const tr = document.createElement("tr");
    cols.forEach((c) => {
      const th = document.createElement("th");
      const label = typeof c === "string" ? c : c.t;
      if (typeof c !== "string" && c.num) th.className = "num";
      th.textContent = label;
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    return thead;
  }
  function tdText(t) {
    const td = document.createElement("td");
    td.textContent = t;
    return td;
  }
  function tdNum(v, suffix = "") {
    const td = document.createElement("td");
    if (v === null) {
      td.className = "num";
      td.textContent = "—";
      return td;
    }
    td.className = `num ${v > 0.004 ? "pos" : v < -0.004 ? "neg" : ""}`;
    td.textContent = fmtMoney(v, { sign: true });
    if (suffix) td.appendChild(span("pnl-pct", suffix));
    return td;
  }

  /* ---------- Onglet Mes trades & paris ---------- */
  const tradePnl = (t) => (t.exit_price ? t.amount * (t.exit_price / t.entry_price - 1) : null);
  const myBetProfit = (b) => {
    if (b.status === "gagnant") return b.stake * (b.odds - 1);
    if (b.status === "perdant") return -b.stake;
    if (b.status === "nul") return 0;
    return null;
  };

  function renderMine() {
    const trades = state.remote ? DB.my_trades : [...DB.my_trades, ...state.myTrades];
    const bets = state.remote ? DB.my_bets : [...DB.my_bets, ...state.myBets];

    const closedPnl = trades.reduce((s, t) => s + (tradePnl(t) ?? 0), 0);
    const betsPnl = bets.reduce((s, b) => s + (myBetProfit(b) ?? 0), 0);
    const userNet = closedPnl + betsPnl;

    const planRealized =
      DB.stock_picks.filter((p) => p.status !== "open").reduce((s, p) => s + stockPnl(p), 0) +
      DB.bet_picks.filter((b) => b.status !== "pending").reduce((s, b) => s + betProfit(b), 0);

    const row = document.getElementById("compare-row");
    row.textContent = "";

    const c1 = div("kpi");
    c1.appendChild(div("label", "Toi — résultat net"));
    c1.appendChild(div(`value ${userNet >= 0 ? "pos" : "neg"}`, fmtMoney(userNet, { sign: true })));
    c1.appendChild(div("sub", `${trades.length} trade${trades.length > 1 ? "s" : ""} · ${bets.length} pari${bets.length > 1 ? "s" : ""} saisis`));
    row.appendChild(c1);

    const c2 = div("kpi");
    c2.appendChild(div("label", "Le plan — résultat net réalisé"));
    c2.appendChild(div(`value ${planRealized >= 0 ? "pos" : "neg"}`, fmtMoney(planRealized, { sign: true })));
    c2.appendChild(div("sub", "Toutes les recos réglées, aux montants suggérés"));
    row.appendChild(c2);

    const diff = userNet - planRealized;
    const c3 = div("kpi");
    c3.appendChild(div("label", "Écart"));
    c3.appendChild(div(`value ${diff >= 0 ? "pos" : "neg"}`, fmtMoney(diff, { sign: true })));
    c3.appendChild(div("sub", diff >= 0 ? "Tu fais mieux que le plan" : "Le plan fait mieux que toi — pour l'instant"));
    row.appendChild(c3);

    /* Tableau trades */
    const tt = document.getElementById("my-trades");
    tt.textContent = "";
    tt.appendChild(tableHead(["Date", "Titre", { t: "Montant", num: true }, { t: "P&L", num: true }, ""]));
    const tbt = document.createElement("tbody");
    trades.forEach((t) => {
      const tr = document.createElement("tr");
      tr.appendChild(tdText(fmtDateShort(t.date)));
      const tdT = document.createElement("td");
      tdT.append(div("cell-main", t.ticker));
      if (t.note) tdT.append(div("cell-sub", t.note));
      tr.appendChild(tdT);
      const tdA = document.createElement("td");
      tdA.className = "num";
      tdA.textContent = fmtMoney(t.amount, { decimals: 0 });
      tr.appendChild(tdA);
      const pnl = tradePnl(t);
      tr.appendChild(pnl === null ? tdWait() : tdNum(pnl));
      tr.appendChild(tdDelete(t, "bs_my_trades", state.myTrades));
      tbt.appendChild(tr);
    });
    tt.appendChild(tbt);

    /* Tableau paris */
    const tbEl = document.getElementById("my-bets");
    tbEl.textContent = "";
    tbEl.appendChild(tableHead(["Date", "Pari", { t: "Mise", num: true }, { t: "Profit", num: true }, ""]));
    const tbb = document.createElement("tbody");
    bets.forEach((b) => {
      const tr = document.createElement("tr");
      tr.appendChild(tdText(fmtDateShort(b.date)));
      const tdT = document.createElement("td");
      tdT.append(div("cell-main", `${b.selection} @ ${fmtOdds(b.odds)}`));
      tdT.append(div("cell-sub", b.note ? `${b.event} — ${b.note}` : b.event));
      tr.appendChild(tdT);
      const tdS = document.createElement("td");
      tdS.className = "num";
      tdS.textContent = fmtMoney(b.stake, { decimals: 0 });
      tr.appendChild(tdS);
      const p = myBetProfit(b);
      tr.appendChild(p === null ? tdWait() : tdNum(p));
      tr.appendChild(tdDelete(b, "bs_my_bets", state.myBets));
      tbb.appendChild(tr);
    });
    tbEl.appendChild(tbb);
  }

  function tdWait() {
    const td = document.createElement("td");
    td.className = "num";
    const chip = resultChip("pending");
    td.appendChild(chip);
    return td;
  }

  function tdDelete(item, lsKey, arr) {
    const td = document.createElement("td");
    // En mode connecté, tout se supprime (ce sont TES tables); en mode local,
    // seulement les entrées ajoutées à la main (les exemples restent).
    if (!state.remote && !String(item.id).startsWith("u")) return td;
    const btn = document.createElement("button");
    btn.className = "row-del";
    btn.type = "button";
    btn.setAttribute("aria-label", "Supprimer cette entrée");
    btn.appendChild(icon("i-x", 14));
    btn.addEventListener("click", async () => {
      if (state.remote) {
        const table = lsKey === "bs_my_trades" ? "my_trades" : "my_bets";
        const dbArr = table === "my_trades" ? DB.my_trades : DB.my_bets;
        btn.disabled = true;
        try {
          await Api.remove(table, item.id);
          const i = dbArr.findIndex((x) => x.id === item.id);
          if (i >= 0) dbArr.splice(i, 1);
          renderMine();
        } catch {
          btn.disabled = false;
        }
      } else {
        const i = arr.findIndex((x) => x.id === item.id);
        if (i >= 0) arr.splice(i, 1);
        LS.set(lsKey, arr);
        renderMine();
      }
    });
    td.appendChild(btn);
    return td;
  }

  function bindForms() {
    const feedback = (id, msg, isError) => {
      const el = document.getElementById(id);
      el.textContent = msg;
      el.style.color = isError ? "var(--loss-text)" : "";
      if (msg) setTimeout(() => { el.textContent = ""; }, 4000);
    };

    const ftrade = document.getElementById("form-trade");
    ftrade.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = new FormData(ftrade);
      const row = {
        date: f.get("date"),
        ticker: String(f.get("ticker")).toUpperCase().trim(),
        amount: Number(f.get("amount")),
        entry_price: Number(f.get("entry_price")),
        exit_price: f.get("exit_price") ? Number(f.get("exit_price")) : null,
        note: String(f.get("note") || "").trim(),
      };
      if (state.remote) {
        try {
          const saved = await Api.insert("my_trades", row);
          DB.my_trades.push(Api.coerceTrade(saved));
          feedback("trade-feedback", "Trade enregistré.");
        } catch {
          feedback("trade-feedback", "Échec de l'enregistrement — vérifie ta connexion.", true);
          return;
        }
      } else {
        state.myTrades.push({ id: `u${Date.now()}`, ...row });
        LS.set("bs_my_trades", state.myTrades);
      }
      ftrade.reset();
      setFormDates();
      renderMine();
    });

    const fbet = document.getElementById("form-bet");
    fbet.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = new FormData(fbet);
      const row = {
        date: f.get("date"),
        event: String(f.get("event")).trim(),
        selection: String(f.get("selection")).trim(),
        odds: Number(f.get("odds")),
        stake: Number(f.get("stake")),
        status: f.get("status"),
        note: String(f.get("note") || "").trim(),
      };
      if (state.remote) {
        try {
          const saved = await Api.insert("my_bets", row);
          DB.my_bets.push(Api.coerceMyBet(saved));
          feedback("bet-feedback", "Pari enregistré.");
        } catch {
          feedback("bet-feedback", "Échec de l'enregistrement — vérifie ta connexion.", true);
          return;
        }
      } else {
        state.myBets.push({ id: `u${Date.now()}`, ...row });
        LS.set("bs_my_bets", state.myBets);
      }
      fbet.reset();
      setFormDates();
      renderMine();
    });

    const fset = document.getElementById("form-settings");
    fset.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = new FormData(fset);
      state.settings.bankroll_stocks = Number(f.get("bankroll_stocks"));
      state.settings.bankroll_bets = Number(f.get("bankroll_bets"));
      state.settings.weekly_loss_limit = Number(f.get("weekly_loss_limit"));
      const fb = document.getElementById("settings-saved");
      if (state.remote) {
        try {
          await Api.updateSettings({
            bankroll_stocks: state.settings.bankroll_stocks,
            bankroll_bets: state.settings.bankroll_bets,
            weekly_loss_limit: state.settings.weekly_loss_limit,
          });
        } catch {
          fb.textContent = "Échec de la sauvegarde — vérifie ta connexion.";
          setTimeout(() => { fb.textContent = ""; }, 4000);
          return;
        }
      } else {
        LS.set("bs_settings", state.settings);
      }
      renderToday();
      renderPerf();
      renderMine();
      fb.textContent = "Enregistré — les montants des tickets sont à jour.";
      setTimeout(() => { fb.textContent = ""; }, 3000);
    });
  }

  function setFormDates() {
    document.getElementById("ft-date").value = TODAY;
    document.getElementById("fb-date").value = TODAY;
  }

  /* ---------- Réglages : thème ---------- */
  const THEME_META = {
    auto: { label: "Auto", icon: "i-auto" },
    light: { label: "Clair", icon: "i-sun" },
    dark: { label: "Sombre", icon: "i-moon" },
  };

  function applyTheme(rerender = true) {
    if (state.theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = state.theme;
    const meta = THEME_META[state.theme];
    document.getElementById("theme-label").textContent = meta.label;
    const btn = document.getElementById("theme-btn");
    btn.querySelector("use").setAttribute("href", `#${meta.icon}`);
    btn.setAttribute("aria-label", `Thème : ${meta.label}. Cliquer pour changer.`);
    document.querySelectorAll('input[name="theme"]').forEach((r) => { r.checked = r.value === state.theme; });
    if (rerender) renderPerf(); // recolore le graphique
  }

  function bindTheme() {
    document.getElementById("theme-btn").addEventListener("click", () => {
      const order = ["auto", "light", "dark"];
      state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
      LS.set("bs_theme", state.theme);
      applyTheme();
    });
    document.querySelectorAll('input[name="theme"]').forEach((r) => {
      r.addEventListener("change", () => {
        state.theme = r.value;
        LS.set("bs_theme", state.theme);
        applyTheme();
      });
    });
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (state.theme === "auto") renderPerf();
    });
  }

  /* ---------- Onglets (barre du haut + navigation mobile du bas) ---------- */
  function bindTabs() {
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const bnavBtns = [...document.querySelectorAll(".bnav-btn")];
    const activate = (tab, focusTab = true) => {
      tabs.forEach((t) => {
        const selected = t === tab;
        t.setAttribute("aria-selected", String(selected));
        t.tabIndex = selected ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !selected;
      });
      bnavBtns.forEach((b) => {
        if (b.dataset.tab === tab.id) b.setAttribute("aria-current", "true");
        else b.removeAttribute("aria-current");
      });
      if (focusTab) tab.focus({ preventScroll: true });
      if (tab.id === "tab-perf") renderPerf(); // largeur correcte une fois visible
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => activate(tab));
      tab.addEventListener("keydown", (ev) => {
        let j = null;
        if (ev.key === "ArrowRight") j = (i + 1) % tabs.length;
        if (ev.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
        if (ev.key === "Home") j = 0;
        if (ev.key === "End") j = tabs.length - 1;
        if (j !== null) { ev.preventDefault(); activate(tabs[j]); }
      });
    });
    bnavBtns.forEach((b) => {
      b.addEventListener("click", () => {
        const tab = document.getElementById(b.dataset.tab);
        if (tab) {
          activate(tab, false);
          window.scrollTo({ top: 0, behavior: "instant" });
        }
      });
    });
  }

  /* ---------- Filtres de période ---------- */
  function bindFilters() {
    const btns = [...document.querySelectorAll(".filter-btn")];
    btns.forEach((b) => {
      b.addEventListener("click", () => {
        state.range = b.dataset.range;
        btns.forEach((x) => {
          x.classList.toggle("is-active", x === b);
          x.setAttribute("aria-pressed", String(x === b));
        });
        renderPerf();
      });
    });
  }

  /* ---------- Redimensionnement ---------- */
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!document.getElementById("panel-perf").hidden) renderPerf();
    }, 180);
  });

  /* ---------- Démarrage ---------- */
  function updateSourceBadge() {
    const badge = document.getElementById("data-badge");
    badge.classList.toggle("is-live", state.remote);
    if (state.remote) {
      badge.textContent = "Connecté · Supabase";
      badge.title = "Données en direct de ta base Supabase.";
    } else {
      badge.textContent = "Démo · hors ligne";
      badge.title = "Impossible de joindre Supabase — affichage des données locales d'exemple.";
    }
  }

  async function init() {
    applyTheme(false);

    try {
      const remote = await Api.loadAll();
      if (remote.settings) state.settings = remote.settings;
      Object.assign(DB, remote);
      TODAY = DB.brief.date;
      state.remote = true;
    } catch {
      state.remote = false; // repli : données locales de data.js + localStorage
    }
    updateSourceBadge();

    renderMasthead();
    renderToday();
    renderPerf();
    renderMine();
    renderAI();

    document.getElementById("fs-stocks").value = state.settings.bankroll_stocks;
    document.getElementById("fs-bets").value = state.settings.bankroll_bets;
    document.getElementById("fs-limit").value = state.settings.weekly_loss_limit;
    setFormDates();

    bindTabs();
    bindFilters();
    bindForms();
    bindTheme();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
