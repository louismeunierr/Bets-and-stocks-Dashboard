/* =========================================================
   Accès Supabase (API REST) — Bet & Stock
   Lecture des tables de contenu + écriture des saisies
   personnelles. La clé « publishable » est publique par
   conception : la sécurité vient des politiques RLS.
   ========================================================= */

const Api = (() => {
  "use strict";

  const BASE = "https://isenovrhdaqbogtnulfz.supabase.co/rest/v1";
  const KEY = "sb_publishable_xtkZu0CKa_WFQuZlU5UI0A_v65KFkCh";
  const HEADERS = {
    apikey: KEY,
    Authorization: `Bearer ${KEY}`,
    "Content-Type": "application/json",
  };

  async function get(path) {
    const res = await fetch(`${BASE}/${path}`, { headers: HEADERS });
    if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
    return res.json();
  }

  async function insert(table, row) {
    const res = await fetch(`${BASE}/${table}`, {
      method: "POST",
      headers: { ...HEADERS, Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
    if (!res.ok) throw new Error(`POST ${table} → ${res.status}`);
    return (await res.json())[0];
  }

  async function remove(table, id) {
    const res = await fetch(`${BASE}/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: HEADERS,
    });
    if (!res.ok) throw new Error(`DELETE ${table} → ${res.status}`);
  }

  async function updateSettings(patch) {
    const res = await fetch(`${BASE}/settings?id=eq.1`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
    });
    if (!res.ok) throw new Error(`PATCH settings → ${res.status}`);
  }

  /* Coercition défensive : PostgREST renvoie normalement des nombres,
     mais on ne parie pas là-dessus. */
  const num = (v) => (v === null || v === undefined ? null : Number(v));

  const coerceStock = (r) => ({
    ...r,
    prob_est: num(r.prob_est),
    entry_price: num(r.entry_price),
    stop_price: num(r.stop_price),
    target_price: num(r.target_price),
    current_price: num(r.current_price),
    exit_price: num(r.exit_price),
    horizon_days: num(r.horizon_days),
    pct_bankroll: num(r.pct_bankroll),
    sources: r.sources || [],
  });

  const coerceBet = (r) => ({
    ...r,
    odds: num(r.odds),
    closing_odds: num(r.closing_odds),
    prob_est: num(r.prob_est),
    pct_bankroll: num(r.pct_bankroll),
    sources: r.sources || [],
  });

  const coerceTrade = (r) => ({
    ...r,
    amount: num(r.amount),
    entry_price: num(r.entry_price),
    exit_price: num(r.exit_price),
  });

  const coerceMyBet = (r) => ({
    ...r,
    odds: num(r.odds),
    stake: num(r.stake),
  });

  async function loadAll() {
    const [briefs, aiBriefs, stocks, bets, myTrades, myBets, settingsRows] = await Promise.all([
      get("daily_briefs?select=*&order=date.desc&limit=1"),
      get("ai_briefs?select=*&order=date.desc&limit=1"),
      get("stock_picks?select=*&order=date.desc,id.desc"),
      get("bet_picks?select=*&order=date.desc,id.desc"),
      get("my_trades?select=*&order=date.asc,id.asc"),
      get("my_bets?select=*&order=date.asc,id.asc"),
      get("settings?select=*&id=eq.1"),
    ]);

    // Base encore vide (avant le premier passage de l'agent) : état d'attente propre.
    const localToday = () =>
      new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
    const b = briefs[0] || null;
    const s = settingsRows[0];

    return {
      meta: { generated_at: b ? b.created_at : null, edition: b ? b.edition : 0, demo: false },
      brief: b
        ? {
            date: b.date,
            lead: b.lead,
            bullets: b.bullets || [],
            market_snapshot: b.market_snapshot || [],
          }
        : { date: localToday(), lead: "", bullets: [], market_snapshot: [] },
      ai_brief: aiBriefs[0]
        ? {
            date: aiBriefs[0].date,
            lead: aiBriefs[0].lead,
            sections: aiBriefs[0].sections || [],
            opportunities: aiBriefs[0].opportunities || [],
            watch_sources: aiBriefs[0].watch_sources || [],
          }
        : { date: localToday(), lead: "", sections: [], opportunities: [], watch_sources: [] },
      stock_picks: stocks.map(coerceStock),
      bet_picks: bets.map(coerceBet),
      my_trades: myTrades.map(coerceTrade),
      my_bets: myBets.map(coerceMyBet),
      settings: s
        ? {
            bankroll_stocks: num(s.bankroll_stocks),
            bankroll_bets: num(s.bankroll_bets),
            weekly_loss_limit: num(s.weekly_loss_limit),
          }
        : null,
    };
  }

  return { loadAll, insert, remove, updateSettings, coerceTrade, coerceMyBet };
})();
