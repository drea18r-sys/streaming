import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const DEFAULT_PLATFORMS = [
  { name: "NETFLIX", color: "#E50914", sort_order: 1 },
  { name: "DISNEY+ Estandar", color: "#113CCF", sort_order: 2 },
  { name: "DISNEY+ Premium", color: "#0A1E7A", sort_order: 3 },
  { name: "MAX", color: "#002BE7", sort_order: 4 },
  { name: "PRIME VIDEO", color: "#00A8E1", sort_order: 5 },
  { name: "VIX+", color: "#FF5500", sort_order: 6 },
  { name: "PARAMOUNT+", color: "#0064FF", sort_order: 7 },
  { name: "CRUNCHYROLL", color: "#F47521", sort_order: 8 },
  { name: "SPOTIFY 1 mes", color: "#1DB954", sort_order: 9 },
  { name: "SPOTIFY 3 meses", color: "#15803D", sort_order: 10 },
  { name: "CANVA PRO", color: "#00C4CC", sort_order: 11 },
  { name: "CAPCUT", color: "#111827", sort_order: 12 },
  { name: "FLUJO TV", color: "#7C3AED", sort_order: 13 },
  { name: "CANVA", color: "#06B6D4", sort_order: 14 },
];

const DEFAULT_SETTINGS = {
  currency: "$",
  weekly_goal_accounts: "20",
  weekly_goal_profit: "0",
  monthly_goal_accounts: "80",
  partner_name: "Socio",
  owner_name: "Yo",
};

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function nowTimestamp() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function hashPin(pin) {
  return crypto.createHash("sha256").update(String(pin)).digest("hex");
}

function makeInitialState() {
  const platforms = DEFAULT_PLATFORMS.map((p, idx) => ({
    id: idx + 1,
    name: p.name,
    color: p.color,
    sort_order: p.sort_order,
    active: 1,
  }));

  return {
    version: 1,
    nextIds: {
      platform: platforms.length + 1,
      week: 2,
      sale: 1,
    },
    auth: {
      pinHash: "",
      secret: crypto.randomBytes(24).toString("hex"),
    },
    settings: { ...DEFAULT_SETTINGS },
    platforms,
    weeks: [
      {
        id: 1,
        week_number: 1,
        label: "Semana 1",
        start_date: todayISO(),
        end_date: null,
        status: "open",
        closed_at: null,
        note: "",
      },
    ],
    sales: [],
  };
}

function ensureOpenWeek(db) {
  let open = db.weeks.find((w) => w.status === "open");
  if (!open) {
    const maxNum = db.weeks.reduce((m, w) => Math.max(m, w.week_number || 0), 0);
    const nextNum = maxNum + 1;
    open = {
      id: db.nextIds.week++,
      week_number: nextNum,
      label: `Semana ${nextNum}`,
      start_date: todayISO(),
      end_date: null,
      status: "open",
      closed_at: null,
      note: "",
    };
    db.weeks.push(open);
  }
  return open;
}

async function loadState(store) {
  let data = await store.get("db", { type: "json" });
  if (!data || !Array.isArray(data.platforms) || !Array.isArray(data.weeks)) {
    data = makeInitialState();
    await store.setJSON("db", data);
  }
  if (!data.auth) {
    data.auth = { pinHash: "", secret: crypto.randomBytes(24).toString("hex") };
  }
  if (!data.nextIds) {
    data.nextIds = {
      platform: data.platforms.reduce((m, p) => Math.max(m, p.id), 0) + 1,
      week: data.weeks.reduce((m, w) => Math.max(m, w.id), 0) + 1,
      sale: data.sales.reduce((m, s) => Math.max(m, s.id), 0) + 1,
    };
  }
  ensureOpenWeek(data);
  return data;
}

async function saveState(store, data) {
  await store.setJSON("db", data);
}

function getActivePinHash(db) {
  const envPin = (process.env.ACCESS_PIN || "").trim();
  if (envPin) return hashPin(envPin);
  return db.auth?.pinHash || "";
}

function issueToken(db, pinHash) {
  return crypto
    .createHmac("sha256", db.auth.secret || "streaming-secret")
    .update(pinHash)
    .digest("hex");
}

function isAuthorized(req, url, db) {
  const activeHash = getActivePinHash(db);
  if (!activeHash) return true;
  const expected = issueToken(db, activeHash);
  const headerToken = req.headers.get("x-access-token") || "";
  const queryToken = url.searchParams.get("token") || "";
  return headerToken === expected || queryToken === expected;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function enrichSale(db, s) {
  const p = db.platforms.find((x) => x.id === s.platform_id) || {
    name: "Desconocida",
    color: "#64748B",
    sort_order: 999,
  };
  const w = db.weeks.find((x) => x.id === s.week_id) || {
    week_number: 0,
    label: "Semana",
    status: "open",
    end_date: null,
  };
  return {
    ...s,
    platform_name: p.name,
    platform_color: p.color,
    _sort_order: p.sort_order ?? 999,
    week_number: w.week_number,
    week_label: w.label,
    week_status: w.status,
    week_end_date: w.end_date,
  };
}

function summarizeSales(sales) {
  let totalProfit = 0;
  let newSalesCount = 0;
  let renewalsCount = 0;
  let directClientSales = 0;
  let resellerSales = 0;
  const renewingPeople = new Set();
  const uniqueBuyers = new Set();

  for (const s of sales) {
    totalProfit += Number(s.profit || 0);
    if (s.sale_type === "renovacion") renewalsCount++;
    else newSalesCount++;

    if (s.buyer_type === "revendedor") resellerSales++;
    else directClientSales++;

    const cleanBuyer = (s.buyer_name || "").trim().toLowerCase();
    if (cleanBuyer) {
      uniqueBuyers.add(cleanBuyer);
      if (s.sale_type === "renovacion") renewingPeople.add(cleanBuyer);
    }
  }

  const totalAccounts = sales.length;
  const roundedProfit = round2(totalProfit);
  const half = round2(roundedProfit / 2);

  return {
    total_accounts: totalAccounts,
    total_profit: roundedProfit,
    owner_share: half,
    partner_share: half,
    new_sales_count: newSalesCount,
    renewals_count: renewalsCount,
    renewal_rate: totalAccounts ? Math.round((renewalsCount / totalAccounts) * 1000) / 10 : 0,
    unique_renewing_people: renewingPeople.size,
    direct_client_sales: directClientSales,
    reseller_sales: resellerSales,
    unique_buyers: uniqueBuyers.size,
  };
}

function topBuyers(sales, buyerType = null, limit = 30) {
  const map = new Map();
  for (const s of sales) {
    const clean = (s.buyer_name || "").trim();
    if (!clean) continue;
    if (buyerType && s.buyer_type !== buyerType) continue;
    const key = `${clean.toLowerCase()}__${s.buyer_type}`;
    if (!map.has(key)) {
      map.set(key, {
        buyer_name: clean,
        buyer_type: s.buyer_type,
        accounts_count: 0,
        total_profit: 0,
        renewals_count: 0,
        new_count: 0,
        last_sale_date: s.sale_date,
      });
    }
    const entry = map.get(key);
    entry.accounts_count += 1;
    entry.total_profit = round2(entry.total_profit + Number(s.profit || 0));
    if (s.sale_type === "renovacion") entry.renewals_count += 1;
    else entry.new_count += 1;
    if (s.sale_date > entry.last_sale_date) entry.last_sale_date = s.sale_date;
  }
  return Array.from(map.values())
    .sort((a, b) => b.accounts_count - a.accounts_count || b.total_profit - a.total_profit)
    .slice(0, limit);
}

function buildDashboard(db, monthParam, weekIdParam) {
  const targetMonth = monthParam || todayISO().slice(0, 7);
  const openWeek = ensureOpenWeek(db);
  const activeWeek =
    weekIdParam !== null
      ? db.weeks.find((w) => w.id === weekIdParam) || openWeek
      : openWeek;

  const weekSales = db.sales.filter((s) => s.week_id === activeWeek.id);
  const monthSales = db.sales.filter((s) => (s.sale_date || "").slice(0, 7) === targetMonth);

  const weekSummary = summarizeSales(weekSales);
  const monthSummary = summarizeSales(monthSales);
  const allTimeSummary = summarizeSales(db.sales);

  const activePlatforms = db.platforms
    .filter((p) => p.active === 1)
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);

  const platformsMonth = activePlatforms
    .map((p) => {
      const pSales = monthSales.filter((s) => s.platform_id === p.id);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        accounts_count: pSales.length,
        total_profit: round2(pSales.reduce((acc, s) => acc + Number(s.profit || 0), 0)),
        renewals_count: pSales.filter((s) => s.sale_type === "renovacion").length,
      };
    })
    .sort((a, b) => b.accounts_count - a.accounts_count);

  const platformsWeek = activePlatforms
    .map((p) => {
      const pSales = weekSales.filter((s) => s.platform_id === p.id);
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        accounts_count: pSales.length,
        total_profit: round2(pSales.reduce((acc, s) => acc + Number(s.profit || 0), 0)),
        renewals_count: pSales.filter((s) => s.sale_type === "renovacion").length,
      };
    })
    .sort((a, b) => b.accounts_count - a.accounts_count);

  const monthHistMap = new Map();
  for (const s of db.sales) {
    const m = (s.sale_date || "").slice(0, 7);
    if (!m) continue;
    if (!monthHistMap.has(m)) {
      monthHistMap.set(m, { month: m, accounts_count: 0, total_profit: 0, renewals_count: 0 });
    }
    const item = monthHistMap.get(m);
    item.accounts_count += 1;
    item.total_profit = round2(item.total_profit + Number(s.profit || 0));
    if (s.sale_type === "renovacion") item.renewals_count += 1;
  }
  const monthlyHistory = Array.from(monthHistMap.values())
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 12);

  const knownMap = new Map();
  for (const s of db.sales) {
    const clean = (s.buyer_name || "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!knownMap.has(key)) {
      knownMap.set(key, { name: clean, buyer_type: s.buyer_type, count: 0 });
    }
    const k = knownMap.get(key);
    k.count += 1;
    k.buyer_type = s.buyer_type;
  }
  const knownBuyers = Array.from(knownMap.values()).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  );

  const availableMonths = Array.from(
    new Set(db.sales.map((s) => (s.sale_date || "").slice(0, 7)).filter(Boolean))
  ).sort((a, b) => b.localeCompare(a));
  if (!availableMonths.includes(targetMonth)) availableMonths.unshift(targetMonth);

  const weeklyGoalAccounts = Math.max(1, parseInt(db.settings.weekly_goal_accounts || "20", 10) || 20);
  const weeklyGoalProfit = Number(db.settings.weekly_goal_profit || 0);
  const monthlyGoalAccounts = Math.max(1, parseInt(db.settings.monthly_goal_accounts || "80", 10) || 80);

  return {
    settings: db.settings,
    target_month: targetMonth,
    available_months: availableMonths,
    open_week: openWeek,
    active_week: activeWeek,
    week_summary: {
      ...weekSummary,
      weekly_goal_accounts: weeklyGoalAccounts,
      weekly_goal_profit: weeklyGoalProfit,
      goal_progress_pct: Math.round((weekSummary.total_accounts / weeklyGoalAccounts) * 1000) / 10,
      accounts_remaining: Math.max(0, weeklyGoalAccounts - weekSummary.total_accounts),
    },
    month_summary: {
      ...monthSummary,
      monthly_goal_accounts: monthlyGoalAccounts,
      suggested_weekly_goal: Math.max(1, Math.round(monthlyGoalAccounts / 4)),
    },
    all_time_summary: allTimeSummary,
    platforms_month: platformsMonth,
    platforms_week: platformsWeek,
    monthly_history: monthlyHistory,
    top_clients_month: topBuyers(monthSales, "cliente", 30),
    top_resellers_month: topBuyers(monthSales, "revendedor", 30),
    top_clients_week: topBuyers(weekSales, "cliente", 10),
    top_resellers_week: topBuyers(weekSales, "revendedor", 10),
    top_clients_all: topBuyers(db.sales, "cliente", 30),
    top_resellers_all: topBuyers(db.sales, "revendedor", 30),
    known_buyers: knownBuyers,
  };
}

function csvEscape(val) {
  const str = String(val ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function filterSales(db, url) {
  const weekIdParam = url.searchParams.get("week_id");
  const monthParam = url.searchParams.get("month");
  const platformIdParam = url.searchParams.get("platform_id");
  const buyerNameParam = url.searchParams.get("buyer_name");
  const searchParam = url.searchParams.get("search");

  const weekId = weekIdParam ? Number(weekIdParam) : null;
  const platformId = platformIdParam ? Number(platformIdParam) : null;
  const cleanBuyer = buyerNameParam ? buyerNameParam.trim().toLowerCase() : null;
  const q = searchParam ? searchParam.trim().toLowerCase() : null;

  return db.sales
    .map((s) => enrichSale(db, s))
    .filter((s) => {
      if (weekId !== null && s.week_id !== weekId) return false;
      if (monthParam && (s.sale_date || "").slice(0, 7) !== monthParam) return false;
      if (platformId !== null && s.platform_id !== platformId) return false;
      if (cleanBuyer && (s.buyer_name || "").trim().toLowerCase() !== cleanBuyer) return false;
      if (q) {
        const hay = `${s.email} ${s.buyer_name} ${s.notes} ${s.platform_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        b.week_number - a.week_number ||
        a._sort_order - b._sort_order ||
        a.id - b.id
    );
}

export default async (req, context) => {
  const url = new URL(req.url);
  const path = url.pathname;

  try {
    const store = getStore("streaming-ventas");
    const db = await loadState(store);

    if (path === "/api/health" && req.method === "GET") {
      return jsonResponse({ ok: true, mode: "netlify-blobs" });
    }

    if (path === "/api/auth/status" && req.method === "GET") {
      const activeHash = getActivePinHash(db);
      return jsonResponse({
        protected: Boolean(activeHash),
        authorized: isAuthorized(req, url, db),
        canSetPin: !process.env.ACCESS_PIN,
        envPinManaged: Boolean(process.env.ACCESS_PIN),
      });
    }

    if (path === "/api/auth/login" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const activeHash = getActivePinHash(db);
      if (!activeHash) {
        return jsonResponse({ ok: true, token: "" });
      }
      const attemptHash = hashPin((body.pin || "").trim());
      if (attemptHash !== activeHash) {
        return jsonResponse({ error: "PIN incorrecto." }, 401);
      }
      return jsonResponse({ ok: true, token: issueToken(db, activeHash) });
    }

    // All remaining endpoints require authorization if PIN is active
    if (!isAuthorized(req, url, db)) {
      return jsonResponse({ error: "Acceso protegido. Ingresa tu PIN." }, 401);
    }

    if (path === "/api/auth/pin" && req.method === "PUT") {
      if (process.env.ACCESS_PIN) {
        return jsonResponse(
          { error: "El PIN está controlado por la variable ACCESS_PIN en Netlify." },
          400
        );
      }
      const body = await req.json().catch(() => ({}));
      const newPin = String(body.pin || "").trim();
      db.auth.pinHash = newPin ? hashPin(newPin) : "";
      await saveState(store, db);
      const token = db.auth.pinHash ? issueToken(db, db.auth.pinHash) : "";
      return jsonResponse({
        ok: true,
        protected: Boolean(db.auth.pinHash),
        token,
      });
    }

    if (path === "/api/dashboard" && req.method === "GET") {
      const month = url.searchParams.get("month") || null;
      const weekParam = url.searchParams.get("week_id");
      const weekId = weekParam ? Number(weekParam) : null;
      return jsonResponse(buildDashboard(db, month, weekId));
    }

    if (path === "/api/platforms" && req.method === "GET") {
      const includeAll = url.searchParams.get("all") === "1";
      const platforms = db.platforms
        .filter((p) => includeAll || p.active === 1)
        .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
      return jsonResponse({ platforms });
    }

    if (path === "/api/platforms" && req.method === "POST") {
      const body = await req.json();
      const name = String(body.name || "").trim();
      const color = body.color || "#2563EB";
      if (!name) return jsonResponse({ error: "El nombre es obligatorio." }, 400);

      const existing = db.platforms.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        if (existing.active === 0) {
          existing.active = 1;
          existing.name = name;
          existing.color = color;
          await saveState(store, db);
          return jsonResponse({ platform: existing }, 201);
        }
        return jsonResponse({ error: `La plataforma '${name}' ya existe.` }, 400);
      }

      const maxOrder = db.platforms.reduce((m, p) => Math.max(m, p.sort_order || 0), 0);
      const created = {
        id: db.nextIds.platform++,
        name,
        color,
        sort_order: maxOrder + 1,
        active: 1,
      };
      db.platforms.push(created);
      await saveState(store, db);
      return jsonResponse({ platform: created }, 201);
    }

    if (path.startsWith("/api/platforms/") && req.method === "PUT") {
      const id = Number(path.split("/").pop());
      const body = await req.json();
      const target = db.platforms.find((p) => p.id === id);
      if (!target) return jsonResponse({ error: "Plataforma no encontrada." }, 404);
      if (body.name !== undefined) {
        const clean = String(body.name).trim();
        if (!clean) return jsonResponse({ error: "El nombre no puede estar vacío." }, 400);
        target.name = clean;
      }
      if (body.color !== undefined) target.color = body.color;
      if (body.active !== undefined) target.active = Number(body.active) ? 1 : 0;
      await saveState(store, db);
      return jsonResponse({ platform: target });
    }

    if (path === "/api/weeks" && req.method === "GET") {
      const weeks = db.weeks
        .map((w) => {
          const wSales = db.sales.filter((s) => s.week_id === w.id);
          const totalProfit = round2(wSales.reduce((a, s) => a + Number(s.profit || 0), 0));
          const half = round2(totalProfit / 2);
          return {
            ...w,
            total_accounts: wSales.length,
            total_profit: totalProfit,
            renewals_count: wSales.filter((s) => s.sale_type === "renovacion").length,
            reseller_sales_count: wSales.filter((s) => s.buyer_type === "revendedor").length,
            owner_share: half,
            partner_share: half,
          };
        })
        .sort((a, b) => b.week_number - a.week_number || b.id - a.id);
      return jsonResponse({ weeks });
    }

    if (path === "/api/weeks/close" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const openWeek = ensureOpenWeek(db);
      openWeek.status = "closed";
      openWeek.end_date = body.end_date || todayISO();
      openWeek.closed_at = nowTimestamp();
      openWeek.note = String(body.note || "").trim();

      const nextNum = openWeek.week_number + 1;
      const newWeek = {
        id: db.nextIds.week++,
        week_number: nextNum,
        label: `Semana ${nextNum}`,
        start_date: todayISO(),
        end_date: null,
        status: "open",
        closed_at: null,
        note: "",
      };
      db.weeks.push(newWeek);
      await saveState(store, db);

      const closedSales = db.sales.filter((s) => s.week_id === openWeek.id);
      return jsonResponse({
        closed_week: {
          ...openWeek,
          total_accounts: closedSales.length,
          total_profit: round2(closedSales.reduce((a, s) => a + Number(s.profit || 0), 0)),
        },
        new_week: newWeek,
      });
    }

    if (path.startsWith("/api/weeks/") && req.method === "PUT") {
      const id = Number(path.split("/").pop());
      const body = await req.json();
      const week = db.weeks.find((w) => w.id === id);
      if (!week) return jsonResponse({ error: "Semana no encontrada." }, 404);
      if (body.label !== undefined && String(body.label).trim()) {
        week.label = String(body.label).trim();
      }
      if (body.note !== undefined) week.note = String(body.note).trim();
      await saveState(store, db);
      return jsonResponse({ week });
    }

    if (path === "/api/sales" && req.method === "GET") {
      return jsonResponse({ sales: filterSales(db, url) });
    }

    if (path === "/api/sales" && req.method === "POST") {
      const body = await req.json();
      const openWeek = ensureOpenWeek(db);
      const sale = {
        id: db.nextIds.sale++,
        week_id: body.week_id ? Number(body.week_id) : openWeek.id,
        platform_id: Number(body.platform_id),
        sale_date: String(body.sale_date || todayISO()).trim(),
        email: String(body.email || "").trim(),
        buyer_name: String(body.buyer_name || "").trim(),
        buyer_type: body.buyer_type === "revendedor" ? "revendedor" : "cliente",
        sale_type: body.sale_type === "renovacion" ? "renovacion" : "nueva",
        profit: Number(body.profit || 0) || 0,
        notes: String(body.notes || "").trim(),
        created_at: nowTimestamp(),
      };
      db.sales.push(sale);
      await saveState(store, db);
      return jsonResponse({ sale: enrichSale(db, sale) }, 201);
    }

    if (path.startsWith("/api/sales/") && req.method === "PUT") {
      const id = Number(path.split("/").pop());
      const body = await req.json();
      const sale = db.sales.find((s) => s.id === id);
      if (!sale) return jsonResponse({ error: "Registro no encontrado." }, 404);

      if (body.platform_id !== undefined) sale.platform_id = Number(body.platform_id);
      if (body.sale_date !== undefined) sale.sale_date = String(body.sale_date).trim();
      if (body.email !== undefined) sale.email = String(body.email).trim();
      if (body.buyer_name !== undefined) sale.buyer_name = String(body.buyer_name).trim();
      if (body.buyer_type === "cliente" || body.buyer_type === "revendedor") {
        sale.buyer_type = body.buyer_type;
      }
      if (body.sale_type === "nueva" || body.sale_type === "renovacion") {
        sale.sale_type = body.sale_type;
      }
      if (body.profit !== undefined) {
        const parsed = Number(body.profit);
        if (!Number.isNaN(parsed)) sale.profit = parsed;
      }
      if (body.notes !== undefined) sale.notes = String(body.notes).trim();

      await saveState(store, db);
      return jsonResponse({ sale: enrichSale(db, sale) });
    }

    if (path.startsWith("/api/sales/") && req.method === "DELETE") {
      const id = Number(path.split("/").pop());
      db.sales = db.sales.filter((s) => s.id !== id);
      await saveState(store, db);
      return jsonResponse({ ok: true });
    }

    if (path === "/api/settings" && req.method === "GET") {
      return jsonResponse({ settings: db.settings });
    }

    if (path === "/api/settings" && req.method === "PUT") {
      const body = await req.json();
      for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (body[k] !== undefined) db.settings[k] = String(body[k]);
      }
      await saveState(store, db);
      return jsonResponse({ settings: db.settings });
    }

    if (path === "/api/demo/load" && req.method === "POST") {
      if (db.sales.length > 0) {
        return jsonResponse(
          { error: "Ya existen ventas registradas. Usa 'Borrar todas las ventas' primero si deseas cargar ejemplos." },
          400
        );
      }
      const activePlats = db.platforms.filter((p) => p.active === 1);
      if (activePlats.length === 0) {
        return jsonResponse({ error: "No hay plataformas activas." }, 400);
      }
      const pMap = new Map(activePlats.map((p) => [p.name.toUpperCase(), p.id]));
      const fallback = activePlats[0].id;
      const pid = (name) => pMap.get(name.toUpperCase()) || fallback;

      const now = new Date();
      const isoOffset = (days) => {
        const d = new Date(now);
        d.setDate(d.getDate() + days);
        return d.toISOString().slice(0, 10);
      };
      const w1Start = isoOffset(-10);
      const w1End = isoOffset(-4);
      const w2Start = isoOffset(-3);
      const today = isoOffset(0);

      db.weeks = [
        {
          id: 1,
          week_number: 1,
          label: "Semana 1 (Ejemplo)",
          start_date: w1Start,
          end_date: w1End,
          status: "closed",
          closed_at: `${w1End} 20:00:00`,
          note: "Cierre de ejemplo",
        },
        {
          id: 2,
          week_number: 2,
          label: "Semana 2 (Actual)",
          start_date: w2Start,
          end_date: null,
          status: "open",
          closed_at: null,
          note: "",
        },
      ];
      db.nextIds.week = 3;

      const demo = [
        [1, pid("NETFLIX"), w1Start, "ana.stream1@gmail.com", "María González", "cliente", "nueva", 3.5, "Perfil 1"],
        [1, pid("NETFLIX"), w1Start, "ana.stream2@gmail.com", "María González", "cliente", "renovacion", 3.5, "Cuenta para su mamá"],
        [1, pid("DISNEY+ Estandar"), w1Start, "dis.01@hotmail.com", "Carlos Revendedor", "revendedor", "nueva", 2.0, "Pack x2"],
        [1, pid("DISNEY+ Premium"), w1Start, "dis.02@hotmail.com", "Carlos Revendedor", "revendedor", "nueva", 2.5, ""],
        [1, pid("MAX"), w1End, "max.10@gmail.com", "Sofía Méndez", "cliente", "renovacion", 2.5, ""],
        [1, pid("SPOTIFY 1 mes"), w1End, "spot.22@gmail.com", "Luis Torres", "cliente", "renovacion", 2.0, "Renovó 1 mes"],
        [1, pid("NETFLIX"), w1End, "nfx.88@gmail.com", "Valeria Revendedora", "revendedor", "renovacion", 3.0, ""],
        [1, pid("PRIME VIDEO"), w1End, "prime.04@gmail.com", "María González", "cliente", "nueva", 2.0, "3ra cuenta del mes"],
        [2, pid("NETFLIX"), w2Start, "nfx.99@gmail.com", "María González", "cliente", "renovacion", 3.5, "4ta cuenta del mes"],
        [2, pid("NETFLIX"), today, "nfx.105@gmail.com", "Carlos Revendedor", "revendedor", "nueva", 3.0, ""],
        [2, pid("NETFLIX"), today, "nfx.106@gmail.com", "Carlos Revendedor", "revendedor", "renovacion", 3.0, ""],
        [2, pid("DISNEY+ Premium"), today, "dis.15@gmail.com", "Sofía Méndez", "cliente", "renovacion", 2.5, ""],
        [2, pid("CANVA PRO"), today, "canva.31@gmail.com", "Valeria Revendedora", "revendedor", "nueva", 2.2, ""],
        [2, pid("SPOTIFY 3 meses"), today, "spot.40@gmail.com", "Pedro Ruiz", "cliente", "nueva", 3.0, ""],
        [2, pid("FLUJO TV"), today, "flujo.07@gmail.com", "Elena Castro", "cliente", "renovacion", 2.5, ""],
      ];

      db.sales = demo.map((row, idx) => ({
        id: idx + 1,
        week_id: row[0],
        platform_id: row[1],
        sale_date: row[2],
        email: row[3],
        buyer_name: row[4],
        buyer_type: row[5],
        sale_type: row[6],
        profit: row[7],
        notes: row[8],
        created_at: nowTimestamp(),
      }));
      db.nextIds.sale = db.sales.length + 1;

      await saveState(store, db);
      return jsonResponse({ ok: true, inserted: db.sales.length });
    }

    if (path === "/api/demo/reset" && req.method === "POST") {
      db.sales = [];
      db.weeks = [
        {
          id: 1,
          week_number: 1,
          label: "Semana 1",
          start_date: todayISO(),
          end_date: null,
          status: "open",
          closed_at: null,
          note: "",
        },
      ];
      db.nextIds.week = 2;
      db.nextIds.sale = 1;
      await saveState(store, db);
      return jsonResponse({ ok: true });
    }

    if (path === "/api/export.csv" && req.method === "GET") {
      const sales = filterSales(db, url);
      const partnerName = db.settings.partner_name || "Socio";
      const lines = [
        [
          "Semana",
          "Estado Semana",
          "Plataforma",
          "Fecha",
          "Correo / Cuenta",
          "Cliente / Persona",
          "Tipo de Cliente",
          "Tipo de Venta",
          "Ganancia Total",
          "Tu Parte (50%)",
          `Parte ${partnerName} (50%)`,
          "Notas",
        ].map(csvEscape).join(","),
      ];
      for (const r of sales) {
        const profit = Number(r.profit || 0);
        const half = round2(profit / 2);
        lines.push(
          [
            r.week_label,
            r.week_status === "closed" ? "Cerrada" : "Abierta",
            r.platform_name,
            r.sale_date,
            r.email,
            r.buyer_name,
            r.buyer_type === "revendedor" ? "Revendedor" : "Cliente Final",
            r.sale_type === "renovacion" ? "Renovación" : "Nueva",
            profit.toFixed(2),
            half.toFixed(2),
            half.toFixed(2),
            r.notes,
          ]
            .map(csvEscape)
            .join(",")
        );
      }
      const csvBody = "\ufeff" + lines.join("\r\n");
      return new Response(csvBody, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="ventas_streaming.csv"',
        },
      });
    }

    if (path === "/api/backup.json" && req.method === "GET") {
      const backupPayload = {
        exported_at: nowTimestamp(),
        settings: db.settings,
        platforms: db.platforms,
        weeks: db.weeks,
        sales: db.sales,
      };
      return new Response(JSON.stringify(backupPayload, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="respaldo_streaming.json"',
        },
      });
    }

    if (path === "/api/backup.json" && req.method === "POST") {
      const payload = await req.json();
      if (!Array.isArray(payload.platforms) || !Array.isArray(payload.weeks) || !Array.isArray(payload.sales)) {
        return jsonResponse({ error: "Archivo de respaldo inválido." }, 400);
      }
      db.settings = { ...DEFAULT_SETTINGS, ...(payload.settings || {}) };
      db.platforms = payload.platforms;
      db.weeks = payload.weeks;
      db.sales = payload.sales;
      db.nextIds = {
        platform: db.platforms.reduce((m, p) => Math.max(m, Number(p.id || 0)), 0) + 1,
        week: db.weeks.reduce((m, w) => Math.max(m, Number(w.id || 0)), 0) + 1,
        sale: db.sales.reduce((m, s) => Math.max(m, Number(s.id || 0)), 0) + 1,
      };
      ensureOpenWeek(db);
      await saveState(store, db);
      return jsonResponse({ ok: true, sales: db.sales.length });
    }

    return jsonResponse({ error: "Ruta no encontrada." }, 404);
  } catch (err) {
    return jsonResponse({ error: err?.message || "Error interno" }, 500);
  }
};

export const config = {
  path: "/api/*",
};
