const state = {
  view: "sheet",
  platforms: [],
  weeks: [],
  sales: [],
  dashboard: null,
  selectedPlatformTab: "all",
  sheetPeriod: "open",
  selectedMonth: new Date().toISOString().slice(0, 7),
  searchQuery: "",
  showEmptyPlatforms: false,
  peopleScope: "month",
  auth: {
    protected: false,
    authorized: true,
    canSetPin: false,
    token: localStorage.getItem("streaming_access_token") || "",
  },
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function currencySymbol() {
  return state.dashboard?.settings?.currency || "$";
}

function fmtMoney(val) {
  const num = Number(val || 0);
  return `${currencySymbol()}${num.toFixed(2)}`;
}

function fmtMonthLabel(ym) {
  if (!ym || !ym.includes("-")) return ym || "";
  const [y, m] = ym.split("-");
  const names = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ];
  const idx = parseInt(m, 10) - 1;
  return `${names[idx] || m} ${y}`;
}

function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function showToast(message, type = "info") {
  const box = $("#toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function api(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (state.auth.token) {
    headers["X-Access-Token"] = state.auth.token;
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== "/api/auth/login") {
    state.auth.authorized = false;
    $("#authGate").style.display = "flex";
  }
  if (!res.ok) {
    throw new Error(data.error || `Error HTTP ${res.status}`);
  }
  return data;
}

async function loadAll(focusTarget = null) {
  const [platformsRes, weeksRes, dashRes] = await Promise.all([
    api("/api/platforms"),
    api("/api/weeks"),
    api(`/api/dashboard?month=${encodeURIComponent(state.selectedMonth)}`),
  ]);

  state.platforms = platformsRes.platforms;
  state.weeks = weeksRes.weeks;
  state.dashboard = dashRes;

  const salesParams = new URLSearchParams();
  if (state.sheetPeriod === "open" && dashRes.open_week) {
    salesParams.set("week_id", String(dashRes.open_week.id));
  } else if (state.sheetPeriod.startsWith("week:")) {
    salesParams.set("week_id", state.sheetPeriod.split(":")[1]);
  } else if (state.sheetPeriod === "month") {
    salesParams.set("month", state.selectedMonth);
  }
  if (state.searchQuery.trim()) {
    salesParams.set("search", state.searchQuery.trim());
  }

  const salesRes = await api(`/api/sales?${salesParams.toString()}`);
  state.sales = salesRes.sales;

  renderAll();

  if (focusTarget) {
    const el = document.querySelector(focusTarget);
    if (el) el.focus();
  }
}

function renderAll() {
  renderTopAndStrip();
  renderBuyerAutocomplete();
  renderSheetControls();
  renderQuickBar();
  renderPlatformTabs();
  renderSheetSections();
  renderDashboard();
  renderPeopleView();
  renderWeeksView();
}

function renderTopAndStrip() {
  const d = state.dashboard;
  if (!d) return;
  const s = d.settings;
  const ws = d.week_summary;
  const ms = d.month_summary;

  $("#headerSubtitle").textContent = `${d.open_week.label} · Reparto 50% ${s.owner_name} / 50% ${s.partner_name}`;

  $("#stripWeekLabel").textContent = `${d.open_week.label} · Meta semanal`;
  $("#stripGoalBadge").textContent = `${ws.total_accounts} / ${ws.weekly_goal_accounts} (${ws.goal_progress_pct}%)`;
  $("#stripGoalBar").style.width = `${Math.min(100, ws.goal_progress_pct)}%`;
  $("#stripGoalSub").textContent =
    ws.accounts_remaining > 0
      ? `Faltan ${ws.accounts_remaining} cuentas para la meta`
      : `Meta cumplida (+${ws.total_accounts - ws.weekly_goal_accounts} extra)`;

  $("#stripWeekProfit").textContent = fmtMoney(ws.total_profit);
  $("#stripSplitSub").textContent = `${s.owner_name}: ${fmtMoney(ws.owner_share)} · ${s.partner_name}: ${fmtMoney(ws.partner_share)}`;

  $("#stripRenewals").textContent = `${ws.renewals_count} (${ws.unique_renewing_people} pers.)`;
  $("#stripRenewalsSub").textContent = `${ws.renewal_rate}% de las ventas`;

  $("#stripMonthLabel").textContent = fmtMonthLabel(d.target_month);
  $("#stripMonthAccounts").textContent = `${ms.total_accounts} cuentas`;
  $("#stripMonthProfit").textContent = `${fmtMoney(ms.total_profit)} (${fmtMoney(ms.owner_share)} c/u)`;
}

function renderBuyerAutocomplete() {
  const list = $("#buyerSuggestions");
  const known = state.dashboard?.known_buyers || [];
  list.innerHTML = known
    .map((b) => `<option value="${esc(b.name)}">${b.buyer_type === "revendedor" ? "Revendedor" : "Cliente"} (${b.count})</option>`)
    .join("");
}

function renderSheetControls() {
  const periodSel = $("#sheetPeriodSelect");
  const openWeek = state.dashboard?.open_week;
  const closedWeeks = state.weeks.filter((w) => w.status === "closed");

  const options = [
    `<option value="open">Semana Actual · ${esc(openWeek?.label || "Abierta")}</option>`,
    `<option value="all">Histórico completo (con cierres)</option>`,
    `<option value="month">Mes · ${esc(fmtMonthLabel(state.selectedMonth))}</option>`,
    ...closedWeeks.map(
      (w) =>
        `<option value="week:${w.id}">Cerrada · ${esc(w.label)} (${w.total_accounts} · ${fmtMoney(w.total_profit)})</option>`
    ),
  ];
  periodSel.innerHTML = options.join("");
  periodSel.value = state.sheetPeriod;

  const monthOptions = (state.dashboard?.available_months || [state.selectedMonth])
    .map((m) => `<option value="${m}">${esc(fmtMonthLabel(m))}</option>`)
    .join("");

  $("#sheetMonthSelect").innerHTML = monthOptions;
  $("#sheetMonthSelect").value = state.selectedMonth;
  $("#sheetMonthFilterWrap").style.display = state.sheetPeriod === "month" ? "inline-flex" : "none";

  $("#dashMonthSelect").innerHTML = monthOptions;
  $("#dashMonthSelect").value = state.selectedMonth;

  const totalEver = state.dashboard?.all_time_summary?.total_accounts || 0;
  $("#emptyStateBanner").style.display = totalEver === 0 ? "flex" : "none";
}

function renderQuickBar() {
  const form = $("#globalQuickAddForm");
  const canAdd = state.sheetPeriod === "open" || state.sheetPeriod.startsWith("week:");
  form.style.display = canAdd ? "block" : "none";

  const platSel = $("#qbPlatform");
  const currentVal = platSel.value;
  platSel.innerHTML = state.platforms
    .map((p) => `<option value="${p.id}">${esc(p.name)}</option>`)
    .join("");

  if (state.selectedPlatformTab !== "all") {
    platSel.value = String(state.selectedPlatformTab);
  } else if (currentVal && state.platforms.some((p) => String(p.id) === currentVal)) {
    platSel.value = currentVal;
  }

  if (!$("#qbDate").value) {
    $("#qbDate").value = todayISO();
  }
}

function renderPlatformTabs() {
  const container = $("#platformTabs");
  const counts = {};
  for (const sale of state.sales) {
    counts[sale.platform_id] = (counts[sale.platform_id] || 0) + 1;
  }

  const tabs = [
    `<button class="platform-tab ${state.selectedPlatformTab === "all" ? "active" : ""}" data-ptab="all">
      Todas <span class="tab-count">${state.sales.length}</span>
    </button>`,
    ...state.platforms.map((p) => {
      const count = counts[p.id] || 0;
      const isSelected = String(state.selectedPlatformTab) === String(p.id);
      if (!state.showEmptyPlatforms && count === 0 && !isSelected) return "";
      return `<button class="platform-tab ${isSelected ? "active" : ""}" data-ptab="${p.id}">
        <span class="platform-dot" style="background:${esc(p.color)}"></span>
        ${esc(p.name)}
        <span class="tab-count">${count}</span>
      </button>`;
    }),
    `<button class="platform-tab" id="btnTabAddPlatform">+ Plataforma</button>`,
  ];
  container.innerHTML = tabs.join("");
}

function renderSheetSections() {
  const container = $("#sheetSectionsContainer");
  const platformsToShow =
    state.selectedPlatformTab === "all"
      ? state.platforms
      : state.platforms.filter((p) => String(p.id) === String(state.selectedPlatformTab));

  if (state.sheetPeriod === "all") {
    renderHistoricalWithClosings(container, platformsToShow);
    return;
  }

  const isOpenWeek = state.sheetPeriod === "open";
  const targetWeekId = isOpenWeek
    ? state.dashboard.open_week.id
    : state.sheetPeriod.startsWith("week:")
    ? Number(state.sheetPeriod.split(":")[1])
    : state.dashboard.open_week.id;

  const isSinglePlatform = state.selectedPlatformTab !== "all";

  const sections = platformsToShow
    .map((platform) => {
      const rows = state.sales.filter((s) => s.platform_id === platform.id);
      if (!isSinglePlatform && !state.showEmptyPlatforms && rows.length === 0) {
        return "";
      }
      return buildPlatformSectionHTML(platform, rows, {
        allowQuickAdd: isSinglePlatform && (isOpenWeek || state.sheetPeriod.startsWith("week:")),
        targetWeekId,
      });
    })
    .filter(Boolean);

  if (sections.length === 0) {
    container.innerHTML = `
      <div class="empty-sheet-card">
        <strong>Sin cuentas registradas en esta vista</strong>
        <p class="muted" style="margin-top:6px;">
          Agrega una cuenta usando la barra superior o activa <strong>"Mostrar plataformas vacías"</strong> si prefieres ver las 14 secciones abiertas.
        </p>
      </div>`;
    return;
  }

  container.innerHTML = sections.join("");
}

function renderHistoricalWithClosings(container, platformsToShow) {
  const s = state.dashboard.settings;
  const blocks = state.weeks.map((week) => {
    const weekSales = state.sales.filter((row) => row.week_id === week.id);
    const closedBanner =
      week.status === "closed"
        ? `<div class="week-divider-banner">
            <div>
              <strong>CIERRE · ${esc(week.label)}</strong>
              <span class="muted"> (${esc(week.start_date)} al ${esc(week.end_date || "-")})</span>
              ${week.note ? ` · <em>${esc(week.note)}</em>` : ""}
            </div>
            <div>
              <strong>${week.total_accounts} cuentas</strong> · Total: <strong>${fmtMoney(week.total_profit)}</strong> · ${esc(s.owner_name)}: <strong>${fmtMoney(week.owner_share)}</strong> · ${esc(s.partner_name)}: <strong>${fmtMoney(week.partner_share)}</strong>
            </div>
          </div>`
        : `<div class="week-divider-banner" style="border-left-color: var(--accent);">
            <div><strong>Semana Abierta · ${esc(week.label)}</strong> <span class="muted">(desde ${esc(week.start_date)})</span></div>
            <div><strong>${week.total_accounts} cuentas</strong> · Parcial: <strong>${fmtMoney(week.total_profit)}</strong></div>
          </div>`;

    const sections = platformsToShow
      .map((platform) => {
        const rows = weekSales.filter((row) => row.platform_id === platform.id);
        if (rows.length === 0) return "";
        return buildPlatformSectionHTML(platform, rows, {
          allowQuickAdd: false,
          targetWeekId: week.id,
        });
      })
      .filter(Boolean)
      .join("");

    return `<div style="display:flex;flex-direction:column;gap:10px;">
      ${closedBanner}
      ${sections || '<div class="empty-sheet-card">Sin ventas registradas en esta semana.</div>'}
    </div>`;
  });

  container.innerHTML = blocks.join("");
}

function buildPlatformSectionHTML(platform, rows, { allowQuickAdd, targetWeekId }) {
  const totalProfit = rows.reduce((acc, r) => acc + Number(r.profit || 0), 0);
  const renewals = rows.filter((r) => r.sale_type === "renovacion").length;
  const half = totalProfit / 2;
  const s = state.dashboard.settings;

  const rowsHtml = rows
    .map(
      (r, idx) => `
      <tr data-sale-id="${r.id}">
        <td class="row-num">${idx + 1}</td>
        <td><input class="cell-input" type="date" data-field="sale_date" value="${esc(r.sale_date)}" /></td>
        <td><input class="cell-input" type="text" data-field="email" value="${esc(r.email)}" placeholder="correo@ejemplo.com" /></td>
        <td><input class="cell-input" type="text" list="buyerSuggestions" data-field="buyer_name" value="${esc(r.buyer_name)}" placeholder="Nombre de cliente" /></td>
        <td>
          <select class="cell-select" data-field="buyer_type">
            <option value="cliente" ${r.buyer_type === "cliente" ? "selected" : ""}>Cliente</option>
            <option value="revendedor" ${r.buyer_type === "revendedor" ? "selected" : ""}>Revendedor</option>
          </select>
        </td>
        <td>
          <select class="cell-select" data-field="sale_type">
            <option value="nueva" ${r.sale_type === "nueva" ? "selected" : ""}>Nueva</option>
            <option value="renovacion" ${r.sale_type === "renovacion" ? "selected" : ""}>Renovación</option>
          </select>
        </td>
        <td><input class="cell-input cell-profit" type="number" step="0.01" data-field="profit" value="${Number(r.profit || 0).toFixed(2)}" /></td>
        <td><input class="cell-input" type="text" data-field="notes" value="${esc(r.notes)}" placeholder="Nota" /></td>
        <td class="cell-actions">
          <button class="icon-btn" data-delete-sale="${r.id}" title="Eliminar fila">✕</button>
        </td>
      </tr>`
    )
    .join("");

  const quickAddHtml = allowQuickAdd
    ? `
      <tr class="quick-add-row" data-quick-platform="${platform.id}" data-quick-week="${targetWeekId}">
        <td class="row-num">+</td>
        <td><input class="cell-input" type="date" data-qfield="sale_date" value="${todayISO()}" /></td>
        <td><input class="cell-input" type="text" data-qfield="email" placeholder="Correo o CIERRE..." /></td>
        <td><input class="cell-input" type="text" list="buyerSuggestions" data-qfield="buyer_name" placeholder="Persona" /></td>
        <td>
          <select class="cell-select" data-qfield="buyer_type">
            <option value="cliente">Cliente</option>
            <option value="revendedor">Revendedor</option>
          </select>
        </td>
        <td>
          <select class="cell-select" data-qfield="sale_type">
            <option value="nueva">Nueva</option>
            <option value="renovacion">Renovación</option>
          </select>
        </td>
        <td><input class="cell-input cell-profit" type="number" step="0.01" data-qfield="profit" placeholder="0.00" /></td>
        <td><input class="cell-input" type="text" data-qfield="notes" placeholder="Opcional" /></td>
        <td class="cell-actions">
          <button class="btn-quick-add" data-save-quick="${platform.id}">+</button>
        </td>
      </tr>`
    : "";

  return `
    <section class="platform-section">
      <div class="section-header">
        <div class="section-title-wrap">
          <span class="section-accent" style="background:${esc(platform.color)}"></span>
          <h3 class="section-title">${esc(platform.name)}</h3>
          <span class="badge-soft">${rows.length} ${rows.length === 1 ? "cuenta" : "cuentas"}</span>
        </div>
        <div class="section-stats">
          <span>Renov: <strong>${renewals}</strong></span>
          <span>Total: <strong>${fmtMoney(totalProfit)}</strong></span>
          <span>${esc(s.owner_name)}: <strong>${fmtMoney(half)}</strong></span>
          <span>${esc(s.partner_name)}: <strong>${fmtMoney(half)}</strong></span>
        </div>
      </div>
      <div class="excel-table-wrap">
        <table class="excel-table">
          <colgroup>
            <col style="width: 40px" />
            <col style="width: 128px" />
            <col style="width: 215px" />
            <col style="width: 185px" />
            <col style="width: 118px" />
            <col style="width: 118px" />
            <col style="width: 100px" />
            <col style="width: 155px" />
            <col style="width: 56px" />
          </colgroup>
          <thead>
            <tr>
              <th>#</th>
              <th>Fecha</th>
              <th>Correo / Cuenta</th>
              <th>Persona</th>
              <th>Tipo</th>
              <th>Operación</th>
              <th style="text-align:right">Ganancia</th>
              <th>Notas</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || (!allowQuickAdd ? '<tr><td colspan="9" style="padding:14px;color:#6b7280;text-align:center;">Sin registros en esta sección</td></tr>' : "")}
            ${quickAddHtml}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderDashboard() {
  const d = state.dashboard;
  if (!d) return;
  const s = d.settings;
  const ms = d.month_summary;
  const ws = d.week_summary;

  $("#dashMonthAccounts").textContent = `${ms.total_accounts} cuentas`;
  $("#dashMonthGoalSub").textContent = `Meta mensual: ${ms.monthly_goal_accounts} · Sugerido: ${ms.suggested_weekly_goal}/sem`;
  $("#dashMonthProfit").textContent = fmtMoney(ms.total_profit);
  const avg = ms.total_accounts ? ms.total_profit / ms.total_accounts : 0;
  $("#dashMonthAvg").textContent = `Promedio por cuenta: ${fmtMoney(avg)}`;

  $("#dashOwnerLabel").textContent = `Parte de ${s.owner_name} (50%)`;
  $("#dashOwnerShare").textContent = fmtMoney(ms.owner_share);
  $("#dashPartnerLabel").textContent = `Parte de ${s.partner_name} (50%)`;
  $("#dashPartnerShare").textContent = fmtMoney(ms.partner_share);

  $("#dashRenewalRateBadge").textContent = `${ms.renewal_rate}% renovación`;
  $("#dashRenewalsCount").textContent = ms.renewals_count;
  $("#dashNewCount").textContent = ms.new_sales_count;
  $("#dashUniqueRenewing").textContent = ms.unique_renewing_people;
  $("#dashUniqueBuyers").textContent = ms.unique_buyers;

  const renPct = ms.total_accounts ? (ms.renewals_count / ms.total_accounts) * 100 : 0;
  const newPct = ms.total_accounts ? 100 - renPct : 0;
  $("#dashBarRenewal").style.width = `${renPct}%`;
  $("#dashBarNew").style.width = `${newPct}%`;

  $("#dashWeekSold").textContent = `${ws.total_accounts} cuentas`;
  $("#dashWeekGoalTarget").textContent = `${ws.weekly_goal_accounts} cuentas`;
  $("#dashWeekRemaining").textContent = ws.accounts_remaining > 0 ? `${ws.accounts_remaining}` : "Cumplida";
  $("#dashWeekGoalBar").style.width = `${Math.min(100, ws.goal_progress_pct)}%`;
  $("#dashWeekSplitNote").textContent = `Ganancia semanal: ${fmtMoney(ws.total_profit)} (${s.owner_name}: ${fmtMoney(ws.owner_share)} · ${s.partner_name}: ${fmtMoney(ws.partner_share)})`;

  const maxAccounts = Math.max(1, ...d.platforms_month.map((p) => p.accounts_count));
  $("#dashPlatformsList").innerHTML = d.platforms_month
    .map((p) => {
      const pct = (p.accounts_count / maxAccounts) * 100;
      return `
        <div class="pbar-row">
          <div class="pbar-top">
            <span><span class="platform-dot" style="background:${esc(p.color)}"></span> <strong>${esc(p.name)}</strong></span>
            <span><strong>${p.accounts_count}</strong> cuentas (${p.renewals_count} renov.) · <strong>${fmtMoney(p.total_profit)}</strong></span>
          </div>
          <div class="pbar-track">
            <div class="pbar-fill" style="width:${pct}%; background:${esc(p.color)}"></div>
          </div>
        </div>
      `;
    })
    .join("");

  $("#dashMonthlyHistoryBody").innerHTML =
    d.monthly_history
      .map(
        (m) => `
      <tr>
        <td><strong>${esc(fmtMonthLabel(m.month))}</strong></td>
        <td>${m.accounts_count}</td>
        <td>${m.renewals_count}</td>
        <td><strong>${fmtMoney(m.total_profit)}</strong></td>
        <td>${fmtMoney(Number(m.total_profit) / 2)}</td>
      </tr>`
      )
      .join("") || '<tr><td colspan="5" class="muted">Aún no hay ventas registradas.</td></tr>';
}

function renderPeopleView() {
  const d = state.dashboard;
  if (!d) return;

  let clients = [];
  let resellers = [];
  let scopeLabel = "";

  if (state.peopleScope === "month") {
    clients = d.top_clients_month;
    resellers = d.top_resellers_month;
    scopeLabel = fmtMonthLabel(d.target_month);
  } else if (state.peopleScope === "week") {
    clients = d.top_clients_week;
    resellers = d.top_resellers_week;
    scopeLabel = d.active_week.label;
  } else {
    clients = d.top_clients_all;
    resellers = d.top_resellers_all;
    scopeLabel = "Histórico";
  }

  $("#topClientsScopeBadge").textContent = scopeLabel;
  $("#topResellersScopeBadge").textContent = scopeLabel;

  if (clients.length > 0) {
    const top = clients[0];
    $("#topClientsWinner").style.display = "block";
    $("#topClientsWinner").innerHTML = `<strong>Cliente #1 (${esc(scopeLabel)}):</strong> ${esc(top.buyer_name)} · <strong>${top.accounts_count} cuentas</strong> (${top.renewals_count} renov. · ${fmtMoney(top.total_profit)})`;
  } else {
    $("#topClientsWinner").style.display = "none";
  }

  if (resellers.length > 0) {
    const topR = resellers[0];
    $("#topResellersWinner").style.display = "block";
    $("#topResellersWinner").innerHTML = `<strong>Revendedor #1 (${esc(scopeLabel)}):</strong> ${esc(topR.buyer_name)} · <strong>${topR.accounts_count} cuentas</strong> (${fmtMoney(topR.total_profit)})`;
  } else {
    $("#topResellersWinner").style.display = "none";
  }

  $("#topClientsBody").innerHTML =
    clients
      .map(
        (c, idx) => `
      <tr class="clickable-row" data-inspect-buyer="${esc(c.buyer_name)}">
        <td><strong>${idx + 1}</strong></td>
        <td><strong>${esc(c.buyer_name)}</strong></td>
        <td><span class="badge-soft">${c.accounts_count}</span></td>
        <td>${c.renewals_count}</td>
        <td><strong>${fmtMoney(c.total_profit)}</strong></td>
        <td>${esc(c.last_sale_date)}</td>
      </tr>`
      )
      .join("") || '<tr><td colspan="6" class="muted">Sin clientes registrados en este periodo.</td></tr>';

  $("#topResellersBody").innerHTML =
    resellers
      .map(
        (r, idx) => `
      <tr class="clickable-row" data-inspect-buyer="${esc(r.buyer_name)}">
        <td><strong>${idx + 1}</strong></td>
        <td><strong>${esc(r.buyer_name)}</strong></td>
        <td><span class="badge-soft">${r.accounts_count}</span></td>
        <td>${r.renewals_count}</td>
        <td><strong>${fmtMoney(r.total_profit)}</strong></td>
        <td>${esc(r.last_sale_date)}</td>
      </tr>`
      )
      .join("") || '<tr><td colspan="6" class="muted">Sin revendedores registrados en este periodo.</td></tr>';
}

function renderWeeksView() {
  const s = state.dashboard?.settings || {};
  const goal = Number(s.weekly_goal_accounts || 20);
  const container = $("#weeksCardsContainer");

  container.innerHTML = state.weeks
    .map((w) => {
      const isOpen = w.status === "open";
      const metGoal = w.total_accounts >= goal;
      return `
        <article class="week-card ${isOpen ? "is-open" : ""}">
          <div class="week-card-head">
            <div>
              <h3 style="margin:0;font-size:15.5px;">${esc(w.label)}</h3>
              <p class="muted" style="font-size:12px;">
                Inicio: ${esc(w.start_date)} ${w.end_date ? `· Cierre: ${esc(w.end_date)}` : "· En curso"}
              </p>
            </div>
            <span class="week-status-badge ${isOpen ? "status-open" : "status-closed"}">
              ${isOpen ? "Abierta" : "Cerrada"}
            </span>
          </div>

          <div class="week-metrics">
            <div><span>Cuentas vendidas</span><strong>${w.total_accounts} ${metGoal ? "✓" : ""}</strong></div>
            <div><span>Renovaciones</span><strong>${w.renewals_count}</strong></div>
            <div><span>Ganancia Total</span><strong>${fmtMoney(w.total_profit)}</strong></div>
            <div><span>Reparto 50 / 50</span><strong>${fmtMoney(w.owner_share)} c/u</strong></div>
          </div>

          ${w.note ? `<p class="muted" style="font-size:12.5px;margin:0;">Nota: ${esc(w.note)}</p>` : ""}

          <div class="week-card-actions">
            <button class="btn btn-sm btn-outline" data-view-week="${isOpen ? "open" : `week:${w.id}`}">Ver en Hoja</button>
            <button class="btn btn-sm btn-outline" data-copy-week="${w.id}">Copiar WhatsApp</button>
            <button class="btn btn-sm btn-outline" data-rename-week="${w.id}" data-current-label="${esc(w.label)}">Renombrar</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function buildWhatsappWeekText(weekObj) {
  const s = state.dashboard.settings;
  const half = Number(weekObj.total_profit || 0) / 2;
  return [
    `📊 *CIERRE ${weekObj.label}*`,
    `📅 Periodo: ${weekObj.start_date}${weekObj.end_date ? ` al ${weekObj.end_date}` : " (en curso)"}`,
    `🎬 Cuentas vendidas: *${weekObj.total_accounts}* (Renovaciones: ${weekObj.renewals_count || 0})`,
    `💰 Ganancia Total: *${fmtMoney(weekObj.total_profit)}*`,
    `👤 ${s.owner_name} (50%): *${fmtMoney(half)}*`,
    `🤝 ${s.partner_name} (50%): *${fmtMoney(half)}*`,
  ].join("\n");
}

function openCloseWeekModal() {
  const d = state.dashboard;
  if (!d) return;
  const ws = d.week_summary;

  $("#closeWeekDate").value = todayISO();
  $("#closeWeekNote").value = "";
  $("#closeModalSummary").innerHTML = `
    <div class="summary-box"><span>Semana a cerrar</span><strong>${esc(d.open_week.label)}</strong></div>
    <div class="summary-box"><span>Cuentas vendidas</span><strong>${ws.total_accounts} / ${ws.weekly_goal_accounts} meta</strong></div>
    <div class="summary-box"><span>Ganancia Total</span><strong>${fmtMoney(ws.total_profit)}</strong></div>
    <div class="summary-box"><span>Reparto 50 / 50</span><strong>${fmtMoney(ws.owner_share)} c/u</strong></div>
  `;
  $("#modalCloseWeek").style.display = "flex";
}

function openSettingsModal() {
  const d = state.dashboard;
  if (!d) return;
  const s = d.settings;
  $("#setCurrency").value = s.currency || "$";
  $("#setWeeklyGoalAccounts").value = s.weekly_goal_accounts || 20;
  $("#setMonthlyGoalAccounts").value = s.monthly_goal_accounts || 80;
  $("#setOwnerName").value = s.owner_name || "Yo";
  $("#setPartnerName").value = s.partner_name || "Socio";
  $("#settingsPinBlock").style.display = state.auth.canSetPin ? "block" : "none";
  $("#setAccessPin").value = "";

  renderSettingsPlatforms();
  $("#modalSettings").style.display = "flex";
}

async function renderSettingsPlatforms() {
  const res = await api("/api/platforms?all=1");
  $("#settingsPlatformsList").innerHTML = res.platforms
    .map(
      (p) => `
      <span class="platform-chip" style="opacity:${p.active ? 1 : 0.45}">
        <span class="platform-dot" style="background:${esc(p.color)}"></span>
        ${esc(p.name)}
        <button data-toggle-platform="${p.id}" data-next-active="${p.active ? 0 : 1}" title="${p.active ? "Ocultar sección" : "Reactivar sección"}">
          ${p.active ? "✕" : "↺"}
        </button>
      </span>`
    )
    .join("");
}

async function openBuyerDetailModal(buyerName) {
  const res = await api(`/api/sales?buyer_name=${encodeURIComponent(buyerName)}`);
  const rows = res.sales;
  const totalProfit = rows.reduce((a, b) => a + Number(b.profit || 0), 0);
  const renewals = rows.filter((r) => r.sale_type === "renovacion").length;

  $("#buyerDetailTitle").textContent = `Historial de ${buyerName}`;
  $("#buyerDetailStats").innerHTML = `
    <div class="summary-box"><span>Total cuentas</span><strong>${rows.length}</strong></div>
    <div class="summary-box"><span>Renovaciones / Nuevas</span><strong>${renewals} / ${rows.length - renewals}</strong></div>
    <div class="summary-box"><span>Ganancia generada</span><strong>${fmtMoney(totalProfit)}</strong></div>
    <div class="summary-box"><span>Tipo</span><strong>${rows[0]?.buyer_type === "revendedor" ? "Revendedor" : "Cliente Final"}</strong></div>
  `;
  $("#buyerDetailBody").innerHTML = rows
    .map(
      (r) => `
    <tr>
      <td>${esc(r.week_label)}</td>
      <td>${esc(r.sale_date)}</td>
      <td><span class="platform-dot" style="background:${esc(r.platform_color)}"></span> ${esc(r.platform_name)}</td>
      <td>${esc(r.email)}</td>
      <td><span class="pill-badge ${r.sale_type === "renovacion" ? "pill-renovacion" : "pill-nueva"}">${r.sale_type === "renovacion" ? "Renovación" : "Nueva"}</span></td>
      <td><strong>${fmtMoney(r.profit)}</strong></td>
      <td>${esc(r.notes)}</td>
    </tr>`
    )
    .join("");

  $("#modalBuyerDetail").style.display = "flex";
}

async function submitQuickAdd(tr) {
  const platformId = Number(tr.dataset.quickPlatform);
  const weekId = Number(tr.dataset.quickWeek);
  const getVal = (field) => tr.querySelector(`[data-qfield="${field}"]`).value;

  const email = getVal("email").trim();
  const buyerName = getVal("buyer_name").trim();

  if (email.toUpperCase() === "CIERRE" || buyerName.toUpperCase() === "CIERRE") {
    tr.querySelector('[data-qfield="email"]').value = "";
    tr.querySelector('[data-qfield="buyer_name"]').value = "";
    openCloseWeekModal();
    return;
  }

  const profitRaw = getVal("profit");
  if (!email && !buyerName && !profitRaw) {
    showToast("Escribe al menos el correo, cliente o ganancia.", "error");
    return;
  }

  await api("/api/sales", {
    method: "POST",
    body: JSON.stringify({
      week_id: weekId,
      platform_id: platformId,
      sale_date: getVal("sale_date") || todayISO(),
      email,
      buyer_name: buyerName,
      buyer_type: getVal("buyer_type"),
      sale_type: getVal("sale_type"),
      profit: profitRaw || 0,
      notes: getVal("notes"),
    }),
  });

  showToast("Venta guardada", "success");
  await loadAll(`tr[data-quick-platform="${platformId}"] [data-qfield="email"]`);
}

function setupEventListeners() {
  // Navigation tabs
  $$(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.view = btn.dataset.view;
      $$(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
      $$(".view-panel").forEach((p) => p.classList.toggle("active", p.id === `view-${state.view}`));
    });
  });

  // Global Quick Entry Form
  $("#qbBuyer").addEventListener("change", (e) => {
    const val = e.target.value.trim().toLowerCase();
    const match = (state.dashboard?.known_buyers || []).find((b) => b.name.toLowerCase() === val);
    if (match) {
      $("#qbBuyerType").value = match.buyer_type;
    }
  });

  $("#globalQuickAddForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#qbEmail").value.trim();
    const buyer = $("#qbBuyer").value.trim();

    if (email.toUpperCase() === "CIERRE" || buyer.toUpperCase() === "CIERRE") {
      $("#qbEmail").value = "";
      $("#qbBuyer").value = "";
      openCloseWeekModal();
      return;
    }

    const profitRaw = $("#qbProfit").value;
    if (!email && !buyer && !profitRaw) {
      showToast("Escribe al menos el correo, cliente o ganancia.", "error");
      return;
    }

    const targetWeekId = state.sheetPeriod.startsWith("week:")
      ? Number(state.sheetPeriod.split(":")[1])
      : state.dashboard.open_week.id;

    try {
      await api("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          week_id: targetWeekId,
          platform_id: Number($("#qbPlatform").value),
          sale_date: $("#qbDate").value || todayISO(),
          email,
          buyer_name: buyer,
          buyer_type: $("#qbBuyerType").value,
          sale_type: $("#qbSaleType").value,
          profit: profitRaw || 0,
          notes: $("#qbNotes").value,
        }),
      });
      $("#qbEmail").value = "";
      $("#qbBuyer").value = "";
      $("#qbProfit").value = "";
      $("#qbNotes").value = "";
      showToast("Venta guardada", "success");
      await loadAll("#qbEmail");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Period / Month / Search / Empty Platforms toggle
  $("#sheetPeriodSelect").addEventListener("change", (e) => {
    state.sheetPeriod = e.target.value;
    loadAll();
  });

  $("#sheetMonthSelect").addEventListener("change", (e) => {
    state.selectedMonth = e.target.value;
    loadAll();
  });

  $("#dashMonthSelect").addEventListener("change", (e) => {
    state.selectedMonth = e.target.value;
    loadAll();
  });

  $("#toggleShowEmptyPlatforms").addEventListener("change", (e) => {
    state.showEmptyPlatforms = e.target.checked;
    renderPlatformTabs();
    renderSheetSections();
  });

  let searchTimer = null;
  $("#sheetSearchInput").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadAll(), 220);
  });

  // Platform tabs delegation
  $("#platformTabs").addEventListener("click", (e) => {
    if (e.target.id === "btnTabAddPlatform") {
      openSettingsModal();
      setTimeout(() => $("#newPlatformName").focus(), 100);
      return;
    }
    const btn = e.target.closest("[data-ptab]");
    if (!btn) return;
    state.selectedPlatformTab = btn.dataset.ptab;
    renderQuickBar();
    renderPlatformTabs();
    renderSheetSections();
  });

  // Sheet inline edits, quick-add & delete
  const sheetContainer = $("#sheetSectionsContainer");

  sheetContainer.addEventListener("change", async (e) => {
    const tr = e.target.closest("tr[data-sale-id]");
    if (tr && e.target.dataset.field) {
      const saleId = Number(tr.dataset.saleId);
      const field = e.target.dataset.field;
      const value = e.target.value;
      try {
        await api(`/api/sales/${saleId}`, {
          method: "PUT",
          body: JSON.stringify({ [field]: value }),
        });
        showToast("Cambio guardado", "success");
        await loadAll();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const quickTr = e.target.closest("tr[data-quick-platform]");
    if (quickTr && e.target.dataset.qfield === "buyer_name") {
      const val = e.target.value.trim().toLowerCase();
      const match = (state.dashboard?.known_buyers || []).find(
        (b) => b.name.toLowerCase() === val
      );
      if (match) {
        quickTr.querySelector('[data-qfield="buyer_type"]').value = match.buyer_type;
      }
    }
  });

  sheetContainer.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    const quickTr = e.target.closest("tr[data-quick-platform]");
    if (quickTr) {
      e.preventDefault();
      try {
        await submitQuickAdd(quickTr);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  sheetContainer.addEventListener("click", async (e) => {
    const quickBtn = e.target.closest("[data-save-quick]");
    if (quickBtn) {
      const tr = quickBtn.closest("tr[data-quick-platform]");
      try {
        await submitQuickAdd(tr);
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const delBtn = e.target.closest("[data-delete-sale]");
    if (delBtn) {
      const id = Number(delBtn.dataset.deleteSale);
      if (!confirm("¿Eliminar esta fila de venta?")) return;
      await api(`/api/sales/${id}`, { method: "DELETE" });
      showToast("Fila eliminada");
      await loadAll();
    }
  });

  // Close Week modal
  $("#btnTriggerCloseWeek").addEventListener("click", openCloseWeekModal);
  $("#btnCloseWeekFromTab").addEventListener("click", openCloseWeekModal);

  $("#btnConfirmCloseWeek").addEventListener("click", async () => {
    try {
      const res = await api("/api/weeks/close", {
        method: "POST",
        body: JSON.stringify({
          end_date: $("#closeWeekDate").value || todayISO(),
          note: $("#closeWeekNote").value,
        }),
      });
      $("#modalCloseWeek").style.display = "none";
      state.sheetPeriod = "open";
      showToast(`Cierre completado · ${res.new_week.label}`, "success");
      await loadAll();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("#btnCopyClosingWhatsapp").addEventListener("click", async () => {
    const d = state.dashboard;
    const txt = buildWhatsappWeekText({
      ...d.open_week,
      end_date: $("#closeWeekDate").value || todayISO(),
      total_accounts: d.week_summary.total_accounts,
      renewals_count: d.week_summary.renewals_count,
      total_profit: d.week_summary.total_profit,
    });
    await navigator.clipboard.writeText(txt);
    showToast("Resumen copiado para WhatsApp", "success");
  });

  // Dashboard WhatsApp copy & goal edit
  $("#btnCopyWhatsappMonth").addEventListener("click", async () => {
    const d = state.dashboard;
    const ms = d.month_summary;
    const s = d.settings;
    const txt = [
      `📊 *RESUMEN ${fmtMonthLabel(d.target_month).toUpperCase()}*`,
      `🎬 Cuentas vendidas: *${ms.total_accounts}* (Renovaciones: ${ms.renewals_count})`,
      `💰 Ganancia Total: *${fmtMoney(ms.total_profit)}*`,
      `👤 ${s.owner_name} (50%): *${fmtMoney(ms.owner_share)}*`,
      `🤝 ${s.partner_name} (50%): *${fmtMoney(ms.partner_share)}*`,
    ].join("\n");
    await navigator.clipboard.writeText(txt);
    showToast("Resumen mensual copiado", "success");
  });

  $("#btnQuickEditGoal").addEventListener("click", openSettingsModal);

  // People scope tabs & detail inspection
  $("#peopleScopeTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-scope]");
    if (!btn) return;
    state.peopleScope = btn.dataset.scope;
    $$("#peopleScopeTabs .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
    renderPeopleView();
  });

  $("#view-people").addEventListener("click", (e) => {
    const row = e.target.closest("[data-inspect-buyer]");
    if (row) {
      openBuyerDetailModal(row.dataset.inspectBuyer);
    }
  });

  // Weeks view actions
  $("#weeksCardsContainer").addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("[data-view-week]");
    if (viewBtn) {
      state.sheetPeriod = viewBtn.dataset.viewWeek;
      $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === "sheet"));
      $$(".view-panel").forEach((p) => p.classList.toggle("active", p.id === "view-sheet"));
      await loadAll();
      return;
    }

    const copyBtn = e.target.closest("[data-copy-week]");
    if (copyBtn) {
      const w = state.weeks.find((x) => String(x.id) === copyBtn.dataset.copyWeek);
      if (w) {
        await navigator.clipboard.writeText(buildWhatsappWeekText(w));
        showToast("Liquidación copiada para WhatsApp", "success");
      }
      return;
    }

    const renameBtn = e.target.closest("[data-rename-week]");
    if (renameBtn) {
      const id = Number(renameBtn.dataset.renameWeek);
      const next = prompt("Nuevo nombre para esta semana:", renameBtn.dataset.currentLabel);
      if (next && next.trim()) {
        await api(`/api/weeks/${id}`, {
          method: "PUT",
          body: JSON.stringify({ label: next.trim() }),
        });
        showToast("Nombre actualizado", "success");
        await loadAll();
      }
    }
  });

  // Settings modal
  $("#btnOpenSettings").addEventListener("click", openSettingsModal);

  $("#btnSaveSettings").addEventListener("click", async () => {
    try {
      await api("/api/settings", {
        method: "PUT",
        body: JSON.stringify({
          currency: $("#setCurrency").value.trim() || "$",
          weekly_goal_accounts: $("#setWeeklyGoalAccounts").value || "20",
          monthly_goal_accounts: $("#setMonthlyGoalAccounts").value || "80",
          owner_name: $("#setOwnerName").value.trim() || "Yo",
          partner_name: $("#setPartnerName").value.trim() || "Socio",
        }),
      });
      $("#modalSettings").style.display = "none";
      showToast("Configuración guardada", "success");
      await loadAll();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("#btnAddPlatform").addEventListener("click", async () => {
    const name = $("#newPlatformName").value.trim();
    const color = $("#newPlatformColor").value;
    if (!name) return;
    try {
      await api("/api/platforms", {
        method: "POST",
        body: JSON.stringify({ name, color }),
      });
      $("#newPlatformName").value = "";
      showToast(`Plataforma "${name}" agregada`, "success");
      await renderSettingsPlatforms();
      await loadAll();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("#settingsPlatformsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-toggle-platform]");
    if (!btn) return;
    const id = Number(btn.dataset.togglePlatform);
    const active = Number(btn.dataset.nextActive);
    await api(`/api/platforms/${id}`, {
      method: "PUT",
      body: JSON.stringify({ active }),
    });
    await renderSettingsPlatforms();
    await loadAll();
  });

  // Demo data & reset
  const handleLoadDemo = async () => {
    try {
      await api("/api/demo/load", { method: "POST" });
      $("#modalSettings").style.display = "none";
      showToast("Datos de ejemplo cargados", "success");
      await loadAll();
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  $("#btnLoadDemo").addEventListener("click", handleLoadDemo);
  $("#btnSettingsLoadDemo").addEventListener("click", handleLoadDemo);

  $("#btnSettingsResetAll").addEventListener("click", async () => {
    if (!confirm("¿Seguro que deseas borrar TODAS las ventas y reiniciar desde Semana 1? Esta acción no se puede deshacer.")) {
      return;
    }
    await api("/api/demo/reset", { method: "POST" });
    $("#modalSettings").style.display = "none";
    state.sheetPeriod = "open";
    showToast("Datos reiniciados en blanco");
    await loadAll();
  });

  // Export CSV
  $("#btnExportCsv").addEventListener("click", () => {
    const params = new URLSearchParams();
    if (state.sheetPeriod === "open" && state.dashboard?.open_week) {
      params.set("week_id", String(state.dashboard.open_week.id));
    } else if (state.sheetPeriod.startsWith("week:")) {
      params.set("week_id", state.sheetPeriod.split(":")[1]);
    } else if (state.sheetPeriod === "month") {
      params.set("month", state.selectedMonth);
    }
    if (state.auth.token) params.set("token", state.auth.token);
    window.location.href = `/api/export.csv?${params.toString()}`;
  });

  // Auth login & PIN configuration
  $("#authLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = $("#authPinInput").value.trim();
    $("#authErrorMsg").style.display = "none";
    try {
      const res = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ pin }),
      });
      state.auth.token = res.token || "";
      state.auth.authorized = true;
      localStorage.setItem("streaming_access_token", state.auth.token);
      $("#authPinInput").value = "";
      $("#authGate").style.display = "none";
      await loadAll();
    } catch (err) {
      $("#authErrorMsg").textContent = err.message;
      $("#authErrorMsg").style.display = "block";
    }
  });

  $("#btnSavePin").addEventListener("click", async () => {
    const pin = $("#setAccessPin").value.trim();
    if (!pin) {
      showToast("Escribe un PIN primero", "error");
      return;
    }
    try {
      const res = await api("/api/auth/pin", {
        method: "PUT",
        body: JSON.stringify({ pin }),
      });
      state.auth.token = res.token || "";
      state.auth.protected = Boolean(res.protected);
      localStorage.setItem("streaming_access_token", state.auth.token);
      $("#setAccessPin").value = "";
      showToast("PIN de seguridad activado", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("#btnClearPin").addEventListener("click", async () => {
    try {
      await api("/api/auth/pin", {
        method: "PUT",
        body: JSON.stringify({ pin: "" }),
      });
      state.auth.token = "";
      state.auth.protected = false;
      localStorage.removeItem("streaming_access_token");
      showToast("PIN desactivado");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Backup JSON export & restore
  $("#btnDownloadBackup").addEventListener("click", () => {
    const params = new URLSearchParams();
    if (state.auth.token) params.set("token", state.auth.token);
    const qs = params.toString() ? `?${params.toString()}` : "";
    window.location.href = `/api/backup.json${qs}`;
  });

  $("#importBackupFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      if (!confirm(`¿Restaurar este respaldo (${json.sales?.length || 0} ventas)? Reemplazará los datos actuales.`)) {
        e.target.value = "";
        return;
      }
      await api("/api/backup.json", {
        method: "POST",
        body: JSON.stringify(json),
      });
      $("#modalSettings").style.display = "none";
      state.sheetPeriod = "open";
      showToast("Respaldo restaurado correctamente", "success");
      await loadAll();
    } catch (err) {
      showToast("No se pudo leer el respaldo: " + err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  // Close modals
  $$("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(`#${btn.dataset.closeModal}`).style.display = "none";
    });
  });

  $$(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.style.display = "none";
    });
  });
}

async function bootApp() {
  setupEventListeners();
  try {
    const authStatus = await api("/api/auth/status");
    state.auth.protected = Boolean(authStatus.protected);
    state.auth.authorized = Boolean(authStatus.authorized);
    state.auth.canSetPin = Boolean(authStatus.canSetPin);
    if (state.auth.protected && !state.auth.authorized) {
      $("#authGate").style.display = "flex";
      return;
    }
  } catch {
    // Fallback
  }
  await loadAll();
}

document.addEventListener("DOMContentLoaded", () => {
  bootApp().catch((err) => showToast(err.message, "error"));
});
