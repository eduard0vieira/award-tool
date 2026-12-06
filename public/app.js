// A 401 means the login session ended (30 days, or the password changed), so
// the page goes back to the login and returns here afterwards.
async function apiFetch(url, options) {
  const response = await fetch(url, options);
  if (response.status === 401) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  }
  return response;
}

const currentUserEl = document.getElementById("current-user");
const whoAmI = apiFetch("/api/me")
  .then((response) => response.json())
  .then(({ username }) => {
    currentUser = username;
    currentUserEl.textContent = username || "";
    currentUserEl.hidden = !username;
  })
  .catch((err) => console.error("Não foi possível saber quem está logado:", err));

document.getElementById("logout-button").addEventListener("click", async function logout() {
  let body;
  try {
    const response = await fetch("/api/logout", { method: "POST" });
    if (response.ok) {
      location.href = "/login";
      return;
    }
    body = `O servidor respondeu ${response.status}.`;
  } catch (err) {
    console.error("Falha ao sair:", err);
    body = "Servidor sem resposta. Confira a conexão.";
  }
  if (await askUser({ title: "Sessão ainda ativa", body, confirmLabel: "Tentar sair novamente", cancelLabel: "Fechar" })) {
    logout();
  }
});

const THEME_KEY = "awardtool.theme";
const themeButton = document.getElementById("theme-button");

function showTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.setAttribute("aria-pressed", String(theme === "dark"));
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#13171b" : "#eff1f0";
}

showTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
const THEME_FADE_MS = 300;

// Browsers with view transitions fade the whole page at once; the others (Firefox)
// fade each element's colors.
function switchTheme(theme) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    showTheme(theme);
    return;
  }
  if (document.startViewTransition) {
    document
      .startViewTransition(() => showTheme(theme))
      // A hidden tab or a second click skips the fade; the theme is applied anyway.
      .ready.catch((err) => console.debug("Transição de tema pulada:", err.message));
    return;
  }
  const root = document.documentElement;
  root.classList.add("theme-fading");
  showTheme(theme);
  setTimeout(() => root.classList.remove("theme-fading"), THEME_FADE_MS);
}

themeButton.addEventListener("click", () => {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  switchTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch (err) {
    console.error("Não foi possível guardar o tema escolhido:", err);
  }
});

const confirmDialog = document.getElementById("confirm-dialog");
const confirmDialogTitle = confirmDialog.querySelector(".confirm-dialog-title");
const confirmDialogRoutes = confirmDialog.querySelector(".confirm-dialog-routes");
const confirmDialogBody = confirmDialog.querySelector(".confirm-dialog-body");
const confirmDialogCancel = confirmDialog.querySelector(".confirm-dialog-cancel");
const confirmDialogConfirm = confirmDialog.querySelector(".confirm-dialog-confirm");
const confirmDialogExtra = confirmDialog.querySelector(".confirm-dialog-extra");
let dialogQueue = Promise.resolve();

confirmDialogCancel.addEventListener("click", () => confirmDialog.close("cancel"));
confirmDialogExtra.addEventListener("click", () => confirmDialog.close("extra"));
// A click on the dimmed backdrop lands on the dialog element itself, outside its form.
confirmDialog.addEventListener("click", (event) => {
  if (event.target === confirmDialog) confirmDialog.close("cancel");
});

// `routes`: [{ origin, destination, roundTrip, lines: [text, ...] }], each drawn as the card's route sign.
// Resolves true for the confirm button, "extra" for the optional middle one
// (`extraLabel`), false for cancel, Esc or a click outside.
function askUser({ title, routes = [], body, confirmLabel, cancelLabel = "Cancelar", extraLabel = "" }) {
  const shown = dialogQueue.then(
    () =>
      new Promise((resolve) => {
        confirmDialogTitle.textContent = title;
        confirmDialogRoutes.replaceChildren(...routes.map(dialogRouteItem));
        confirmDialogRoutes.hidden = routes.length === 0;
        confirmDialogBody.textContent = body;
        confirmDialogCancel.textContent = cancelLabel;
        confirmDialogConfirm.textContent = confirmLabel;
        confirmDialogExtra.textContent = extraLabel;
        confirmDialogExtra.hidden = !extraLabel;
        confirmDialog.returnValue = "";
        confirmDialog.addEventListener(
          "close",
          () => resolve(confirmDialog.returnValue === "confirm" || (confirmDialog.returnValue === "extra" && "extra")),
          { once: true },
        );
        confirmDialog.showModal();
      }),
  );
  dialogQueue = shown;
  return shown;
}

function dialogRouteItem({ origin, destination, roundTrip, lines }) {
  const item = document.createElement("li");
  item.className = "confirm-dialog-route";
  const sign = document.createElement("span");
  sign.className = "confirm-dialog-sign";
  appendRoute(sign, origin, destination, roundTrip);
  const facts = document.createElement("span");
  facts.className = "confirm-dialog-facts";
  for (const [index, text] of lines.entries()) {
    const line = document.createElement("span");
    line.className = index === 0 ? "confirm-dialog-fact-lead" : "confirm-dialog-fact";
    line.textContent = text;
    facts.append(line);
  }
  item.append(sign, facts);
  return item;
}

const tapForm = document.getElementById("tap-search-form");
const tapOriginInput = document.getElementById("tap-origin");
const tapDestinationInput = document.getElementById("tap-destination");
const tapRoundTripCheckbox = document.getElementById("tap-round-trip");
const tapNotice = document.getElementById("tap-notice");
const tapBusinessCeilingInput = document.getElementById("tap-ceiling-business");
const tapEconomyCeilingInput = document.getElementById("tap-ceiling-economy");
const tapFromInput = document.getElementById("tap-from");
const tapDaysInput = document.getElementById("tap-days");
const tapQueue = document.getElementById("tap-queue");
const tapLiveQueue = document.getElementById("tap-live-queue");
const tapModeButtons = document.querySelectorAll("#panel-tap .panel-subtabs .subtab-button");
const tapCalendarForm = document.getElementById("tap-calendar-form");
const tapCalendarOriginInput = document.getElementById("tap-calendar-origin");
const tapCalendarDestinationInput = document.getElementById("tap-calendar-destination");
const tapCalendarRoundTripCheckbox = document.getElementById("tap-calendar-round-trip");
const tapCalendarBusinessCeilingInput = document.getElementById("tap-calendar-ceiling-business");
const tapCalendarEconomyCeilingInput = document.getElementById("tap-calendar-ceiling-economy");
const tapCalendarBusinessFloorInput = document.getElementById("tap-calendar-floor-business");
const tapCalendarEconomyFloorInput = document.getElementById("tap-calendar-floor-economy");
const tapCalendarStopsSelect = document.getElementById("tap-calendar-stops");
const tapCalendarMaxAgeInput = document.getElementById("tap-calendar-max-age");
const tapShowcaseButton = document.getElementById("tap-showcase-button");

const seatspyForm = document.getElementById("seatspy-search-form");
const seatspyProgramSelect = document.getElementById("seatspy-program");
const seatspyOriginInput = document.getElementById("seatspy-origin");
const seatspyDestinationInput = document.getElementById("seatspy-destination");
const seatspyRoundTripCheckbox = document.getElementById("seatspy-round-trip");
const seatspyEconomyCeilingInput = document.getElementById("seatspy-ceiling-economy");
const seatspyPremiumCeilingInput = document.getElementById("seatspy-ceiling-premium");
const seatspyBusinessCeilingInput = document.getElementById("seatspy-ceiling-business");
const seatspyFirstCeilingInput = document.getElementById("seatspy-ceiling-first");
const seatspyNotice = document.getElementById("seatspy-notice");
const seatspyQueue = document.getElementById("seatspy-queue");

const aaForm = document.getElementById("aa-search-form");
const aaOriginInput = document.getElementById("aa-origin");
const aaDestinationInput = document.getElementById("aa-destination");
const aaCabinSelect = document.getElementById("aa-cabin");
const aaStopsSelect = document.getElementById("aa-stops");
const aaPassengersSelect = document.getElementById("aa-passengers");
const aaCeilingInput = document.getElementById("aa-ceiling");
const aaRoundTripCheckbox = document.getElementById("aa-round-trip");
const aaCountSeatsCheckbox = document.getElementById("aa-count-seats");
const aaNotice = document.getElementById("aa-notice");
const aaQueue = document.getElementById("aa-queue");

const iberiaForm = document.getElementById("iberia-search-form");
const iberiaOriginInput = document.getElementById("iberia-origin");
const iberiaDestinationInput = document.getElementById("iberia-destination");
const iberiaCeilingInput = document.getElementById("iberia-ceiling");
const iberiaDetailDaysSelect = document.getElementById("iberia-detail-days");
const iberiaStopsSelect = document.getElementById("iberia-stops");
const iberiaCabinSelect = document.getElementById("iberia-cabin");
const iberiaRoundTripCheckbox = document.getElementById("iberia-round-trip");
const iberiaNotice = document.getElementById("iberia-notice");
const iberiaQueue = document.getElementById("iberia-queue");

const smilesForm = document.getElementById("smiles-search-form");
const smilesOriginInput = document.getElementById("smiles-origin");
const smilesDestinationInput = document.getElementById("smiles-destination");
const smilesRoundTripCheckbox = document.getElementById("smiles-round-trip");
const smilesFromInput = document.getElementById("smiles-from");
const smilesUntilInput = document.getElementById("smiles-until");
const smilesEconomyCeilingInput = document.getElementById("smiles-ceiling-economy");
const smilesPremiumCeilingInput = document.getElementById("smiles-ceiling-premium");
const smilesBusinessCeilingInput = document.getElementById("smiles-ceiling-business");
const smilesGuidedCheckbox = document.getElementById("smiles-guided");
const smilesNotice = document.getElementById("smiles-notice");
const smilesQueue = document.getElementById("smiles-queue");
const qatarForm = document.getElementById("qatar-search-form");
const qatarOriginInput = document.getElementById("qatar-origin");
const qatarDestinationInput = document.getElementById("qatar-destination");
const qatarCeilingInput = document.getElementById("qatar-ceiling");
const qatarRoundTripCheckbox = document.getElementById("qatar-round-trip");
const qatarNotice = document.getElementById("qatar-notice");
const qatarQueue = document.getElementById("qatar-queue");
const seatsaeroForm = document.getElementById("seatsaero-search-form");
const seatsaeroOriginInput = document.getElementById("seatsaero-origin");
const seatsaeroDestinationInput = document.getElementById("seatsaero-destination");
const seatsaeroCabinSelect = document.getElementById("seatsaero-cabin");
const seatsaeroRoundTripCheckbox = document.getElementById("seatsaero-round-trip");
const seatsaeroConnectionsCheckbox = document.getElementById("seatsaero-connections");
const seatsaeroCarrierSelect = document.getElementById("seatsaero-carrier");
const seatsaeroCeilingInput = document.getElementById("seatsaero-ceiling");
const seatsaeroMaxAgeSelect = document.getElementById("seatsaero-max-age");
const seatsaeroProgramList = document.getElementById("seatsaero-program-list");
const seatsaeroNotice = document.getElementById("seatsaero-notice");
const seatsaeroQueue = document.getElementById("seatsaero-queue");

const latamForm = document.getElementById("latam-search-form");
const latamOriginInput = document.getElementById("latam-origin");
const latamDestinationInput = document.getElementById("latam-destination");
const latamCeilingInput = document.getElementById("latam-ceiling");
const latamLowestFareCheckbox = document.getElementById("latam-lowest-fare");
const latamConfirmMilesCheckbox = document.getElementById("latam-confirm-miles");
const latamModeButtons = document.querySelectorAll("#panel-latam .panel-subtabs .subtab-button");
const latamPairsForm = document.getElementById("latam-pairs-form");
const latamPairsOriginInput = document.getElementById("latam-pairs-origin");
const latamPairsDestinationInput = document.getElementById("latam-pairs-destination");
const latamPairsCabinSelect = document.getElementById("latam-pairs-cabin");
const latamPairsOutboundInput = document.getElementById("latam-pairs-outbound");
const latamPairsReturnInput = document.getElementById("latam-pairs-return");
const latamGoogleForm = document.getElementById("latam-google-form");
const latamGoogleOriginInput = document.getElementById("latam-google-origin");
const latamGoogleDestinationInput = document.getElementById("latam-google-destination");
const latamGoogleCabinSelect = document.getElementById("latam-google-cabin");
const latamGoogleStayInput = document.getElementById("latam-google-stay");
const latamGoogleBandInput = document.getElementById("latam-google-band");
const latamNotice = document.getElementById("latam-notice");
const latamQueue = document.getElementById("latam-queue");
const latamPairsQueue = document.getElementById("latam-pairs-queue");
const latamGoogleQueue = document.getElementById("latam-google-queue");

const jobTemplate = document.getElementById("job-template");
const tabButtons = document.querySelectorAll(".tab-button");
const panels = {
  tap: document.getElementById("panel-tap"),
  seatspy: document.getElementById("panel-seatspy"),
  aa: document.getElementById("panel-aa"),
  iberia: document.getElementById("panel-iberia"),
  smiles: document.getElementById("panel-smiles"),
  qatar: document.getElementById("panel-qatar"),
  seatsaero: document.getElementById("panel-seatsaero"),
  latam: document.getElementById("panel-latam"),
  queue: document.getElementById("panel-queue"),
  history: document.getElementById("panel-history"),
  resend: document.getElementById("panel-resend"),
};
const historyList = document.getElementById("history-list");
const historyEmpty = document.getElementById("history-empty");
const historyTop = document.getElementById("history-top");
const historySummary = document.getElementById("history-summary");
const historyNotice = document.getElementById("history-notice");

const MONTHS_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const TOLERANCE_DAYS = 5;
const TOLERANCE_MS = TOLERANCE_DAYS * 24 * 60 * 60 * 1000;

const PROGRAM_LABELS = {
  tap: "TAP",
  "tap-miles": "TAP (site Miles&Go)",
  "tap-calendar": "TAP (Panorama)",
  "tap-showcase": "Vitrine TAP",
  "latam-pairs": "LATAM (datas)",
  "google-latam": "LATAM (Google Flights)",
  AA: "American Airlines",
  LATAM: "LATAM",
  SMILES: "Smiles",
  // `IB` is Iberia seen through SeatSpy; `IBERIA` is the direct search on its own
  // site. They are different sources and the history must tell them apart.
  IBERIA: "Iberia (Avios)",
  QATAR: "Qatar (Avios)",
  SEATSAERO: "Seats Aero",
  AF: "Air France",
  B6: "JetBlue",
  BA: "British Airways",
  CX: "Cathay Pacific",
  EY: "Etihad Airways",
  IB: "Iberia",
  KLM: "KLM",
  QF: "Qantas Airways",
  VIR: "Virgin Atlantic",
};

const AA_CABIN_LABELS = { economy: "Econômica", premium: "Premium Economy", business: "Executiva", first: "Primeira Classe" };
const AA_CABIN_CLASSES = { economy: "cabin-economy", premium: "cabin-premium", business: "cabin-business", first: "cabin-first" };

function markSelectedTab(buttons, selected) {
  for (const button of buttons) {
    const isSelected = button === selected;
    button.classList.toggle("active", isSelected);
    button.setAttribute("aria-selected", String(isSelected));
    button.tabIndex = isSelected ? 0 : -1;
  }
}

// Arrow keys move between tabs and Tab leaves the list, the keyboard pattern
// screen readers announce for role="tablist".
function onTabListKeydown(event, buttons, select) {
  const list = [...buttons].filter((button) => !button.disabled);
  const index = list.indexOf(event.currentTarget);
  const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: list.length - 1 }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const next = list[(target + list.length) % list.length];
  select(next);
  next.focus();
}

// Tabs only toggle hidden: nothing is destroyed or recreated, so running search
// cards in one tab keep going and stay visible when you come back.
function selectTab(button) {
  if (button.disabled) return;
  markSelectedTab(tabButtons, button);
  const tab = button.dataset.tab;
  for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== tab;
  if (tab === "history") renderHistory();
  if (tab === "queue") renderQueue();
  if (tab === "resend") renderResend();
  window.history.replaceState(null, "", `#${tab}`);
}

tabButtons.forEach((button) => {
  button.addEventListener("click", () => selectTab(button));
  button.addEventListener("keydown", (event) => onTabListKeydown(event, tabButtons, selectTab));
});

function activateTab(tab) {
  selectTab(document.querySelector(`.tab-button[data-tab="${tab}"]`));
}

// The history used to live under another key with Portuguese fields. It is
// moved once, then the old key goes away so clearing the history cannot bring it back.
// The history is the server's: every search anyone ran, kept in its database.
const PROGRAM_BY_SOURCE = { tap: "tap", "tap-miles": "tap-miles", "tap-calendar": "tap-calendar", "tap-showcase": "tap-showcase", "latam-pairs": "latam-pairs", "google-latam": "google-latam", aa: "AA", latam: "LATAM", smiles: "SMILES", iberia: "IBERIA", qatar: "QATAR", seatsaero: "SEATSAERO" };
// Failed and cancelled searches stay on the server, but nobody has dates from them.
const LISTED_STATUSES = new Set(["queued", "running", "done", "partial"]);
let currentUser = null;

function historyItemFrom(row) {
  return {
    id: row.id,
    program: row.source === "seatspy" ? row.request.airline : PROGRAM_BY_SOURCE[row.source] || row.source,
    origin: row.origin,
    destination: row.destination,
    roundTrip: row.source === "latam" || row.source === "latam-pairs" || row.source === "google-latam" || (row.source === "seatspy" && row.request.roundTrip === true),
    cabin: row.request.cabin,
    passengers: row.request.passengers,
    request: row.request,
    user: row.user,
    status: row.status,
    timestamp: Date.parse(row.createdAt),
    groupId: row.groupId,
    groupLeg: row.groupLeg,
  };
}

async function loadHistory() {
  const response = await apiFetch("/api/history?limit=200");
  const body = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body)) {
    throw new Error(body?.error || "Não foi possível carregar o histórico do servidor.");
  }
  return body.filter((row) => LISTED_STATUSES.has(row.status)).map(historyItemFrom);
}

// A round-trip entry covers both directions of the route.
function latestSearchOf(history, origin, destination, program) {
  const sameRoute = history.filter(
    (item) =>
      item.program === program &&
      ((item.origin === origin && item.destination === destination) ||
        (item.roundTrip && item.origin === destination && item.destination === origin)),
  );
  if (sameRoute.length === 0) return null;
  return sameRoute.reduce((newest, item) => (item.timestamp > newest.timestamp ? item : newest));
}

function whoSearched(item) {
  if (!item.user) return "";
  return item.user === currentUser ? "você" : item.user;
}

// Facts sit side by side with space between them instead of " · " joins.
function setFacts(element, facts) {
  element.classList.add("facts");
  element.replaceChildren(
    ...facts.filter(Boolean).map((fact) => {
      const span = document.createElement("span");
      if (typeof fact === "string") {
        span.textContent = fact;
      } else {
        span.textContent = fact.text;
        span.className = fact.className;
      }
      return span;
    }),
  );
}

function plural(count, one, other) {
  return `${count} ${count === 1 ? one : other}`;
}

const reaisFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 0 });
const reaisCentsFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integerFormat = new Intl.NumberFormat("pt-BR");
// Search dates are calendar days ("2026-11-08"); read in UTC they never shift a day.
const shortDateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
const fullDateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const formatShortDate = (isoDate) => shortDateFormat.format(new Date(`${isoDate}T00:00:00Z`));
const formatFullDate = (isoDate) => fullDateFormat.format(new Date(`${isoDate}T00:00:00Z`));

function formatDateTime(timestamp) {
  const date = new Date(timestamp);
  const day = date.toLocaleDateString("pt-BR");
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${day} às ${time}`;
}

function formatRelativeTime(timestamp) {
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "há 1 dia";
  return `há ${days} dias`;
}

// "2026-07-17" in the local time zone, to group searches by day.
function dayKey(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dayLabel(timestamp) {
  const key = dayKey(timestamp);
  if (key === dayKey(Date.now())) return "Hoje";
  if (key === dayKey(Date.now() - 24 * 60 * 60 * 1000)) return "Ontem";
  const text = new Date(timestamp).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Fills the right tab's form with the history route and switches to it.
function repeatSearch(item) {
  if (item.program === "google-latam") {
    latamGoogleOriginInput.value = item.origin;
    latamGoogleDestinationInput.value = item.destination;
    activateTab("latam");
    selectLatamMode(latamModeButtons[2]);
    latamGoogleOriginInput.focus();
  } else if (item.program === "latam-pairs") {
    latamPairsOriginInput.value = item.origin;
    latamPairsDestinationInput.value = item.destination;
    activateTab("latam");
    selectLatamMode(latamModeButtons[1]);
    latamPairsOutboundInput.focus();
  } else if (item.program === "tap-showcase") {
    activateTab("tap");
    selectTapMode(tapModeButtons[0]);
    tapShowcaseButton.focus();
  } else if (item.program === "tap-calendar") {
    tapCalendarOriginInput.value = item.origin;
    tapCalendarDestinationInput.value = item.destination;
    tapCalendarRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("tap");
    selectTapMode(tapModeButtons[0]);
    tapCalendarOriginInput.focus();
  } else if (item.program === "tap" || item.program === "tap-miles") {
    tapOriginInput.value = item.origin;
    tapDestinationInput.value = item.destination;
    tapRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("tap");
    selectTapMode(tapModeButtons[1]);
    tapOriginInput.focus();
  } else if (item.program === "SMILES") {
    smilesOriginInput.value = item.origin;
    smilesDestinationInput.value = item.destination;
    smilesRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("smiles");
    smilesOriginInput.focus();
  } else if (item.program === "QATAR") {
    qatarOriginInput.value = item.origin;
    qatarDestinationInput.value = item.destination;
    qatarRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("qatar");
    qatarOriginInput.focus();
  } else if (item.program === "AA") {
    aaOriginInput.value = item.origin;
    aaDestinationInput.value = item.destination;
    if (item.cabin) aaCabinSelect.value = item.cabin;
    // Older entries lack the field; without the default the select would be blank.
    aaPassengersSelect.value = String(item.passengers || 1);
    aaRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("aa");
    aaOriginInput.focus();
  } else if (item.program === "LATAM") {
    latamOriginInput.value = item.origin;
    latamDestinationInput.value = item.destination;
    activateTab("latam");
    latamOriginInput.focus();
  } else if (item.program === "IBERIA" && document.getElementById("tab-iberia").disabled) {
    showNotice(historyNotice, "A busca direta na Iberia ainda não está disponível.");
  } else if (item.program === "IBERIA") {
    iberiaOriginInput.value = item.origin;
    iberiaDestinationInput.value = item.destination;
    iberiaRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("iberia");
    iberiaOriginInput.focus();
  } else if (item.program === "SEATSAERO") {
    prefillSeatsAero({ ...item.request, roundTrip: item.roundTrip });
  } else if ([...seatspyProgramSelect.options].some((option) => option.value === item.program)) {
    seatspyProgramSelect.value = item.program;
    seatspyOriginInput.value = item.origin;
    seatspyDestinationInput.value = item.destination;
    seatspyRoundTripCheckbox.checked = Boolean(item.roundTrip);
    activateTab("seatspy");
    updateSeatspyHints();
    seatspyOriginInput.focus();
  } else {
    showNotice(historyNotice, `Não há aba para repetir buscas do programa "${item.program}". Preencha a busca na aba do programa.`);
  }
}

// The server keeps each leg apart (A→B and B→A). Those pairs (same program,
// opposite directions, up to 3h apart) show as one ⇄ entry, with the outbound's
// direction and the time the return started.
// The pair shows whatever still needs attention first.
function pairStatus(a, b) {
  return ["running", "queued", "partial", "done"].find((status) => a.status === status || b.status === status);
}

function groupForDisplay(history) {
  const PAIR_WINDOW_MS = 3 * 60 * 60 * 1000;
  const used = new Set();
  const display = [];

  for (let i = 0; i < history.length; i++) {
    if (used.has(i)) continue;
    const item = history[i];

    // Legs that know their card pair exactly; the rest fall back to route and time.
    if (item.groupId) {
      const j = history.findIndex((other, k) => k > i && !used.has(k) && other.groupId === item.groupId);
      if (j !== -1) {
        used.add(j);
        const outbound = item.groupLeg === 0 ? item : history[j];
        display.push({ ...outbound, roundTrip: true, timestamp: item.timestamp, status: pairStatus(item, history[j]) });
        continue;
      }
    }

    if (!item.roundTrip) {
      const j = history.findIndex(
        (other, k) =>
          k > i &&
          !used.has(k) &&
          !(item.groupId && other.groupId) &&
          !other.roundTrip &&
          other.program === item.program &&
          other.origin === item.destination &&
          other.destination === item.origin &&
          item.timestamp - other.timestamp < PAIR_WINDOW_MS,
      );
      if (j !== -1) {
        used.add(j);
        // The older entry of the pair is the outbound: it sets the direction shown.
        const outbound = history[j];
        display.push({ ...outbound, roundTrip: true, timestamp: item.timestamp });
        continue;
      }
    }
    display.push(item);
  }
  return display;
}

async function renderHistory() {
  clearNotice(historyNotice);
  let items;
  try {
    items = await loadHistory();
  } catch (err) {
    showNotice(historyNotice, err.message);
    return;
  }
  const history = groupForDisplay(items.sort((a, b) => b.timestamp - a.timestamp));
  historyList.innerHTML = "";
  historyEmpty.hidden = history.length > 0;
  historyTop.hidden = history.length === 0;

  if (history.length === 0) return;

  // Round-trip routes count once, whatever the direction.
  const uniqueRoutes = new Set(
    history.map((item) => {
      const route = item.roundTrip ? [item.origin, item.destination].sort().join("⇄") : `${item.origin}→${item.destination}`;
      return `${item.program}|${route}`;
    }),
  ).size;
  const withinTolerance = history.filter((item) => Date.now() - item.timestamp < TOLERANCE_MS).length;
  const people = new Set(history.map((item) => item.user).filter(Boolean)).size;
  setFacts(historySummary, [
    plural(history.length, "busca", "buscas"),
    people > 0 && plural(people, "pessoa", "pessoas"),
    plural(uniqueRoutes, "trecho diferente", "trechos diferentes"),
    `${withinTolerance} dentro da tolerância de ${TOLERANCE_DAYS} dias`,
    `última ${formatRelativeTime(history[0].timestamp)}`,
  ]);

  const groups = new Map();
  for (const item of history) {
    const key = dayKey(item.timestamp);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  for (const items of groups.values()) {
    const group = document.createElement("section");
    group.className = "day-group";

    const header = document.createElement("div");
    header.className = "day-header";

    const label = document.createElement("span");
    label.className = "day-label";
    label.textContent = dayLabel(items[0].timestamp);

    const subtitle = document.createElement("span");
    subtitle.className = "day-subtitle";
    setFacts(subtitle, [new Date(items[0].timestamp).toLocaleDateString("pt-BR"), plural(items.length, "busca", "buscas")]);

    header.append(label, subtitle);
    group.appendChild(header);

    for (const item of items) group.appendChild(createHistoryItem(item));
    historyList.appendChild(group);
  }
}

function historyCabins(item) {
  if (item.program === "tap" || item.program === "tap-miles" || item.program === "tap-calendar" || item.program === "tap-showcase") return [["Executiva", "cabin-business"], ["Econômica", "cabin-economy"]];
  if (item.program === "LATAM" || item.program === "IBERIA") return [["Econômica", "cabin-economy"]];
  if (item.program === "latam-pairs" || item.program === "google-latam") {
    return item.cabin === "Economy" ? [["Econômica", "cabin-economy"]] : [["Executiva", "cabin-business"]];
  }
  if (item.program === "SMILES") return [["Econômica", "cabin-economy"], ["Conforto", "cabin-premium"], ["Executiva", "cabin-business"]];
  if (item.program === "SEATSAERO") {
    const programs = item.request?.programs?.length ?? 0;
    const label = (SEATSAERO_CABIN_LABELS[item.cabin] || "Cabine n/d") + (item.request?.carrier ? `, ${item.request.carrier}` : "") + (item.request?.connections ? ", com conexão" : "");
    return [[label + (programs ? `, ${programs} ${programs === 1 ? "programa" : "programas"}` : ""), AA_CABIN_CLASSES[item.cabin] || "cabin-economy"]];
  }
  if (item.program === "AA") {
    // Passengers only show when more than one, to tell it apart from the regular entry of the same route.
    const label = (AA_CABIN_LABELS[item.cabin] || "Cabine n/d") + (item.passengers > 1 ? `, ${item.passengers} pax` : "");
    return [[label, AA_CABIN_CLASSES[item.cabin] || "cabin-economy"]];
  }
  return [["Econômica", "cabin-economy"], ["Premium", "cabin-premium"], ["Executiva", "cabin-business"], ["Primeira", "cabin-first"]];
}

const HISTORY_STATUS_LABELS = { queued: "Na fila", running: "Buscando", done: "Pronta", partial: "Parcial" };

function createHistoryItem(item) {
  const row = document.createElement("div");
  row.className = `history-item accent-${item.program} history-item-${item.status}`;

  const main = document.createElement("div");
  main.className = "history-item-main";

  const programTag = document.createElement("span");
  programTag.className = `program-tag tag-${item.program}`;
  programTag.textContent = PROGRAM_LABELS[item.program] || item.program;

  const route = document.createElement("span");
  route.className = "history-item-route";
  appendRoute(route, item.origin, item.destination, item.roundTrip);

  main.append(programTag, route);

  const who = whoSearched(item);
  if (who) {
    const user = document.createElement("span");
    user.className = "history-item-user";
    user.textContent = `por ${who}`;
    main.appendChild(user);
  }

  const cabins = document.createElement("div");
  cabins.className = "history-item-cabins";
  for (const [text, className] of historyCabins(item)) {
    const tag = document.createElement("span");
    tag.className = `history-item-cabin ${className}`;
    tag.textContent = text;
    cabins.appendChild(tag);
  }

  const right = document.createElement("div");
  right.className = "history-item-right";

  const time = document.createElement("span");
  time.className = "history-item-time";
  time.textContent = new Date(item.timestamp).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  const relative = document.createElement("span");
  relative.className = "history-item-relative";
  relative.textContent = formatRelativeTime(item.timestamp);

  const status = document.createElement("span");
  status.className = `history-item-status history-status-${item.status}`;
  status.textContent = HISTORY_STATUS_LABELS[item.status];

  right.append(status, time, relative);

  const spokenRoute = `${item.origin} para ${item.destination}${item.roundTrip ? ", ida e volta" : ""}`;
  const repeatButton = document.createElement("button");
  repeatButton.type = "button";
  repeatButton.className = "repeat-search-button";
  repeatButton.title = "Preencher a busca com esse trecho";
  repeatButton.setAttribute("aria-label", `Repetir a busca ${spokenRoute}`);
  repeatButton.innerHTML = ICONS.repeat;
  repeatButton.addEventListener("click", () => repeatSearch(item));

  // A fixed-width slot, so rows with and without "Abrir" keep the status column aligned.
  const actions = document.createElement("div");
  actions.className = "history-item-actions";
  if (item.groupId && (item.status === "done" || item.status === "partial")) {
    const openButton = document.createElement("button");
    openButton.type = "button";
    openButton.className = "action-button open-result-button";
    openButton.textContent = "Abrir";
    openButton.setAttribute("aria-label", `Abrir o resultado de ${spokenRoute}`);
    openButton.addEventListener("click", () => openFromHistory(item, openButton));
    actions.append(openButton);
  }
  actions.append(repeatButton);
  row.append(main, cabins, right, actions);
  return row;
}

const TAB_BY_SOURCE = { tap: "tap", "tap-miles": "tap", "tap-calendar": "tap", "tap-showcase": "tap", "latam-pairs": "latam", "google-latam": "latam", seatspy: "seatspy", aa: "aa", latam: "latam", smiles: "smiles", iberia: "iberia", qatar: "qatar", seatsaero: "seatsaero" };

// Rebuilds the whole card from what the server saved: same dates, copy and alert
// buttons, no new search and no credit spent.
async function openFromHistory(item, button, noticeEl = historyNotice) {
  clearNotice(noticeEl);
  if (button) button.disabled = true;
  try {
    const response = await apiFetch(`/api/history/groups/${encodeURIComponent(item.groupId)}`);
    const card = await response.json().catch(() => null);
    if (!response.ok || !card) throw new Error(card?.error || "Falha ao abrir a busca.");
    card.args = upgradedArgs(card.source, card.args);
    if (!RESUME_BY_SOURCE[card.source] || card.args.length !== ARG_COUNT_BY_SOURCE[card.source]) {
      throw new Error("Busca salva em formato não suportado por esta versão.");
    }
    if (card.legs.every((leg) => !leg.result)) {
      throw new Error("Resultado indisponível no servidor. Use o botão de repetir para buscar novamente.");
    }
    const tab = TAB_BY_SOURCE[card.source];
    if (document.getElementById(`tab-${tab}`).disabled) throw new Error("Aba do programa indisponível.");

    const session = newSession(card.source, card.args);
    session.viewing = { by: card.user, at: Date.parse(card.createdAt) };
    for (const leg of card.legs) {
      session.record.steps[leg.leg] = leg.result
        ? { result: { ...resultFromEvent(leg.result), searchId: leg.id } }
        : { error: leg.error || "Etapa da busca não concluída." };
    }
    RESUME_BY_SOURCE[card.source](...card.args, session);
    showSourceTab(card.source);
    panels[tab].querySelector(".search-queue:not([hidden]) .search-job")?.scrollIntoView({ block: "start" });
  } catch (err) {
    showNotice(noticeEl, err.message);
  } finally {
    if (button) button.disabled = false;
  }
}

const announcer = document.getElementById("announcer");

// A notice that was display:none when its text changed is not read by screen
// readers, so messages also go through this live region, which never hides.
function announce(message) {
  announcer.textContent = "";
  setTimeout(() => (announcer.textContent = message), 50);
}

const UNDO_MS = 6000;
const toastEl = document.getElementById("toast");
const toastTextEl = toastEl.querySelector(".toast-text");
const toastUndoButton = toastEl.querySelector(".toast-undo");
let pendingRemoval = null;

// Removing only becomes final when the toast expires, so a click on the wrong
// Remover can be taken back. A new removal finalizes the previous one first.
function removeWithUndo({ kind, message, element, returnFocusTo, commit }) {
  finishPendingRemoval();
  // The focused button disappears with its element; a keyboard user would be
  // dropped at the top of the page, so focus waits on Desfazer instead.
  const focusWasInside = element.contains(document.activeElement);
  element.hidden = true;
  pendingRemoval = {
    kind,
    element,
    returnFocusTo,
    commit,
    panel: element.closest('[role="tabpanel"]'),
    timer: setTimeout(finishPendingRemoval, UNDO_MS),
  };
  toastTextEl.textContent = message;
  toastEl.hidden = false;
  if (focusWasInside) toastUndoButton.focus();
  announce(`${message}. Use Desfazer para restaurar.`);
}

function finishPendingRemoval() {
  if (!pendingRemoval) return;
  const { commit, timer, panel } = pendingRemoval;
  pendingRemoval = null;
  clearTimeout(timer);
  const undoHadFocus = toastEl.contains(document.activeElement);
  toastEl.hidden = true;
  commit();
  if (undoHadFocus) panel?.focus();
}

toastUndoButton.addEventListener("click", () => {
  if (!pendingRemoval) return;
  const { element, returnFocusTo, timer } = pendingRemoval;
  pendingRemoval = null;
  clearTimeout(timer);
  toastEl.hidden = true;
  element.hidden = false;
  returnFocusTo.focus();
});

window.addEventListener("pagehide", finishPendingRemoval);

function showNotice(noticeEl, message) {
  noticeEl.textContent = message;
  noticeEl.hidden = false;
  announce(message);
}

function clearNotice(noticeEl) {
  noticeEl.hidden = true;
  noticeEl.textContent = "";
}

function updateBar(barEl, fraction) {
  barEl.style.transform = `scaleX(${Math.min(Math.max(fraction, 0), 1)})`;
}

let cardCount = 0;

// Every search gets its own card, so several run in parallel without one
// disturbing another's progress or result.
// `title` names the program; `detail` (cabin, passengers) only when it tells
// two cards of the same route apart.
function createJobCard(queueEl, { program, detail, origin, destination, roundTrip }) {
  const fragment = jobTemplate.content.cloneNode(true);
  const root = fragment.querySelector(".search-job");

  const card = {
    root,
    spokenTitle: `${program}${detail ? ` (${detail})` : ""}, ${origin} para ${destination}${roundTrip ? ", ida e volta" : ""}`,
    statusEl: root.querySelector(".job-status"),
    progressEl: root.querySelector(".progress"),
    progressLabelEl: root.querySelector(".progress-label"),
    progressWindowEl: root.querySelector(".progress-window"),
    barEl: root.querySelector(".bar-fill"),
    noticeEl: root.querySelector(".notice"),
    ceilingsEl: root.querySelector(".job-ceilings"),
    subtabsEl: root.querySelector(".subtabs"),
    subtabButtons: root.querySelectorAll(".subtab-button"),
    resultEl: root.querySelector(".result"),
    upgradeSubpanelEl: root.querySelector(".upgrade-subpanel"),
    upgradeListEl: root.querySelector(".upgrade-list"),
    upgradeEmptyEl: root.querySelector(".upgrade-empty"),
    actionsEl: root.querySelector(".job-actions"),
    copyOutboundButton: root.querySelector(".copy-outbound-button"),
    copyReturnButton: root.querySelector(".copy-return-button"),
    minimizeButton: root.querySelector(".minimize-button"),
    stopButton: root.querySelector(".stop-search-button"),
    removeButton: root.querySelector(".remove-button"),
    upgradeLegs: [],
    // Dates per leg in arrival order (outbound first), for the header's copy buttons.
    copyLegs: [],
  };

  root.querySelector(".job-program-name").textContent = program;
  const detailEl = root.querySelector(".job-detail");
  detailEl.textContent = detail || "";
  detailEl.hidden = !detail;
  appendRoute(root.querySelector(".job-route"), origin, destination, roundTrip);

  const cardId = `card-${++cardCount}`;
  const [datesTab, upgradeTab] = card.subtabButtons;
  datesTab.id = `${cardId}-dates-tab`;
  upgradeTab.id = `${cardId}-upgrade-tab`;
  card.resultEl.id = `${cardId}-dates`;
  card.upgradeSubpanelEl.id = `${cardId}-upgrade`;
  datesTab.setAttribute("aria-controls", card.resultEl.id);
  upgradeTab.setAttribute("aria-controls", card.upgradeSubpanelEl.id);
  card.resultEl.setAttribute("aria-labelledby", datesTab.id);
  card.upgradeSubpanelEl.setAttribute("aria-labelledby", upgradeTab.id);

  const selectSubtab = (button) => {
    markSelectedTab(card.subtabButtons, button);
    const subtab = button.dataset.subtab;
    card.resultEl.hidden = subtab !== "dates";
    card.upgradeSubpanelEl.hidden = subtab !== "upgrade";
    if (subtab === "upgrade") renderUpgrade(card);
  };
  card.subtabButtons.forEach((button) => {
    button.addEventListener("click", () => selectSubtab(button));
    button.addEventListener("keydown", (event) => onTabListKeydown(event, card.subtabButtons, selectSubtab));
  });

  card.setStatus = (text, className) => {
    card.statusEl.textContent = text;
    card.statusEl.className = `job-status ${className}`;
    // A shared job is someone else's search too: stopping it would stop theirs.
    const finished = className === "status-done" || className === "status-partial" || className === "status-error";
    card.stopButton.hidden = card.sharedJob || finished;
    // A search ending in error never reaches updateCardActions: without this the
    // card is a dead block with no Remove or Minimize until a reload.
    if (className === "status-error") card.actionsEl.hidden = false;
    // Cards restored on page load would read out a burst of "Pronto".
    if (!card.restored && finished) {
      announce(`${card.spokenTitle}: ${text}`);
    }
  };

  card.copyOutboundButton.addEventListener("click", () => copyLeg(card, 0, card.copyOutboundButton, "Copiar ida"));
  card.copyReturnButton.addEventListener("click", () => copyLeg(card, 1, card.copyReturnButton, "Copiar volta"));
  // An alert generated before the edit still shows the old dates; it must not
  // look like the one to forward.
  root.addEventListener("alert-dates-changed", () => markAlertsOutdated(card));

  card.minimized = false;
  // Only TAP cards have the Upgrade tab; on the others, expanding must not reveal an empty tab bar.
  card.hasSubtabs = false;
  card.setMinimized = (minimized) => {
    card.minimized = minimized;
    const activeSubtab = root.querySelector(".subtab-button.active")?.dataset.subtab || "dates";
    card.resultEl.hidden = minimized || activeSubtab !== "dates";
    card.upgradeSubpanelEl.hidden = minimized || activeSubtab !== "upgrade";
    card.subtabsEl.hidden = minimized || !card.hasSubtabs;
    card.minimizeButton.textContent = minimized ? "Expandir" : "Minimizar";
  };
  card.minimizeButton.addEventListener("click", () => card.setMinimized(!card.minimized));

  // Stop ends the search at once: the server closes the card and the browser
  // window that search was using, and only that one.
  card.stopButton.addEventListener("click", async () => {
    const jobId = root.dataset.jobId;
    card.stopButton.disabled = true;
    if (!jobId) {
      root.remove();
      return;
    }
    try {
      const response = await apiFetch(`/api/searches/${jobId}/cancel`, { method: "POST" });
      if (!response.ok && response.status !== 409) {
        throw new Error((await response.json().catch(() => ({}))).error || "Falha ao parar.");
      }
    } catch (err) {
      card.stopButton.disabled = false;
      showNotice(card.noticeEl, err.message || "Falha ao parar a busca.");
    }
  });

  // Remove takes the card off the screen AND out of storage; otherwise it would
  // come back on the next reload, which is exactly what persistence does.
  card.removeButton.addEventListener("click", () =>
    removeWithUndo({
      kind: "search",
      message: `Busca ${card.spokenTitle} removida`,
      element: root,
      returnFocusTo: card.removeButton,
      commit: () => {
        const id = root.dataset.searchId;
        if (id) saveSearches(loadSearches().filter((search) => search.id !== id));
        root.remove();
      },
    }),
  );

  queueEl.prepend(root);
  return card;
}

// `sections` is always [{ label, days, text }], the shape every source ends up in.
function recordLegForCopy(card, sections) {
  card.copyLegs.push(sections.filter((section) => section && section.days?.length > 0));
}

// "Mmm YYYY: DD, DD", what the alert generator expects pasted in its date
// fields. With more than one cabin each block is labeled so they never mix.
function legText(sections) {
  const kept = (sections || []).map(keptSection).filter(hasDays);
  if (kept.length === 0) return "";
  if (kept.length === 1) return kept[0].text;
  return kept.map((section) => `${section.label}\n${section.text}`).join("\n\n");
}

// Keyed by the `days` array, not the section: AA renders a spread copy
// ({ ...section, colorClass }) but hands the original to the alert, and both
// share the same array.
const excludedDates = new WeakMap();
// Seat counts typed in the date editor, by date, keyed the same way.
const editedSeats = new WeakMap();
const MAX_EDITED_SEATS = 9;

// Also keyed by `days`. SeatSpy always searches with seats and the card takes
// them out on screen: toggling them used to repeat the search, and SeatSpy
// answers a repeat minutes later with nothing.
const seatsHidden = new WeakSet();

function svgIcon(paths, { filled = false } = {}) {
  const paint = filled ? 'fill="currentColor" stroke="none"' : 'fill="none" stroke="currentColor"';
  return (
    `<svg class="icon" viewBox="0 0 24 24" width="16" height="16" ${paint} stroke-width="2" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`
  );
}

const ICONS = {
  pencil: svgIcon('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'),
  repeat: svgIcon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  close: svgIcon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  megaphone: svgIcon('<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>'),
  check: svgIcon('<path d="M20 6 9 17l-5-5"/>'),
  sheet: svgIcon('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>'),
  file: svgIcon('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>'),
  oneWay: svgIcon('<path d="M4 12h16"/><path d="m14 6 6 6-6 6"/>'),
  roundTrip: svgIcon('<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>'),
};

// The arrow is drawn, so screen readers get the words it stands for instead.
function appendRoute(target, origin, destination, roundTrip) {
  const from = document.createElement("strong");
  from.textContent = origin;
  const arrow = document.createElement("span");
  arrow.className = "route-arrow";
  arrow.title = roundTrip ? "Ida e volta" : "Somente ida";
  arrow.innerHTML = roundTrip ? ICONS.roundTrip : ICONS.oneWay;
  const spokenArrow = document.createElement("span");
  spokenArrow.className = "visually-hidden";
  spokenArrow.textContent = " para ";
  arrow.append(spokenArrow);
  const to = document.createElement("strong");
  to.textContent = destination;
  target.append(from, arrow, to);
  if (roundTrip) {
    const spokenRoundTrip = document.createElement("span");
    spokenRoundTrip.className = "visually-hidden";
    spokenRoundTrip.textContent = ", ida e volta";
    target.append(spokenRoundTrip);
  }
}

// One ⇄ button between Origem and Destino in every form that has the pair.
// Events go out as if typed, so whatever listens to the fields (airport lists,
// validation) sees the swap.
function addRouteSwapButtons() {
  for (const origin of document.querySelectorAll('input[id$="-origin"]')) {
    const destination = document.getElementById(origin.id.replace(/-origin$/, "-destination"));
    const originField = origin.closest(".field");
    if (!destination || !originField) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button swap-route-button";
    button.title = "Inverter origem e destino";
    button.setAttribute("aria-label", "Inverter origem e destino");
    button.innerHTML = ICONS.roundTrip;
    button.addEventListener("click", () => {
      [origin.value, destination.value] = [destination.value, origin.value];
      for (const input of [origin, destination]) {
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    originField.after(button);
  }
}
addRouteSwapButtons();

function setIconLabel(element, iconName, text) {
  element.innerHTML = ICONS[iconName];
  element.append(text);
}

function setAlertButtonState(button, cabinClass, state) {
  if (state === "busy") {
    button.textContent = "Gerando…";
  } else if (state === "done") {
    setIconLabel(button, "check", cabinClass);
    button.title = "Alerta gerado";
  } else {
    setIconLabel(button, "megaphone", cabinClass);
    button.removeAttribute("title");
  }
}

function excludedOf(section) {
  return (section && excludedDates.get(section.days)) || new Set();
}

// Same output as formatDatesByMonth on the server, seats suffix included.
function daysText(days) {
  return groupByMonth(days)
    .map((group) => `${group.title}: ${group.items.map(dayToken).join(", ")}`)
    .join("\n");
}

function dayToken(day) {
  const dayOfMonth = day.date.split("-")[2];
  return day.seats > 0 ? `${dayOfMonth} (${day.seats})` : dayOfMonth;
}

// Editing rebuilds the text on the front; if the rebuild does not reproduce the
// server's text, an edited alert would go out in a different format.
function showChipSeats(seatsEl, seats, foundSeats) {
  seatsEl.textContent = seats;
  const edited = seats !== foundSeats;
  seatsEl.classList.toggle("date-chip-seats-edited", edited);
  seatsEl.title = edited ? `${plural(seats, "vaga", "vagas")}, editado (a busca trouxe ${foundSeats})` : plural(seats, "vaga", "vagas");
}

function canEditDates(section) {
  return daysText(section.days) === section.text;
}

function shownDays(section) {
  return seatsHidden.has(section.days) ? section.days.map(({ seats: _seats, ...day }) => day) : section.days;
}

function seatsEditedIn(section) {
  return (section && editedSeats.get(section.days)) || new Map();
}

// What the alert and the copy buttons use: the section minus the days taken out
// on screen, with the seats typed in the editor, or none when the card hides
// them. With nothing changed it is the server's object, text untouched.
function keptSection(section) {
  const excluded = excludedOf(section);
  const seats = seatsEditedIn(section);
  const hidden = Boolean(section && seatsHidden.has(section.days));
  if (excluded.size === 0 && seats.size === 0 && !hidden) return section;
  const days = shownDays(section)
    .filter((day) => !excluded.has(day.date))
    .map((day) => (!hidden && seats.has(day.date) ? { ...day, seats: seats.get(day.date) } : day));
  const values = days.map((day) => day.valueK).filter((value) => value != null);
  return {
    ...section,
    days,
    text: daysText(days),
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
  };
}

// The clipboard refuses outside a secure context or without focus; saying
// "Copiado!" then sent an empty paste to the group.
async function copyToClipboard(button, text, idleLabel) {
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch (err) {
    console.error("Falha ao copiar:", err);
  }
  button.textContent = copied ? "Copiado!" : "Não foi possível copiar";
  announce(copied ? "Copiado" : "Não foi possível copiar");
  setTimeout(() => (button.textContent = idleLabel), copied ? 1500 : 4000);
}

function copyLeg(card, index, button, originalLabel) {
  const text = legText(card.copyLegs[index]);
  if (!text) return;
  copyToClipboard(button, text, originalLabel);
}

function updateCardActions(card) {
  card.actionsEl.hidden = false;
  card.copyOutboundButton.hidden = !legText(card.copyLegs[0]);
  card.copyReturnButton.hidden = !legText(card.copyLegs[1]);
}

// Searches survive a reload. The server keeps each job in memory and the events
// endpoint replays the current state, "done" included, so the front only has to
// remember WHICH searches it started: the source, the original arguments and
// the steps (one leg = one step = one server job). A finished step also keeps
// its result, so a completed search comes back even if the server restarted.
const SEARCHES_KEY = "awardtool.searches.v2";
const LEGACY_SEARCHES_KEY = "botEmissoes.buscas.v1";
const MAX_SAVED_SEARCHES = 10;
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;
// localStorage usually stops at 5 MB; the cap keeps one huge search from breaking the others' saves.
const MAX_SEARCHES_BYTES = 1_500_000;

function loadSearches() {
  try {
    const cutoff = Date.now() - SEARCH_TTL_MS;
    return (JSON.parse(localStorage.getItem(SEARCHES_KEY)) || []).filter((search) => search.createdAt > cutoff);
  } catch {
    return [];
  }
}

function saveSearches(list) {
  // Drops the oldest until it fits. The search itself keeps working either way.
  let slice = list.slice(-MAX_SAVED_SEARCHES);
  while (slice.length > 0) {
    const text = JSON.stringify(slice);
    if (text.length <= MAX_SEARCHES_BYTES) {
      try {
        localStorage.setItem(SEARCHES_KEY, text);
        return;
      } catch {
        // Quota exceeded: try again with fewer.
      }
    }
    slice = slice.slice(1);
  }
  localStorage.removeItem(SEARCHES_KEY);
}

function persistSession(session) {
  // Someone else's card, or one opened from the history: restoring it as ours
  // would start its missing legs from here.
  if (session.spectating || session.viewing) return;
  const list = loadSearches().filter((search) => search.id !== session.record.id);
  list.push(session.record);
  saveSearches(list);
}

// Read before anything restores them, so the feed never shows this browser's own cards back as someone else's.
const ownGroupIds = new Set(loadSearches().map((search) => search.id));

// `args` must be serializable: it is what rebuilds the search later.
// The request body of every leg a card sends, from the card's arguments: the
// one place both "Buscar" and the queue take them from, so a queued search is
// the very search the button would run (same identity, same group arguments).
function withReturn(body, roundTrip) {
  return roundTrip ? [body, { ...body, origin: body.destination, destination: body.origin }] : [body];
}

const LEG_BODIES_BY_SOURCE = {
  tap: ([origin, destination, roundTrip, ceilings]) => withReturn({ origin, destination, ceilings }, roundTrip),
  "tap-miles": ([origin, destination, roundTrip, ceilings, window]) => withReturn({ origin, destination, ceilings, ...window }, roundTrip),
  "tap-calendar": ([origin, destination, roundTrip, options]) => withReturn({ ...options, origin, destination }, roundTrip),
  "tap-showcase": ([options]) => [{ ...options, origin: "BR", destination: "EU" }],
  smiles: ([origin, destination, ceilings, roundTrip, period, guided]) => withReturn({ origin, destination, ceilings, period, ...(guided && { guided: true }) }, roundTrip),
  qatar: ([origin, destination, ceiling, roundTrip]) => withReturn({ origin, destination, ceiling }, roundTrip),
  iberia: ([origin, destination, ceiling, roundTrip, detailDays, maxStops, cabin]) =>
    withReturn({ origin, destination, ceiling, detailDays, maxStops, cabins: cabin ? [cabin] : [] }, roundTrip),
  seatsaero: ([origin, destination, options, roundTrip]) => withReturn({ ...options, origin, destination }, roundTrip),
  aa: ([origin, destination, cabin, maxStops, ceiling, roundTrip, passengers, countSeats]) =>
    withReturn({ origin, destination, cabin, maxStops, ceiling, passengers, countSeats }, roundTrip),
  // SeatSpy's ceilings are not among the card's arguments: they are read off the
  // form when the search starts or is queued, as before.
  seatspy: ([program, origin, destination, roundTrip, showSeats]) => [
    {
      airline: program,
      origin,
      destination,
      roundTrip,
      showSeats,
      ceilings: {
        economy: ceilingInMiles(seatspyEconomyCeilingInput),
        premium: ceilingInMiles(seatspyPremiumCeilingInput),
        business: ceilingInMiles(seatspyBusinessCeilingInput),
        first: ceilingInMiles(seatspyFirstCeilingInput),
      },
    },
  ],
  "google-latam": ([origin, destination, cabin, stayDays, bandPercent]) => [{ origin, destination, cabin, stayDays, bandPercent }],
  "latam-pairs": ([origin, destination, cabin, dates]) => [
    { origin, destination, cabin, outboundDates: dates.outbound, returnDates: dates.return },
  ],
  latam: ([origin, destination, ceilings, confirmMiles]) => [
    { origin, destination, ceilings, confirmMiles, outboundMarginReais: 100, returnMarginReais: 300 },
  ],
};

function newSession(source, args) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  ownGroupIds.add(id);
  return {
    record: { id, source, args, steps: [], createdAt: Date.now() },
    resuming: false,
    index: 0,
  };
}

// The argument order is the one each search started with, which is why `args` is kept as it came.
const RESUME_BY_SOURCE = {
  tap: (origin, destination, roundTrip, ceilings, session) => startTapSearch(origin, destination, roundTrip, ceilings, {}, session),
  "tap-miles": (...args) => startTapSearch(...args),
  "tap-calendar": (...args) => startTapCalendarSearch(...args),
  "tap-showcase": (...args) => startTapShowcase(...args),
  "latam-pairs": (...args) => startLatamPairsSearch(...args),
  "google-latam": (...args) => startGoogleLatamSearch(...args),
  seatspy: (...args) => startSeatspySearch(...args),
  smiles: (...args) => startSmilesSearch(...args),
  aa: (...args) => startAaSearch(...args),
  latam: (...args) => startLatamSearch(...args),
  iberia: (...args) => startIberiaSearch(...args),
  qatar: (...args) => startQatarSearch(...args),
  seatsaero: (...args) => startSeatsAeroSearch(...args),
};

async function restoreSearches() {
  // Saved results before the English API have another shape; they are only kept for 24h anyway.
  localStorage.removeItem(LEGACY_SEARCHES_KEY);
  const saved = loadSearches();
  if (saved.length === 0) return;

  const alive = [];
  for (const record of saved) {
    // A card saved by an older version has fewer arguments, and the session would
    // land in the slot of the one added since.
    record.args = upgradedArgs(record.source, record.args);
    if (!RESUME_BY_SOURCE[record.source] || record.args.length !== ARG_COUNT_BY_SOURCE[record.source]) continue;

    // A step is usable when its result is saved (no server needed) or its job
    // still exists there. If the server restarted mid-step there is nothing to
    // recover, and the whole search leaves instead of coming back broken.
    const steps = [];
    let intact = true;
    for (const step of record.steps) {
      if (step.result) {
        steps.push(step);
        continue;
      }
      const exists = await apiFetch(`/api/searches/${step.jobId}/state`)
        .then((response) => response.ok)
        .catch(() => false);
      if (!exists) {
        intact = false;
        break;
      }
      steps.push(step);
    }
    if (intact) alive.push({ ...record, steps });
  }

  saveSearches(alive);
  for (const record of alive) {
    RESUME_BY_SOURCE[record.source](...record.args, { record, resuming: true, index: 0 });
  }
}

// The server may stop and ask something (today: AwardTool returning window after
// window without flights, which is either a route without awards or a source
// that is down). The search waits for a click, so the question shows in the
// card instead of an alert that gets lost.
function showQuestion(card, jobId, { id, message }) {
  removeQuestion(card);

  const box = document.createElement("div");
  box.className = "question";

  const text = document.createElement("p");
  text.className = "question-text";
  text.textContent = message;

  // Answering someone else's question is deciding their search for them.
  if (card.spectator) {
    text.textContent = `${message}\n\nQuem fez a busca é quem responde.`;
    box.append(text);
    card.root.querySelector(".job-header").after(box);
    return;
  }

  const actions = document.createElement("div");
  actions.className = "question-actions";

  const answer = async (proceed, button) => {
    actions.querySelectorAll("button").forEach((other) => (other.disabled = true));
    button.textContent = "…";
    try {
      const response = await apiFetch(`/api/searches/${jobId}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, proceed }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Falha ao enviar a resposta.");
    } catch (err) {
      // Otherwise the card would go silent with both buttons locked.
      text.textContent = `${message}\n\n${err.message}`;
      actions.querySelectorAll("button").forEach((other) => (other.disabled = false));
      button.textContent = proceed ? "Continuar" : "Parar aqui";
    }
  };

  const continueButton = document.createElement("button");
  continueButton.type = "button";
  continueButton.className = "action-button continue-button";
  continueButton.textContent = "Continuar";
  continueButton.addEventListener("click", () => answer(true, continueButton));

  const stopButton = document.createElement("button");
  stopButton.type = "button";
  stopButton.className = "action-button stop-button";
  stopButton.textContent = "Parar aqui";
  stopButton.addEventListener("click", () => answer(false, stopButton));

  actions.append(continueButton, stopButton);
  box.append(text, actions);
  card.root.querySelector(".job-header").after(box);
}

function removeQuestion(card) {
  card.root.querySelector(":scope > .question")?.remove();
}

// Runs one step over SSE and resolves with its final result. Only this search's
// card is touched; cards running in parallel are unaffected.
// The result came from someone's recent identical search; one click runs the
// whole search again with data from now.
const REPEAT_WARNING_ARGS = {
  tap: ([origin, destination, roundTrip]) => ["tap", origin, destination, roundTrip],
  seatspy: ([program, origin, destination, roundTrip]) => [program, origin, destination, roundTrip],
};

function offerFreshSearch(card, session) {
  if (card.freshSearchButton) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "action-button fresh-search-button";
  button.textContent = "Buscar de novo";
  button.addEventListener("click", async () => {
    button.disabled = true;
    // The paid sources warn before repeating a recent search, here as on their forms.
    const warning = REPEAT_WARNING_ARGS[session.record.source]?.(session.record.args);
    if (warning && !(await repeatWarning(...warning))) {
      button.disabled = false;
      return;
    }
    const fresh = newSession(session.record.source, session.record.args);
    fresh.forceFresh = true;
    RESUME_BY_SOURCE[session.record.source](...session.record.args, fresh);
  });
  card.freshSearchButton = button;
  card.noticeEl.after(button);
}

// Someone else's search, followed live: it never sends a search of its own.
// Its legs come from the feed, and only whoever searched can stop it or answer.
const spectatedGroups = new Map();
// The originator's browser starts the next leg as soon as the previous one ends.
const SHARED_LEG_WAIT_MS = 2 * 60 * 1000;
// The session goes in right after these arguments; a different count would put it in the wrong one.
// AA searches saved before "Contar assentos" have seven arguments; they did not count seats.
// Smiles searches saved before the guided option have five; they swept the whole year.
function upgradedArgs(source, args) {
  if (source === "aa" && args.length === 7) return [...args, false];
  if (source === "smiles" && args.length === 5) return [...args, false];
  return args;
}

const ARG_COUNT_BY_SOURCE = { tap: 4, "tap-miles": 5, "tap-calendar": 4, "tap-showcase": 1, "latam-pairs": 4, "google-latam": 5, seatspy: 5, smiles: 6, aa: 8, latam: 4, iberia: 7, qatar: 4, seatsaero: 4 };

function followSharedGroup(group, fromSnapshot) {
  if (ownGroupIds.has(group.id)) return;
  const known = spectatedGroups.get(group.id);
  if (known) {
    addSharedLegs(known, group.legs);
    return;
  }
  group.args = upgradedArgs(group.source, group.args);
  if (!RESUME_BY_SOURCE[group.source] || group.args.length !== ARG_COUNT_BY_SOURCE[group.source]) return;
  const session = {
    record: { id: group.id, source: group.source, args: group.args, steps: [], createdAt: Date.now() },
    resuming: true,
    index: 0,
    spectating: { by: group.by, fromSnapshot, waiters: new Map() },
  };
  spectatedGroups.set(group.id, session);
  addSharedLegs(session, group.legs);
  RESUME_BY_SOURCE[group.source](...group.args, session);
}

function addSharedLegs(session, legs) {
  legs.forEach((jobId, leg) => {
    if (!jobId || session.record.steps[leg]) return;
    session.record.steps[leg] = { jobId };
    session.spectating.waiters.get(leg)?.(jobId);
    session.spectating.waiters.delete(leg);
  });
}

function nextSharedLeg(session, leg) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      session.spectating.waiters.delete(leg);
      reject(new Error("Próxima perna da busca não iniciada; a página de origem pode ter sido fechada. Confira no Histórico."));
    }, SHARED_LEG_WAIT_MS);
    session.spectating.waiters.set(leg, (jobId) => {
      clearTimeout(timer);
      resolve(jobId);
    });
  });
}

function markSpectatorCard(card, session) {
  if (card.spectator) return;
  card.spectator = true;
  card.sharedJob = true;
  card.stopButton.hidden = true;
  // A page opened mid-search would otherwise read out every colleague's search as it ends.
  card.restored = session.spectating.fromSnapshot;
  const { by } = session.spectating;
  const owner = document.createElement("span");
  owner.className = "job-owner";
  owner.textContent = by ? `por ${by === currentUser ? "você, em outra tela" : by}` : "de outra tela";
  card.root.querySelector(".job-title").after(owner);
  card.setMinimized(true);
}

function markHistoryCard(card, session) {
  if (card.fromHistory) return;
  card.fromHistory = true;
  card.restored = true;
  const { by, at } = session.viewing;
  const owner = document.createElement("span");
  owner.className = "job-owner";
  const whose = !by ? "busca" : by === currentUser ? "sua busca" : `busca de ${by}`;
  owner.textContent = `do histórico, ${whose} em ${formatDateTime(at)}`;
  card.root.querySelector(".job-title").after(owner);
  offerFreshSearch(card, session);
}

let historyRefresh = null;

function refreshVisibleHistory() {
  if (panels.history.hidden) return;
  clearTimeout(historyRefresh);
  historyRefresh = setTimeout(renderHistory, 500);
}

const connectionBanner = document.getElementById("connection-banner");
const connectionBannerText = connectionBanner.querySelector(".connection-banner-text");
const connectionBannerReload = connectionBanner.querySelector(".connection-banner-reload");
const UPDATING_MESSAGE = "Sem conexão com o servidor. Reconexão automática em andamento.";
// A blip shorter than this (a tunnel hiccup) does not deserve a banner.
const OFFLINE_BANNER_DELAY_MS = 2000;
const FEED_RETRY_MS = [2000, 4000, 8000, 15000];
let serverVersion = null;
let offlineTimer = null;

connectionBannerReload.addEventListener("click", () => location.reload());

function showConnectionBanner(text, { reload = false } = {}) {
  connectionBannerText.textContent = text;
  connectionBannerReload.hidden = !reload;
  connectionBanner.hidden = false;
}

function feedOffline() {
  if (offlineTimer || !connectionBannerReload.hidden) return;
  offlineTimer = setTimeout(() => showConnectionBanner(UPDATING_MESSAGE), OFFLINE_BANNER_DELAY_MS);
}

function feedOnline(version) {
  clearTimeout(offlineTimer);
  offlineTimer = null;
  // The page keeps running the app.js it loaded; after an update it must be reloaded.
  if (serverVersion && version && version !== serverVersion) {
    showConnectionBanner("Nova versão do bot disponível. Recarregue a página.", { reload: true });
    return;
  }
  serverVersion ??= version;
  if (connectionBannerReload.hidden) connectionBanner.hidden = true;
}

function openFeed(attempt = 0) {
  const feed = new EventSource("/api/feed");
  feed.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.type === "hello") {
      attempt = 0;
      feedOnline(event.version);
    } else if (event.type === "group") followSharedGroup(event.group, event.snapshot === true);
    else if (event.type === "history") refreshVisibleHistory();
    else if (event.type === "queue") refreshQueue();
  };
  feed.onerror = () => {
    feedOffline();
    // The browser retries a dropped connection by itself, but gives up for good on
    // an HTTP error, which is what the tunnel answers while the server restarts.
    if (feed.readyState !== EventSource.CLOSED) return;
    feed.close();
    setTimeout(() => openFeed(attempt + 1), FEED_RETRY_MS[Math.min(attempt, FEED_RETRY_MS.length - 1)]);
  };
}

// The same shape whether the result just arrived or comes back from the history.
function resultFromEvent(event) {
  return {
    result: event.legs || event.section || event.report,
    spreadsheetUrl: event.spreadsheetUrl,
    localFile: event.localFile,
    partialNotice: event.partialNotice,
    appliedCeilings: event.appliedCeilings,
    confirmation: event.confirmation,
    stoppedByUser: event.stoppedByUser,
    filters: event.filters,
    google: event.google,
    upgrade: event.upgrade,
    coverage: event.coverage,
    notices: event.notices,
  };
}

const RECONNECT_MS = 3000;
const SEARCH_NOT_STARTED_MESSAGE =
  "Servidor sem resposta. Busca não iniciada. Tente novamente em alguns segundos.";

// An incomplete result says so on its badge too, not only in the notice below it.
function markFinished(card, partialNotices) {
  const partial = partialNotices.some(Boolean);
  card.setStatus(partial ? "Parcial" : "Pronto", partial ? "status-partial" : "status-done");
}

function runOnServer(card, body, progressLabel, session) {
  return new Promise(async (resolve, reject) => {
    card.progressLabelEl.textContent = progressLabel;
    card.progressWindowEl.textContent = "";
    updateBar(card.barEl, 0);
    card.setStatus("Na fila", "status-queued");

    // When resuming, a known step is reused; once the saved steps run out, the
    // search simply carries on from where it stopped.
    if (session?.spectating) markSpectatorCard(card, session);
    if (session?.viewing) markHistoryCard(card, session);
    let step = session?.record.steps[session.index];
    if (session) session.index++;
    if (!step && session?.spectating) {
      try {
        step = { jobId: await nextSharedLeg(session, session.index - 1) };
      } catch (err) {
        reject(err);
        return;
      }
    }

    // Set before any early exit: Remove must know which record to delete, and a
    // restored search leaves right below.
    if (session) card.root.dataset.searchId = session.record.id;

    // A card opened from the history only shows what was saved; it never searches.
    if (session?.viewing && !step?.result) {
      reject(new Error(step?.error || "Etapa da busca não salva no histórico."));
      return;
    }

    if (step?.result) {
      card.restored = true;
      card.setStatus("Pronto", "status-done");
      updateBar(card.barEl, 1);
      card.progressLabelEl.textContent = "Recuperado";
      resolve(step.result);
      return;
    }

    const keepResult = (result) => {
      if (!session) return;
      const target = session.record.steps[session.index - 1];
      if (target) target.result = result;
      persistSession(session);
    };

    let jobId = step?.jobId;
    // The history row behind this leg, where the flight filter finds its flights.
    let searchId = step?.searchId ?? jobId;
    if (jobId) card.root.dataset.jobId = jobId;
    if (!jobId) {
      let response;
      try {
        response = await apiFetch("/api/searches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // A recent identical search comes back instead of a new one, unless
          // this is the "Buscar de novo" of such a result.
          // `group` lets the others follow this card live (see followSharedGroup).
          body: JSON.stringify({
            ...body,
            reuseRecent: !session?.forceFresh,
            ...(session && { group: { id: session.record.id, leg: session.index - 1, args: session.record.args } }),
          }),
        });
      } catch {
        reject(new Error(SEARCH_NOT_STARTED_MESSAGE));
        return;
      }

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        // Without our JSON body, a 5xx comes from the tunnel while the server is down.
        reject(new Error(error.error || (response.status >= 500 ? SEARCH_NOT_STARTED_MESSAGE : "Erro ao iniciar a busca.")));
        return;
      }

      const started = await response.json();
      jobId = started.jobId;
      // A reused result has no row of its own; the original search's row holds its flights.
      searchId = started.reused?.id ?? jobId;
      card.root.dataset.jobId = jobId;
      if (started.joined) {
        card.sharedJob = true;
        card.stopButton.hidden = true;
        const by = started.joined.by && started.joined.by !== currentUser ? `, pedida por ${started.joined.by}` : "";
        showNotice(card.noticeEl, `Busca idêntica já em andamento${by}. Exibindo o andamento dela; nenhuma busca nova iniciada.`);
      }
      if (started.reused && session) offerFreshSearch(card, session);
      if (session) {
        session.record.steps[session.index - 1] = { jobId, searchId };
        persistSession(session);
      }
    }

    // The job lives on the server, so a dropped connection (tunnel hiccup, phone
    // waking up) only loses the stream: reopening it replays the job's state.
    let reconnecting = false;
    const listen = () => {
      const events = new EventSource(`/api/searches/${jobId}/events`);

      events.onmessage = (message) => {
        const event = JSON.parse(message.data);
        if (reconnecting) {
          reconnecting = false;
          card.progressLabelEl.textContent = progressLabel;
        }
        if (event.type === "queued") {
          card.setStatus("Na fila", "status-queued");
        } else if (event.type === "started") {
          card.setStatus("Buscando…", "status-searching");
        } else if (event.type === "progress") {
          updateBar(card.barEl, event.fraction);
        } else if (event.type === "window") {
          setFacts(card.progressWindowEl, [`Janela ${event.current} de ${event.total}`, `${event.start} – ${event.end}`]);
          card.noticeEl.hidden = true;
        } else if (event.type === "notice") {
          // Transient (e.g. AwardTool's rate-limit cooldown): cleared by the next window or progress.
          card.noticeEl.textContent = event.message;
          card.noticeEl.hidden = !event.message;
        } else if (event.type === "question") {
          showQuestion(card, jobId, event);
        } else if (event.type === "answered") {
          removeQuestion(card);
        } else if (event.type === "done") {
          events.close();
          removeQuestion(card);
          // Otherwise the label stays frozen on the last "Buscando…" after the search ends.
          card.progressLabelEl.textContent = "";
          const result = { ...resultFromEvent(event), searchId };
          keepResult(result);
          resolve(result);
        } else if (event.type === "error") {
          events.close();
          removeQuestion(card);
          reject(new Error(event.message));
        }
      };

      events.onerror = async () => {
        reconnecting = true;
        card.progressLabelEl.textContent = "Conexão caiu. Reconectando…";
        // Still CONNECTING: the browser retries on its own.
        if (events.readyState !== EventSource.CLOSED) return;
        events.close();
        const state = await apiFetch(`/api/searches/${jobId}/state`).catch(() => null);
        if (state?.status === 404) {
          reject(new Error("Servidor reiniciado; busca interrompida. Busque novamente."));
          return;
        }
        setTimeout(listen, RECONNECT_MS);
      };
    };
    listen();
  });
}

function groupByMonth(items) {
  const groups = new Map();
  for (const item of items) {
    const [year, month] = item.date.split("-");
    const key = `${year}-${month}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return Array.from(groups.keys())
    .sort()
    .map((key) => {
      const [year, month] = key.split("-");
      return { title: `${MONTHS_PT[parseInt(month, 10) - 1]} ${year}`, items: groups.get(key) };
    });
}

function datesTextByMonth(dates) {
  return groupByMonth(dates.map((date) => ({ date })))
    .map((group) => `${group.title}: ${group.items.map((item) => item.date.split("-")[2]).join(", ")}`)
    .join("\n");
}

// Days where business and economy are both available: on those days the ticket
// can be issued in economy and upgraded to business on TAP, cheaper than issuing
// business directly.
function computeUpgrade(businessDays, economyDays) {
  const economyByDate = new Map((economyDays || []).map((day) => [day.date, day.valueK]));
  return (businessDays || [])
    .filter((day) => economyByDate.has(day.date))
    .map((day) => ({ date: day.date, businessK: day.valueK, economyK: economyByDate.get(day.date), link: day.link }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// The tip that goes in the upgrade alert's caption, with how the price was made.
function tapUpgradeTip(note) {
  return (
    "⬆️ *Pulo do gato:* emita em Econômica e peça à TAP o upgrade com milhas para a Executiva " +
    `(${note}). O valor acima já soma os dois.`
  );
}

// Results saved before the server sent the upgrade only know which days have both cabins.
function legacyUpgradeSection(leg) {
  const days = computeUpgrade(leg.business, leg.economy).map((day) => ({ ...day, valueK: day.economyK }));
  const values = days.map((day) => day.valueK).filter((value) => value != null);
  return {
    min: values.length > 0 ? Math.min(...values) : null,
    max: values.length > 0 ? Math.max(...values) : null,
    days,
    text: daysText(days),
    ...(days.length === 0 && { emptyReason: "Nenhum dia com Econômica e Executiva juntas nesse período." }),
  };
}

function withUpgradeHints(section, costK) {
  const days = section.days.map((day) => ({
    ...day,
    hint:
      costK === null
        ? `Econômica ${day.economyK}K, Executiva direta ${day.businessK}K`
        : `Econômica ${day.economyK}K + upgrade ${costK}K = ${day.valueK}K. Executiva direta: ${day.businessK}K`,
  }));
  return { ...section, days };
}

// Built once when the search ends: the alert button and the edits in the
// Upgrade tab must share the same sections, or a date taken out would come back.
function prepareUpgrade(card, route) {
  const costK = card.upgradeLegs[0]?.upgrade?.costK ?? null;
  // Results saved before the server sent the note only knew Brazil–Portugal.
  const note = card.upgradeLegs[0]?.upgrade?.note ?? (costK === null ? null : "81.600 milhas no trecho Brasil–Portugal continental");
  card.upgrade = {
    route,
    costK,
    note,
    typedByPerson: false,
    legs: card.upgradeLegs.map((leg) => ({
      label: leg.label,
      section: withUpgradeHints(leg.upgrade?.section ?? legacyUpgradeSection(leg), costK),
    })),
  };
}

// The same rule the server applies to Brazil–Portugal (tap-upgrade.ts), with
// the price the person typed for a route whose price the bot does not know.
function sectionWithTypedUpgrade(section, costK) {
  const days = section.days
    .map((day) => ({ ...day, valueK: Math.round((day.economyK + costK) * 10) / 10 }))
    .filter((day) => day.valueK < day.businessK);
  if (days.length === 0) {
    const emptyReason = section.days.length === 0
      ? section.emptyReason
      : "Nos dias com as duas cabines, a Executiva direta sai mais barata que Econômica + upgrade.";
    return { min: null, max: null, days, text: "Nenhuma disponibilidade encontrada nesse período.", emptyReason };
  }
  const values = days.map((day) => day.valueK);
  return withUpgradeHints({ min: Math.min(...values), max: Math.max(...values), days, text: daysText(days) }, costK);
}

function applyTypedUpgrade(card, costK) {
  const base = card.upgradeBase ?? card.upgrade;
  card.upgradeBase = base;
  card.upgrade = {
    route: base.route,
    costK,
    note: `${Math.round(costK * 1000).toLocaleString("pt-BR")} milhas de upgrade no trecho`,
    typedByPerson: true,
    legs: base.legs.map(({ label, section }) => ({ label, section: sectionWithTypedUpgrade(section, costK) })),
  };
  card.upgradeListEl.innerHTML = "";
  card.upgradeRendered = false;
  renderUpgrade(card);
  card.upgradeAlertBar?.remove();
  const [outbound, inbound] = card.upgrade.legs;
  card.upgradeAlertBar = showAlertButtons(card, "tap", base.route.origin, base.route.destination, [
    {
      cabinClass: "Executiva",
      buttonLabel: "Executiva com upgrade",
      outbound: outbound?.section,
      inbound: inbound?.section,
      tip: tapUpgradeTip(card.upgrade.note),
    },
  ]);
}

function renderUpgrade(card) {
  if (card.upgradeRendered || !card.upgrade) return;
  card.upgradeRendered = true;
  const { upgradeListEl, upgradeEmptyEl, upgradeSubpanelEl } = card;
  const { costK, legs } = card.upgrade;

  upgradeSubpanelEl.querySelector(".upgrade-cost").textContent = costK === null ? "?" : `${costK}K`;
  upgradeSubpanelEl.querySelector(".upgrade-explanation").textContent =
    costK === null
      ? "Destino fora da tabela de upgrade da TAP. Os dias abaixo têm as duas cabines e mostram o valor da Econômica. Informe o upgrade total do trecho para calcular a soma e liberar o alerta."
      : `${card.upgrade.note}. Entram apenas os dias em que a soma é menor que a Executiva direta do mesmo dia. Passe o mouse sobre um dia para ver o cálculo.`;
  const manual = upgradeSubpanelEl.querySelector(".upgrade-manual");
  // A typed price can be changed; one the server knows cannot.
  manual.hidden = costK !== null && !card.upgrade.typedByPerson;
  if (!manual.hidden && !manual.dataset.ready) {
    manual.dataset.ready = "true";
    const input = manual.querySelector(".upgrade-manual-input");
    input.id = `${upgradeSubpanelEl.id}-cost`;
    manual.querySelector(".upgrade-manual-label").htmlFor = input.id;
    manual.addEventListener("submit", (event) => {
      event.preventDefault();
      const typed = Number(input.value.replace(",", "."));
      if (!Number.isFinite(typed) || typed <= 0) return;
      applyTypedUpgrade(card, typed);
    });
  }

  upgradeEmptyEl.hidden = legs.length > 0;
  for (const { label, section } of legs) {
    renderLeg(upgradeListEl, label, "columns", (columns) => {
      const column = createColumn(costK === null ? "Dias com as duas cabines" : "Executiva via upgrade", "column-business");
      columns.appendChild(column);
      renderColumn(column, section, "cabin-business");
    });
  }
}

function renderColumn(columnEl, section, colorClass) {
  const summaryEl = columnEl.querySelector(".column-summary");
  const chipsEl = columnEl.querySelector(".date-chips");
  const copyButton = columnEl.querySelector(".copy-button");
  const editButton = columnEl.querySelector(".edit-dates-button");

  if (!section.days || section.days.length === 0) {
    summaryEl.textContent = section.emptyReason || "Sem disponibilidade nesse período.";
    copyButton.hidden = true;
    editButton.hidden = true;
    setColumnExpanded(columnEl, false);
    return;
  }
  setColumnExpanded(columnEl, true);

  // Miles sources show "123K"; LATAM sends unit "BRL" and becomes "R$ 909". When
  // SeatSpy marks a day available without a price, min/max are null.
  const format = (value) => (section.unit === "BRL" ? reaisFormat.format(value) : `${value}K`);
  const renderSummary = () => {
    const kept = keptSection(section);
    const removed = section.days.length - kept.days.length;
    const range = kept.min != null ? `${format(kept.min)}–${format(kept.max)}` : "Preço não informado";
    setFacts(summaryEl, [
      { text: range, className: "fact-lead" },
      plural(kept.days.length, "dia", "dias"),
      removed > 0 && { text: `${removed} fora do alerta`, className: "fact-excluded" },
    ]);
    copyButton.disabled = kept.days.length === 0;
  };
  renderSummary();

  chipsEl.innerHTML = "";
  for (const group of groupByMonth(section.days)) {
    const monthTitle = document.createElement("div");
    monthTitle.className = "month-title";
    monthTitle.textContent = group.title;
    chipsEl.appendChild(monthTitle);

    const row = document.createElement("div");
    row.className = "date-chip-row";
    for (const { date, seats: foundSeats, link, seenAt, hint } of group.items) {
      const seats = seatsEditedIn(section).get(date) ?? foundSeats;
      // With a link the day becomes a real anchor (opens in a new tab, the address can be copied).
      const chip = document.createElement(link ? "a" : "span");
      chip.className = `date-chip ${colorClass}${link ? " date-chip-link" : ""}`;
      chip.dataset.date = date;
      if (excludedOf(section).has(date)) chip.classList.add("date-chip-excluded");
      chip.textContent = date.split("-")[2];
      if (link) {
        chip.href = link;
        chip.target = "_blank";
        chip.rel = "noopener noreferrer";
        chip.title = `Abrir a emissão de ${formatFullDate(date)} no site`;
      }
      if (seenAt) chip.title = `Visto pelo AwardTool em ${formatDateTime(seenAt * 1000)}`;
      if (hint) chip.title = link ? `${hint}. Clique para abrir no site.` : hint;
      if (seats > 0) {
        const seatsEl = document.createElement("small");
        seatsEl.className = "date-chip-seats";
        chip.appendChild(seatsEl);
        showChipSeats(seatsEl, seats, foundSeats);
      }
      row.appendChild(chip);
    }
    chipsEl.appendChild(row);
  }

  copyButton.hidden = false;
  copyButton.onclick = () => copyToClipboard(copyButton, keptSection(section).text, "Copiar");

  editButton.hidden = false;
  editButton.innerHTML = ICONS.pencil;
  if (!canEditDates(section)) {
    editButton.disabled = true;
    editButton.title = "Edição indisponível: as datas dessa cabine não batem com o texto do alerta.";
    return;
  }

  const editorId = `${columnEl.querySelector(".column-body").id}-editor`;
  const editor = document.createElement("div");
  editor.className = "dates-editor";
  editor.hidden = true;
  editor.innerHTML = `
    <p class="dates-editor-hint" id="${editorId}-hint">Apague as datas que não vão no alerta (selecione um trecho ou uma linha inteira para tirar várias de uma vez) ou mude os assentos entre parênteses, de 1 a 9.</p>
    <textarea class="dates-editor-text" spellcheck="false" aria-describedby="${editorId}-hint ${editorId}-error"></textarea>
    <p class="dates-editor-error" id="${editorId}-error" role="alert" hidden></p>
    <div class="dates-editor-actions">
      <button type="button" class="action-button dates-editor-apply">Aplicar</button>
      <button type="button" class="action-button dates-editor-restore">Restaurar todas</button>
      <button type="button" class="action-button dates-editor-cancel">Cancelar</button>
    </div>`;
  chipsEl.before(editor);
  const textArea = editor.querySelector(".dates-editor-text");
  textArea.setAttribute("aria-label", `Datas de ${columnEl.querySelector(".column-label").textContent} que vão no alerta`);
  const errorEl = editor.querySelector(".dates-editor-error");
  const setError = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = !message;
    if (message) textArea.setAttribute("aria-invalid", "true");
    else textArea.removeAttribute("aria-invalid");
  };

  const setEditing = (editing) => {
    editor.hidden = !editing;
    chipsEl.hidden = editing;
    editButton.setAttribute("aria-pressed", String(editing));
    setError("");
    if (!editing) {
      if (editor.contains(document.activeElement)) editButton.focus();
      return;
    }
    setColumnExpanded(columnEl, true);
    textArea.value = keptSection(section).text;
    textArea.rows = Math.max(3, textArea.value.split("\n").length + 1);
    textArea.focus();
  };

  const apply = () => {
    const parsed = parseKeptDates(textArea.value, section);
    if (parsed.error) {
      setError(parsed.error);
      textArea.focus();
      return;
    }
    const excluded = new Set(section.days.map((day) => day.date).filter((date) => !parsed.kept.has(date)));
    excludedDates.set(section.days, excluded);
    // With seats hidden the text carries none, so the ones edited before stay.
    const hidden = seatsHidden.has(section.days);
    const previous = seatsEditedIn(section);
    const seats = new Map();
    for (const day of section.days) {
      if (!parsed.kept.has(day.date)) continue;
      const typed = hidden ? previous.get(day.date) : parsed.kept.get(day.date);
      if (typed != null && typed !== day.seats) seats.set(day.date, typed);
    }
    editedSeats.set(section.days, seats);
    const foundSeats = new Map(section.days.map((day) => [day.date, day.seats]));
    for (const chip of chipsEl.querySelectorAll(".date-chip")) {
      chip.classList.toggle("date-chip-excluded", excluded.has(chip.dataset.date));
      const seatsEl = chip.querySelector(".date-chip-seats");
      if (seatsEl) showChipSeats(seatsEl, seats.get(chip.dataset.date) ?? foundSeats.get(chip.dataset.date), foundSeats.get(chip.dataset.date));
    }
    renderSummary();
    setEditing(false);
    columnEl.dispatchEvent(new CustomEvent("alert-dates-changed", { bubbles: true }));
  };

  editButton.onclick = () => setEditing(editor.hidden);
  editor.querySelector(".dates-editor-apply").onclick = apply;
  editor.querySelector(".dates-editor-cancel").onclick = () => setEditing(false);
  editor.querySelector(".dates-editor-restore").onclick = () => {
    textArea.value = daysText(shownDays(section));
    setError("");
  };
  textArea.onkeydown = (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) apply();
    if (event.key === "Escape") setEditing(false);
  };
}

// The text area is free text, so it is read strictly: every day left in it must
// be one the search returned. Only its seat count may change (1 to 9), and only
// in a cabin that shows seats. Returns each kept date with the seats typed, or
// null when written without them (the search's count stays).
function parseKeptDates(text, section) {
  const datesByMonth = new Map(
    groupByMonth(shownDays(section)).map((group) => [group.title, new Map(group.items.map((day) => [day.date.split("-")[2], day]))]),
  );
  const kept = new Map();
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\S+ \d{4}):(.*)$/);
    if (!match) return { error: `Linha fora do formato "Mmm AAAA: DD, DD": "${line}"` };
    const [, month, rest] = match;
    const dates = datesByMonth.get(month);
    if (!dates) return { error: `${month} não está no resultado dessa busca.` };
    for (const token of rest.split(",").map((part) => part.trim()).filter(Boolean)) {
      const parts = token.match(/^(\d{2})(?:\s*\((\d+)\))?$/);
      const day = parts && dates.get(parts[1]);
      if (!day) return { error: `"${token}" não é uma data de ${month} no resultado dessa busca.` };
      if (parts[2] === undefined) {
        kept.set(day.date, null);
        continue;
      }
      if (!(day.seats > 0)) return { error: `"${token}": essa cabine não mostra assentos.` };
      const seats = Number(parts[2]);
      if (seats < 1 || seats > MAX_EDITED_SEATS) {
        return { error: `"${token}": os assentos vão de 1 a ${MAX_EDITED_SEATS}.` };
      }
      kept.set(day.date, seats);
    }
  }
  return { kept };
}

let columnCount = 0;

// A disclosure button instead of <details>: the cabin's Copiar and edit buttons
// sit in the header, and interactive content inside <summary> is invalid; it
// also kept them reachable while the cabin is collapsed.
function createColumn(title, extraClass = "") {
  const column = document.createElement("section");
  column.className = `column ${extraClass}`.trim();
  const bodyId = `column-${++columnCount}`;
  column.innerHTML = `
    <div class="column-header">
      <h3 class="column-title">
        <button type="button" class="column-toggle" aria-expanded="true" aria-controls="${bodyId}">
          <span class="chevron" aria-hidden="true">›</span>
          <span class="column-label"></span>
        </button>
      </h3>
      <div class="column-actions">
        <button type="button" class="edit-dates-button" title="Editar datas do alerta" aria-label="Editar datas do alerta" aria-pressed="false"></button>
        <button type="button" class="copy-button">Copiar</button>
      </div>
    </div>
    <div class="column-body" id="${bodyId}">
      <p class="column-summary"></p>
      <div class="date-chips"></div>
    </div>`;
  column.querySelector(".column-label").textContent = title;
  const toggle = column.querySelector(".column-toggle");
  toggle.addEventListener("click", () => setColumnExpanded(column, toggle.getAttribute("aria-expanded") !== "true"));
  return column;
}

function setColumnExpanded(column, expanded) {
  column.querySelector(".column-toggle").setAttribute("aria-expanded", String(expanded));
  column.querySelector(".column-body").hidden = !expanded;
}

// Each leg collapses on its own: with both legs on screen, reaching the return
// used to mean scrolling the whole outbound.
function renderLeg(targetEl, label, columnsClass, fillColumns, searchId) {
  const root = document.createElement("details");
  root.className = "leg";
  root.open = true;

  const title = document.createElement("summary");
  title.className = "leg-title";
  title.textContent = label;
  root.appendChild(title);

  const columns = document.createElement("div");
  columns.className = columnsClass;
  fillColumns(columns);
  root.appendChild(columns);
  if (searchId) showPreviousSearch(root, searchId);
  targetEl.appendChild(root);
}

function previousSectionText(section, label) {
  const name = section.label || label;
  if (section.days === 0) return `${name}: ${section.emptyReason ? section.emptyReason.replace(/\.$/, "") : "sem disponibilidade"}`;
  const format = (value) => (section.unit === "BRL" ? reaisFormat.format(value) : `${value}K`);
  const range = section.min == null ? "preço não informado" : section.min === section.max ? format(section.min) : `${format(section.min)}–${format(section.max)}`;
  return `${name} ${range} (${plural(section.days, "dia", "dias")})`;
}

const REQUEST_FIELD_NAMES = {
  economy: "teto",
  premium: "teto",
  business: "teto",
  ceiling: "teto",
  first: "teto",
  maxReais: "teto",
  period: "período",
  detailDays: "dias detalhados",
  cabins: "cabines",
  roundTrip: "ida e volta",
  showSeats: "vagas",
  lowestFareOnly: "só menor tarifa",
  confirmMiles: "confirmação em milhas",
  outboundMarginReais: "margem",
  returnMarginReais: "margem",
  programs: "programas",
  connections: "conexões",
  maxAgeHours: "idade do dado",
  maxStops: "paradas",
  passengers: "passageiros",
  countSeats: "contagem de vagas",
};

function differencesText(differences) {
  if (!differences?.length) return "";
  const names = [...new Set(differences.map((key) => REQUEST_FIELD_NAMES[key] ?? key))];
  return `, mudou: ${names.join(", ")}`;
}

// The same pair's last finished search, so a result reads against the one before
// it without opening the Histórico. Informational: a failure only logs.
async function showPreviousSearch(legEl, searchId) {
  const line = document.createElement("p");
  line.className = "previous-search";
  line.hidden = true;
  legEl.appendChild(line);
  try {
    const response = await apiFetch(`/api/history/${encodeURIComponent(searchId)}/previous`);
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || `HTTP ${response.status}`);
    const previous = body?.previous;
    if (!previous?.sections) return;
    const when = previous.finishedAt ? `${calendarDate(previous.finishedAt)}, ${formatRelativeTime(Date.parse(previous.finishedAt))}` : "data desconhecida";
    const label = legEl.querySelector(".column-title")?.textContent.trim() ?? "";
    line.textContent =
      `Busca anterior (${when}${previous.user ? `, ${previous.user === currentUser ? "você" : previous.user}` : ""}` +
      `${previous.status === "partial" ? ", parcial" : ""}${differencesText(previous.differences)}): ` +
      `${previous.sections.map((section) => previousSectionText(section, label)).join("; ")}.`;
    line.hidden = false;
  } catch (err) {
    console.warn(`Busca anterior de ${searchId} não carregada:`, err);
  }
}

function renderTapLeg(targetEl, label, report, searchId) {
  renderLeg(targetEl, label, "columns", (columns) => {
    for (const [title, columnClass, section, colorClass] of [
      ["Executiva", "column-business", report.business, "cabin-business"],
      ["Econômica", "column-economy", report.economy, "cabin-economy"],
    ]) {
      const column = createColumn(title, columnClass);
      columns.appendChild(column);
      renderColumn(column, section, colorClass);
    }
  }, searchId);
}

// For sources whose cabins come from the server, so columns are built on the fly.
function renderLegSections(targetEl, label, sections, searchId) {
  renderLeg(
    targetEl,
    label,
    "columns columns-3",
    (columns) => {
      for (const section of sections) {
        const column = createColumn(section.label, section.colorClass?.replace("cabin-", "column-"));
        columns.appendChild(column);
        renderColumn(column, section, section.colorClass);
      }
    },
    searchId,
  );
}

function ceilingInMiles(input) {
  const value = parseFloat(input.value);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 1000) : null;
}

function showFailure(card, err) {
  card.setStatus("Erro", "status-error");
  showNotice(card.noticeEl, err.message || "Erro inesperado.");
  // A round trip whose return failed keeps the outbound it already found on screen.
  if (card.resultEl.childElementCount > 0) card.resultEl.hidden = card.minimized;
}

function showPartialNotices(card, notices) {
  if (notices.length === 0) return;
  showNotice(card.noticeEl, [...new Set(notices)].join(" "));
}

function startTapSearch(origin, destination, roundTrip, ceilings, window, session) {
  const args = [origin, destination, roundTrip, ceilings, window];
  session = session || newSession("tap-miles", args);
  return runTapSearch(session, "tap-miles", LEG_BODIES_BY_SOURCE["tap-miles"](args), origin, destination, roundTrip, "site Miles&Go");
}

// The stored calendar costs no query and is refreshed by AwardTool all the time,
// so it never takes someone's earlier result.
function startTapCalendarSearch(origin, destination, roundTrip, options, session) {
  const args = [origin, destination, roundTrip, options];
  if (!session) {
    session = newSession("tap-calendar", args);
    session.forceFresh = true;
  }
  return runTapSearch(session, "tap-calendar", LEG_BODIES_BY_SOURCE["tap-calendar"](args), origin, destination, roundTrip, "Panorama");
}

function milesRangeText(floorK, ceilingK) {
  return floorK ? `${floorK}–${ceilingK}K` : `${ceilingK}K`;
}

function maxAgeText(hours) {
  return hours % 24 === 0 && hours >= 48 ? `${hours / 24} dias` : `${hours} h`;
}

// On a round trip the legs can end on different dates; the earlier one is what both cover.
function setTapFacts(card, legs) {
  const [{ appliedCeilings, filters }] = legs;
  const coveredUntil = legs.map((leg) => leg.coverage?.until).filter(Boolean).sort()[0];
  setFacts(card.ceilingsEl, [
    { text: appliedCeilings.businessFloorK || appliedCeilings.economyFloorK ? "Faixa aplicada" : "Teto aplicado", className: "fact-lead" },
    `Executiva ${milesRangeText(appliedCeilings.businessFloorK, appliedCeilings.businessK)}`,
    `Econômica ${milesRangeText(appliedCeilings.economyFloorK, appliedCeilings.economyK)}`,
    filters && (filters.nonstopOnly ? "Só voo direto" : "Com ou sem conexão"),
    filters && `Visto há até ${maxAgeText(filters.maxAgeHours)}`,
    coveredUntil && `Voos até ${coveredUntil.split("-").reverse().join("/")}`,
  ]);
  card.ceilingsEl.hidden = false;
}

const SHOWCASE_SORTS = [
  ["business", "Executiva"],
  ["economy", "Econômica"],
  ["upgrade", "Upgrade"],
];

// The showcase is read from what AwardTool stores, so seeing an hour-old one again is fine.
async function startTapShowcase(options, session) {
  session = session || newSession("tap-showcase", [options]);
  const card = createJobCard(tapQueue, { program: "TAP", detail: "Vitrine", origin: "Brasil", destination: "Europa" });
  try {
    const [body] = LEG_BODIES_BY_SOURCE["tap-showcase"]([options]);
    const showcase = await runOnServer(card, { source: "tap-showcase", ...body }, "Montando a vitrine…", session);
    setTapFacts(card, [showcase]);
    renderShowcase(card.resultEl, showcase.result.routes, options);
    markFinished(card, [showcase.partialNotice]);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, showcase.partialNotice ? [showcase.partialNotice] : []);
    updateCardActions(card);
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

function showcaseCell(cabin, summary, widest) {
  const cell = document.createElement("td");
  cell.className = `showcase-cell showcase-${cabin}`;
  if (!summary) {
    cell.classList.add("showcase-none");
    cell.textContent = "–";
    cell.title = "Destino fora da tabela de upgrade da TAP.";
    return cell;
  }
  const count = document.createElement("span");
  count.className = "showcase-count";
  count.textContent = summary.days;
  const unit = document.createElement("span");
  unit.className = "showcase-unit";
  unit.textContent = summary.days === 1 ? " dia" : " dias";
  const from = document.createElement("span");
  from.className = "showcase-from";
  from.textContent = summary.minK != null ? `desde ${summary.minK}K` : "";
  const bar = document.createElement("span");
  bar.className = "showcase-bar";
  bar.setAttribute("aria-hidden", "true");
  bar.style.setProperty("--share", widest > 0 ? String(summary.days / widest) : "0");
  cell.append(count, unit, from, bar);
  if (summary.days === 0) cell.classList.add("showcase-empty");
  return cell;
}

function renderShowcase(targetEl, routes, options) {
  targetEl.innerHTML = "";
  if (routes.length === 0) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = "AwardTool: nenhuma rota da TAP Brasil–Europa retornada.";
    targetEl.appendChild(empty);
    return;
  }

  const sortBar = document.createElement("div");
  sortBar.className = "showcase-sort";
  sortBar.setAttribute("role", "group");
  sortBar.setAttribute("aria-label", "Ordenar a vitrine");
  const sortLabel = document.createElement("span");
  sortLabel.textContent = "Ordenar por";
  sortBar.appendChild(sortLabel);

  const table = document.createElement("table");
  table.className = "showcase-table";
  table.innerHTML = `
    <caption class="visually-hidden">Rotas da TAP do Brasil para a Europa, com os dias dentro da faixa de milhas</caption>
    <thead><tr><th scope="col">Rota</th><th scope="col">Executiva</th><th scope="col">Econômica</th><th scope="col">Upgrade</th><th scope="col">Voos até</th><th scope="col"><span class="visually-hidden">Ação</span></th></tr></thead>
    <tbody></tbody>`;
  const body = table.querySelector("tbody");
  const widest = Object.fromEntries(
    ["business", "economy", "upgrade"].map((cabin) => [cabin, Math.max(0, ...routes.map((route) => route[cabin]?.days ?? 0))]),
  );

  const draw = (sortBy) => {
    const sorted = [...routes].sort(
      (a, b) => (b[sortBy]?.days ?? -1) - (a[sortBy]?.days ?? -1) || a.route.localeCompare(b.route),
    );
    body.replaceChildren(
      ...sorted.map((route) => {
        const row = document.createElement("tr");
        const name = document.createElement("th");
        name.scope = "row";
        name.className = "showcase-route";
        name.textContent = `${route.origin} → ${route.destination}`;
        const until = document.createElement("td");
        until.className = "showcase-until";
        until.textContent = route.coveredUntil.split("-").reverse().join("/");
        const action = document.createElement("td");
        action.className = "showcase-action";
        const open = document.createElement("button");
        open.type = "button";
        open.className = "action-button";
        open.textContent = "Buscar";
        open.setAttribute("aria-label", `Buscar ${route.origin} para ${route.destination} no Panorama`);
        open.addEventListener("click", () => {
          tapCalendarOriginInput.value = route.origin;
          tapCalendarDestinationInput.value = route.destination;
          selectTapMode(tapModeButtons[0]);
          startTapCalendarSearch(route.origin, route.destination, tapCalendarRoundTripCheckbox.checked, options);
          tapQueue.querySelector(".search-job")?.scrollIntoView({ block: "start", behavior: "smooth" });
        });
        action.appendChild(open);
        row.append(
          name,
          showcaseCell("business", route.business, widest.business),
          showcaseCell("economy", route.economy, widest.economy),
          showcaseCell("upgrade", route.upgrade, widest.upgrade),
          until,
          action,
        );
        return row;
      }),
    );
  };

  for (const [cabin, label] of SHOWCASE_SORTS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "showcase-sort-button";
    button.textContent = label;
    button.setAttribute("aria-pressed", String(cabin === "business"));
    button.addEventListener("click", () => {
      for (const other of sortBar.querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === button));
      draw(cabin);
    });
    sortBar.appendChild(button);
  }
  draw("business");
  targetEl.append(sortBar, table);
}

async function runTapSearch(session, source, legBodies, origin, destination, roundTrip, detail) {
  const card = createJobCard(source === "tap-miles" ? tapLiveQueue : tapQueue, { program: "TAP", detail, origin, destination, roundTrip });
  const partialNotices = [];
  const notices = [];

  try {
    const outbound = await runOnServer(
      card,
      { source, ...legBodies[0] },
      roundTrip ? "Buscando ida…" : "Buscando…",
      session,
    );
    const outboundReport = outbound.result;
    if (outbound.appliedCeilings) setTapFacts(card, [outbound]);
    if (outbound.partialNotice) partialNotices.push(outbound.partialNotice);
    notices.push(...(outbound.notices || []).map((notice) => (roundTrip ? `Ida: ${notice}` : notice)));
    const outboundLabel = roundTrip ? `Ida: ${origin} → ${destination}` : `${origin} → ${destination}`;
    renderTapLeg(card.resultEl, outboundLabel, outboundReport, outbound.searchId);
    card.upgradeLegs.push({
      label: outboundLabel,
      business: outboundReport.business.days,
      economy: outboundReport.economy.days,
      upgrade: outbound.upgrade,
    });
    recordLegForCopy(card, [
      { label: "Executiva", ...outboundReport.business },
      { label: "Econômica", ...outboundReport.economy },
    ]);

    // When you stopped the outbound (empty windows usually mean the source is
    // down), the return does not start: it would spend 10 more AwardTool
    // searches to bring the same emptiness.
    let returnReport = null;
    if (roundTrip && outbound.stoppedByUser) {
      partialNotices.push("Volta não pesquisada: busca da ida interrompida.");
    } else if (roundTrip) {
      const inbound = await runOnServer(
        card,
        { source, ...legBodies[1] },
        "Buscando volta…",
        session,
      );
      returnReport = inbound.result;
      if (inbound.partialNotice) partialNotices.push(inbound.partialNotice);
      notices.push(...(inbound.notices || []).map((notice) => `Volta: ${notice}`));
      if (outbound.appliedCeilings && inbound.coverage) setTapFacts(card, [outbound, inbound]);
      const returnLabel = `Volta: ${destination} → ${origin}`;
      renderTapLeg(card.resultEl, returnLabel, returnReport, inbound.searchId);
      card.upgradeLegs.push({
        label: returnLabel,
        business: returnReport.business.days,
        economy: returnReport.economy.days,
        upgrade: inbound.upgrade,
      });
      recordLegForCopy(card, [
        { label: "Executiva", ...returnReport.business },
        { label: "Econômica", ...returnReport.economy },
      ]);
    }

    markFinished(card, partialNotices);
    card.resultEl.hidden = card.minimized;
    card.hasSubtabs = true;
    card.subtabsEl.hidden = card.minimized;
    showPartialNotices(card, [...partialNotices, ...notices]);
    updateCardActions(card);
    prepareUpgrade(card, { origin, destination });
    const [upgradeOutbound, upgradeInbound] = card.upgrade.legs;
    showAlertButtons(card, "tap", origin, destination, [
      { cabinClass: "Executiva", outbound: outboundReport.business, inbound: returnReport?.business },
      { cabinClass: "Econômica", outbound: outboundReport.economy, inbound: returnReport?.economy },
      card.upgrade.costK !== null && {
        cabinClass: "Executiva",
        buttonLabel: "Executiva com upgrade",
        outbound: upgradeOutbound?.section,
        inbound: upgradeInbound?.section,
        tip: tapUpgradeTip(card.upgrade.note),
      },
    ].filter(Boolean));
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

// One SeatSpy search already brings both legs (and spends a single credit).
async function startSeatspySearch(program, origin, destination, roundTrip, showSeats, session) {
  session = session || newSession("seatspy", [program, origin, destination, roundTrip, showSeats]);
  const card = createJobCard(seatspyQueue, { program: PROGRAM_LABELS[program] || program, origin, destination, roundTrip });

  try {
    const [body] = LEG_BODIES_BY_SOURCE.seatspy([program, origin, destination, roundTrip, showSeats]);
    const { result: legs, searchId } = await runOnServer(
      card,
      { source: "seatspy", ...body },
      roundTrip ? "Buscando ida e volta…" : "Buscando…",
      session,
    );
    for (const [index, leg] of legs.entries()) {
      // One job holds both legs, so its previous search shows once, under the last.
      renderLegSections(card.resultEl, leg.label, leg.sections, index === legs.length - 1 ? searchId : undefined);
      recordLegForCopy(card, leg.sections);
    }

    card.setStatus("Pronto", "status-done");
    card.resultEl.hidden = card.minimized;
    // No Upgrade tab: the upgrade is a TAP product; on SeatSpy's programs it
    // promised a move those airlines do not offer.
    updateCardActions(card);
    // SeatSpy's "Premium" is "Premium Economy" in the portal's naming.
    const sectionOf = (leg, label) => leg?.sections.find((section) => section.label === label);
    showAlertButtons(card, program, origin, destination, [
      { cabinClass: "Econômica", outbound: sectionOf(legs[0], "Econômica"), inbound: sectionOf(legs[1], "Econômica") },
      { cabinClass: "Premium Economy", outbound: sectionOf(legs[0], "Premium"), inbound: sectionOf(legs[1], "Premium") },
      { cabinClass: "Executiva", outbound: sectionOf(legs[0], "Executiva"), inbound: sectionOf(legs[1], "Executiva") },
      { cabinClass: "Primeira Classe", outbound: sectionOf(legs[0], "Primeira Classe"), inbound: sectionOf(legs[1], "Primeira Classe") },
    ]);
    addSeatsToggle(card, legs.flatMap((leg) => leg.sections));
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

function addSeatsToggle(card, sections) {
  const bar = card.root.querySelector(":scope > .alert-actions");
  if (!bar || !sections.some((section) => section.days?.some((day) => day.seats > 0))) return;

  const label = document.createElement("label");
  label.className = "checkbox seats-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = true;
  label.append(input, "Mostrar assentos");
  bar.appendChild(label);

  input.addEventListener("change", () => {
    for (const section of sections) {
      if (input.checked) seatsHidden.delete(section.days);
      else seatsHidden.add(section.days);
    }
    card.root.classList.toggle("hide-seats", !input.checked);
    card.root.dispatchEvent(new CustomEvent("alert-dates-changed"));
  });
}

// Google Sheets may be down or unconfigured; the local CSV always exists when
// there was a flight. Showing the path avoids the "where is the sheet?" question.
function showLocalFile(card, path, label) {
  if (!path) return;
  const block = document.createElement("p");
  block.className = "spreadsheet-link";
  setIconLabel(block, "file", `Planilha da ${label} em ${path}`);
  card.root.appendChild(block);
}

function showSpreadsheetLink(card, url, label) {
  if (!url) return;
  const block = document.createElement("p");
  block.className = "spreadsheet-link";
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener";
  setIconLabel(link, "sheet", `Planilha da ${label}`);
  block.append(link);
  card.root.appendChild(block);
}

// One direction per job (the endpoint is one-way), all three cabins together.
async function startSmilesSearch(origin, destination, ceilings, roundTrip, period, guided, session) {
  session = session || newSession("smiles", [origin, destination, ceilings, roundTrip, period, guided]);
  const card = createJobCard(smilesQueue, { program: "Smiles", detail: guided ? "guiada pelo Seats Aero" : undefined, origin, destination, roundTrip });
  const partialNotices = [];
  const notices = [];
  const legBodies = LEG_BODIES_BY_SOURCE.smiles([origin, destination, ceilings, roundTrip, period, guided]);

  try {
    const outbound = await runOnServer(
      card,
      { source: "smiles", ...legBodies[0] },
      roundTrip ? "Buscando ida…" : "Buscando…",
      session,
    );
    const outboundLegs = outbound.result;
    if (outbound.partialNotice) partialNotices.push(outbound.partialNotice);
    for (const notice of outbound.notices || []) notices.push(roundTrip ? `Ida: ${notice}` : notice);
    renderLegSections(card.resultEl, roundTrip ? `Ida: ${origin} → ${destination}` : `${origin} → ${destination}`, outboundLegs[0].sections, outbound.searchId);
    recordLegForCopy(card, outboundLegs[0].sections);

    let returnLegs = null;
    let returnSpreadsheetUrl = null;
    let returnSearchId = null;
    if (roundTrip) {
      const inbound = await runOnServer(
        card,
        { source: "smiles", ...legBodies[1] },
        "Buscando volta…",
        session,
      );
      returnLegs = inbound.result;
      returnSpreadsheetUrl = inbound.spreadsheetUrl;
      returnSearchId = inbound.searchId;
      if (inbound.partialNotice) partialNotices.push(inbound.partialNotice);
      for (const notice of inbound.notices || []) notices.push(`Volta: ${notice}`);
      renderLegSections(card.resultEl, `Volta: ${destination} → ${origin}`, returnLegs[0].sections, inbound.searchId);
      recordLegForCopy(card, returnLegs[0].sections);
    }

    markFinished(card, partialNotices);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, [...partialNotices, ...notices]);
    updateCardActions(card);
    showSpreadsheetLink(card, outbound.spreadsheetUrl, roundTrip ? "ida" : "busca");
    showSpreadsheetLink(card, returnSpreadsheetUrl, "volta");

    showAlertButtons(card, "SMILES", origin, destination, smilesAlertOptions(outboundLegs[0].sections, returnLegs?.[0].sections));

    const legs = [{ label: roundTrip ? `Ida: ${origin} → ${destination}` : `${origin} → ${destination}`, searchId: outbound.searchId }];
    if (roundTrip) legs.push({ label: `Volta: ${destination} → ${origin}`, searchId: returnSearchId });
    if (legs.every((leg) => leg.searchId)) addFlightFilter(card, { origin, destination, ceilings, legs });
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

// The portal calls Smiles' "Conforto" by its own name, "Premium Economy".
function smilesAlertOptions(outboundSections, returnSections) {
  const sectionOf = (sections, label) => sections?.find((section) => section.label === label);
  return [
    { cabinClass: "Econômica", outbound: sectionOf(outboundSections, "Econômica"), inbound: sectionOf(returnSections, "Econômica") },
    { cabinClass: "Premium Economy", outbound: sectionOf(outboundSections, "Conforto"), inbound: sectionOf(returnSections, "Conforto") },
    { cabinClass: "Executiva", outbound: sectionOf(outboundSections, "Executiva"), inbound: sectionOf(returnSections, "Executiva") },
  ];
}

// Replaces the spreadsheet step: filter the search's flights by who operates
// them, stops and miles, and the card's dates, copy text and alerts follow. The
// server filters and rebuilds the dates with the search's own rules.
const SMILES_FILTER_CABINS = [
  ["economy", "Econômica"],
  ["premium", "Conforto"],
  ["business", "Executiva"],
];
let flightFilterCount = 0;
const FILTER_TYPING_MS = 500;

async function filterSmilesLeg(searchId, filter) {
  const response = await apiFetch(`/api/smiles/flights/${encodeURIComponent(searchId)}/filter`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(filter),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || "Falha ao filtrar os voos da busca.");
  return body;
}

function addFlightFilter(card, ctx) {
  const id = `flight-filter-${++flightFilterCount}`;
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "action-button";
  toggle.textContent = "Filtrar voos";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", id);
  card.minimizeButton.before(toggle);

  const panel = document.createElement("form");
  panel.id = id;
  panel.className = "flight-filter";
  panel.noValidate = true;
  panel.hidden = true;
  const milesFields = SMILES_FILTER_CABINS.map(
    ([cabin, label]) => `
      <div class="field flight-filter-range" role="group" aria-labelledby="${id}-${cabin}-label">
        <span class="flight-filter-range-label" id="${id}-${cabin}-label">${label} (K)</span>
        <div class="flight-filter-range-inputs">
          <input name="${cabin}-min" type="number" min="1" step="any" placeholder="mín." aria-label="${label}, mínimo em mil milhas" autocomplete="off" />
          <span aria-hidden="true">a</span>
          <input name="${cabin}-max" type="number" min="1" step="any" placeholder="máx." aria-label="${label}, máximo em mil milhas" autocomplete="off" />
        </div>
        <div class="flight-filter-values" data-cabin="${cabin}" aria-label="Valores dos voos de ${label}"></div>
      </div>`,
  ).join("");
  panel.innerHTML = `
    <fieldset class="flight-filter-carriers">
      <legend>Operado por</legend>
      <div class="flight-filter-options"><span class="flight-filter-hint">Carregando as companhias…</span></div>
      <p class="flight-filter-hint">Sem nenhuma marcada, valem todas. Com alguma marcada, só entram voos em que todos os trechos são operados por elas.</p>
    </fieldset>
    <div class="flight-filter-fields">
      <div class="field">
        <label for="${id}-stops">Conexões</label>
        <select id="${id}-stops" name="maxStops">
          <option value="">Qualquer</option>
          <option value="0">Só voo direto</option>
          <option value="1">Até 1 conexão</option>
          <option value="2">Até 2 conexões</option>
        </select>
      </div>
      ${milesFields}
    </div>
    <p class="flight-filter-hint flight-filter-ceiling" hidden></p>
    <div class="flight-filter-actions">
      <button type="button" class="action-button flight-filter-clear">Limpar</button>
      <button type="button" class="action-button flight-filter-hide">Minimizar filtros</button>
      <span class="flight-filter-status" role="status"></span>
    </div>`;
  card.noticeEl.before(panel);

  const options = panel.querySelector(".flight-filter-options");
  const status = panel.querySelector(".flight-filter-status");
  const ceilingNote = panel.querySelector(".flight-filter-ceiling");
  const searchCeilings = SMILES_FILTER_CABINS.filter(([cabin]) => ctx.ceilings?.[cabin]).map(
    ([cabin, label]) => `${label} ${ctx.ceilings[cabin] / 1000}K`,
  );
  if (searchCeilings.length) {
    // The sweep only fetched the flights of days under the search's ceiling.
    ceilingNote.textContent = `A busca detalhou apenas os dias abaixo do teto (${searchCeilings.join(", ")}). Um máximo acima desse valor não inclui dias novos.`;
    ceilingNote.hidden = false;
  }

  const readFilter = () => {
    const form = new FormData(panel);
    const carriers = form.getAll("carrier");
    const filter = {};
    if (carriers.length) filter.carriers = carriers;
    if (form.get("maxStops") !== "") filter.maxStops = Number(form.get("maxStops"));
    const miles = {};
    for (const [cabin] of SMILES_FILTER_CABINS) {
      const range = {};
      for (const bound of ["min", "max"]) {
        const value = parseFloat(form.get(`${cabin}-${bound}`));
        if (Number.isFinite(value) && value > 0) range[bound] = Math.round(value * 1000);
      }
      if (Object.keys(range).length) miles[cabin] = range;
    }
    if (Object.keys(miles).length) filter.miles = miles;
    return filter;
  };

  const run = async (filter) => {
    status.textContent = "Filtrando…";
    const results = await Promise.all(ctx.legs.map((leg) => filterSmilesLeg(leg.searchId, filter)));
    return results;
  };

  // The cheapest cabin the airline flies on its own, so its chip says what it costs.
  const startingPrice = (from) => {
    const found = SMILES_FILTER_CABINS.find(([cabin]) => from[cabin] != null);
    if (!found) return "";
    const [cabin, label] = found;
    return `, a partir de ${integerFormat.format(from[cabin])}${cabin === "economy" ? "" : ` na ${label}`}`;
  };

  // Rebuilt on every change (the starting prices follow the stops), keeping what was checked.
  const showCarriers = (results) => {
    const checked = new Set(new FormData(panel).getAll("carrier"));
    const byCode = new Map();
    for (const option of results.flatMap((result) => result.carrierOptions)) {
      const known = byCode.get(option.code);
      const from = { ...known?.from };
      for (const [cabin, miles] of Object.entries(option.from)) from[cabin] = Math.min(from[cabin] ?? miles, miles);
      byCode.set(option.code, { ...option, from, flights: (known?.flights ?? 0) + option.flights });
    }
    options.replaceChildren(
      ...[...byCode.values()]
        .sort((a, b) => b.flights - a.flights)
        .map((option) => {
          const label = document.createElement("label");
          label.className = "flight-filter-carrier";
          const input = document.createElement("input");
          input.type = "checkbox";
          input.name = "carrier";
          input.value = option.code;
          input.checked = checked.has(option.code);
          const code = document.createElement("strong");
          code.textContent = option.code;
          const name = document.createElement("span");
          name.textContent = `${option.name} (${plural(option.flights, "voo", "voos")}${startingPrice(option.from)})`;
          label.append(input, code, name);
          return label;
        }),
    );
    const unknown = results.reduce((total, result) => total + result.flightsWithoutCarrier, 0);
    if (unknown > 0) {
      const note = document.createElement("span");
      note.className = "flight-filter-hint";
      note.textContent = `${plural(unknown, "voo", "voos")} sem operador informado: incluídos apenas sem companhia marcada.`;
      options.append(note);
    }
  };

  // Like the spreadsheet's filter by values: every price there is, to pick a
  // limit from. A click makes that value the cabin's maximum.
  const showMilesValues = (results) => {
    for (const list of panel.querySelectorAll(".flight-filter-values")) {
      const cabin = list.dataset.cabin;
      const byMiles = new Map();
      for (const option of results.flatMap((result) => result.milesOptions[cabin])) {
        byMiles.set(option.miles, (byMiles.get(option.miles) ?? 0) + option.flights);
      }
      const maxInput = panel.querySelector(`input[name="${cabin}-max"]`);
      list.replaceChildren(
        ...[...byMiles.entries()]
          .sort(([a], [b]) => a - b)
          .map(([miles, flights]) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "flight-filter-value";
            button.title = "Usar como máximo";
            const value = document.createElement("span");
            value.textContent = integerFormat.format(miles);
            const count = document.createElement("span");
            count.className = "flight-filter-value-count";
            count.textContent = plural(flights, "voo", "voos");
            button.append(value, count);
            button.addEventListener("click", () => {
              maxInput.value = String(miles / 1000);
              maxInput.dispatchEvent(new Event("change", { bubbles: true }));
            });
            return button;
          }),
      );
      if (byMiles.size === 0) {
        const empty = document.createElement("span");
        empty.className = "flight-filter-hint";
        empty.textContent = "Nenhum voo nessa cabine.";
        list.append(empty);
      }
    }
  };

  const setOpen = (open) => {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "Esconder filtros" : "Filtrar voos";
  };

  toggle.addEventListener("click", async () => {
    setOpen(panel.hidden);
    if (panel.hidden || card.flightFilterLoaded) return;
    card.flightFilterLoaded = true;
    try {
      const results = await run({});
      showCarriers(results);
      showMilesValues(results);
      status.textContent = "";
    } catch (err) {
      card.flightFilterLoaded = false;
      options.replaceChildren();
      status.textContent = err.message;
    }
  });

  // Applied on every change, so picking an airline at once shows its prices.
  // Only the latest answer is drawn: an older one arriving late must not win.
  let latest = 0;
  const apply = async (filter, appliedText) => {
    const mine = ++latest;
    try {
      const results = await run(filter);
      if (mine !== latest) return;
      redrawSmilesCard(card, ctx, results);
      showCarriers(results);
      showMilesValues(results);
      status.textContent = appliedText;
    } catch (err) {
      if (mine === latest) status.textContent = err.message;
    }
  };

  const applyCurrent = () => {
    const filter = readFilter();
    apply(
      filter,
      Object.keys(filter).length
        ? "Filtro aplicado às datas, à cópia e aos alertas abaixo. Datas removidas manualmente foram restauradas."
        : "Sem filtro: todas as datas da busca.",
    );
  };

  let typing = null;
  panel.addEventListener("change", applyCurrent);
  // Typed limits wait for a pause, so "372,5" is not filtered as 3, 37 and 372 first.
  panel.addEventListener("input", (event) => {
    if (event.target.type !== "number") return;
    clearTimeout(typing);
    typing = setTimeout(applyCurrent, FILTER_TYPING_MS);
  });
  panel.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(typing);
    applyCurrent();
  });
  panel.querySelector(".flight-filter-clear").addEventListener("click", () => {
    panel.reset();
    clearTimeout(typing);
    applyCurrent();
  });
  panel.querySelector(".flight-filter-hide").addEventListener("click", () => {
    setOpen(false);
    toggle.focus();
  });
}

function redrawSmilesCard(card, ctx, results) {
  card.resultEl.replaceChildren();
  card.copyLegs = [];
  ctx.legs.forEach((leg, index) => {
    renderLegSections(card.resultEl, leg.label, results[index].sections);
    recordLegForCopy(card, results[index].sections);
  });
  card.root.querySelector(":scope > .alert-actions")?.remove();
  markAlertsOutdated(card);
  showAlertButtons(card, "SMILES", ctx.origin, ctx.destination, smilesAlertOptions(results[0].sections, results[1]?.sections));
  updateCardActions(card);
}

// After a search, each cabin with availability becomes a "generate alert"
// button: the server renders the portal's official card and the WhatsApp
// caption, and returns the images ready to forward to the group.

// Min/max across both directions: the caption shows a single range.
function milesRange(outbound, inbound) {
  const mins = [outbound?.min, inbound?.min].filter((value) => value != null);
  const maxes = [outbound?.max, inbound?.max].filter((value) => value != null);
  return {
    minK: mins.length ? Math.min(...mins) : null,
    maxK: maxes.length ? Math.max(...maxes) : null,
  };
}

function hasDays(section) {
  return (section?.days?.length || 0) > 0;
}

async function requestAlert(body) {
  const response = await apiFetch("/api/alerts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const alert = await response.json();
  if (!response.ok) throw new Error(alert.error || "Falha ao gerar o alerta.");
  return alert;
}

// options: [{ cabinClass, outbound, inbound }]; only cabins with some availability become buttons.
// Who flies the dates going into the alert (dates taken out by hand excluded),
// so the alert names that airline. Only Smiles days carry it; an older card
// without it keeps the program's default airline.
function operatorsOf(sections) {
  const days = sections.filter(hasDays).flatMap((section) => section.days);
  if (days.length === 0 || days.some((day) => day.carriers === undefined)) return {};
  if (days.some((day) => day.carriers === null)) {
    throw new Error("Alerta com datas de voos sem companhia informada. Filtre os voos por companhia para o alerta indicar a operadora.");
  }
  const byCode = new Map(days.flatMap((day) => day.carriers).map((carrier) => [carrier.code, carrier]));
  return { operators: [...byCode.values()] };
}

// AAdvantage also sells its partners' flights, and AA's calendar never says
// whose they are. Whoever makes the alert picks the airline; a hub AA does not
// fly to only preselects it, shown as a suggestion.
const AA_OPERATORS = [
  { code: "AA", name: "American Airlines" },
  { code: "EY", name: "Etihad Airways" },
  { code: "QR", name: "Qatar Airways" },
  { code: "BA", name: "British Airways" },
  { code: "IB", name: "Iberia" },
  { code: "JL", name: "Japan Airlines" },
  { code: "CX", name: "Cathay Pacific" },
  { code: "QF", name: "Qantas" },
  { code: "AY", name: "Finnair" },
  { code: "AT", name: "Royal Air Maroc" },
];
const AA_PARTNER_HUBS = { AUH: "EY", DOH: "QR" };

function aaOperatorPicker(origin, destination, onChange) {
  const hub = [origin, destination].find((airport) => AA_PARTNER_HUBS[airport]);
  const suggested = hub ? AA_OPERATORS.find((operator) => operator.code === AA_PARTNER_HUBS[hub]) : null;
  const field = document.createElement("label");
  field.className = "alert-operator";
  field.append("Voo operado por");
  const select = document.createElement("select");
  for (const operator of AA_OPERATORS) select.add(new Option(operator.name, operator.code));
  select.value = suggested?.code ?? "AA";
  const hint = document.createElement("span");
  hint.className = "alert-operator-hint";
  const describe = () => {
    hint.textContent = suggested && select.value === suggested.code ? `sugerido: a American não voa de ${hub}` : "";
  };
  describe();
  select.addEventListener("change", () => {
    describe();
    onChange(select.value === "AA" ? null : AA_OPERATORS.find((operator) => operator.code === select.value));
  });
  field.append(select, hint);
  return { field, initial: suggested };
}

const MAX_CONNECTIONS = 4;

function parseConnections(text) {
  const codes = [...new Set(text.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean))];
  const invalid = codes.filter((code) => !/^[A-Z]{3}$/.test(code));
  if (invalid.length > 0) throw new Error(`Conexão "${invalid.join(", ")}" não é código de aeroporto. Escreva como MIA, DFW.`);
  if (codes.length > MAX_CONNECTIONS) throw new Error(`No máximo ${MAX_CONNECTIONS} aeroportos de conexão no alerta.`);
  return codes;
}

// Where the flight connects, typed here or suggested by the search; empty is a
// direct flight. The portal prints "Conexão em Miami (MIA) ou Dallas (DFW)" on
// the card and in the caption.
function connectionField(card, bar, suggestion = null) {
  const field = document.createElement("label");
  field.className = "alert-operator alert-connection";
  field.append("Conexão em");
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "voo direto";
  input.size = 14;
  input.autocapitalize = "characters";
  input.value = suggestion?.codes.join(", ") ?? "";
  input.setAttribute("aria-label", "Aeroportos de conexão, como MIA, DFW. Vazio para voo direto");
  const hint = document.createElement("span");
  hint.className = "alert-operator-hint";
  hint.textContent = suggestion?.note ?? "";
  input.addEventListener("input", () => {
    hint.textContent = "";
    card.root.dispatchEvent(new CustomEvent("alert-dates-changed"));
  });
  field.append(input, hint);
  bar.appendChild(field);
  bar.connections = () => parseConnections(input.value);
}

function withConnections(request, bar) {
  const connections = bar.connections?.() ?? [];
  return connections.length > 0 ? { ...request, connections } : request;
}

function showAlertButtons(card, source, origin, destination, options) {
  const withData = options.filter((option) => hasDays(option.outbound) || hasDays(option.inbound));
  if (withData.length === 0) return;

  const bar = document.createElement("div");
  bar.className = "alert-actions";
  const label = document.createElement("span");
  label.className = "alert-label";
  label.textContent = "Alerta pro grupo:";
  bar.appendChild(label);
  bar.operator = null;

  for (const option of withData) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "alert-button";
    const buttonLabel = option.buttonLabel ?? option.cabinClass;
    setAlertButtonState(button, buttonLabel, "idle");
    button.addEventListener("click", async () => {
      button.disabled = true;
      setAlertButtonState(button, buttonLabel, "busy");
      try {
        const outbound = keptSection(option.outbound);
        const inbound = keptSection(option.inbound);
        if (!hasDays(outbound) && !hasDays(inbound)) {
          throw new Error(`Todas as datas de ${buttonLabel} removidas do alerta.`);
        }
        const request = {
          source: option.source ?? source,
          origin,
          destination,
          cabinClass: option.cabinClass,
          ...milesRange(outbound, inbound),
          outboundText: hasDays(outbound) ? outbound.text : "",
          returnText: hasDays(inbound) ? inbound.text : "",
          ...(bar.operator ? { operators: [bar.operator] } : operatorsOf([outbound, inbound])),
          ...(option.tip && { tip: option.tip }),
        };
        const partners = bar.partnersFor?.(option.cabinClass) ?? [];
        if (partners.length > 0) request.programs = partners;
        const withConnection = withConnections(request, bar);
        showGeneratedAlert(card, await requestAlert(withConnection), withConnection);
        setAlertButtonState(button, buttonLabel, "done");
      } catch (err) {
        setAlertButtonState(button, buttonLabel, "idle");
        showNotice(card.noticeEl, err.message || "Falha ao gerar o alerta.");
      } finally {
        button.disabled = false;
      }
    });
    // The alert already on screen no longer matches the dates: back to idle so it gets generated again.
    card.root.addEventListener("alert-dates-changed", () => {
      if (button.isConnected && !button.disabled) setAlertButtonState(button, buttonLabel, "idle");
    });
    bar.appendChild(button);
  }
  // At the top, right under the header: generating the alert is what happens as
  // soon as the search ends, and at the bottom it sat behind months of results.
  card.root.querySelector(".job-header").after(bar);
  if (source === "aa") {
    const picker = aaOperatorPicker(origin, destination, (operator) => {
      bar.operator = operator;
      card.root.dispatchEvent(new CustomEvent("alert-dates-changed"));
      showPartnerPrograms(card, bar, source, origin, destination, withData);
    });
    bar.operator = picker.initial;
    bar.appendChild(picker.field);
  }
  connectionField(card, bar);
  showPartnerPrograms(card, bar, source, origin, destination, withData);
  return bar;
}

// Other programs that book the same airline, from the alert portal: the ones
// the team already used on its routes (with the value, when the portal has this
// very route) and the ones in its partner map. Inside the alert bar, so it goes
// away with it.
async function showPartnerPrograms(card, bar, source, origin, destination, options) {
  bar.querySelector(".partner-programs")?.remove();
  bar.partnersFor = undefined;
  const holder = document.createElement("details");
  holder.className = "partner-programs card-fold";
  holder.hidden = true;
  bar.appendChild(holder);
  try {
    // The Seats Aero programs decide which partners get a "Conferir" button.
    await loadSeatsAeroOptions().catch((err) => console.debug("Programas do Seats Aero não carregaram:", err));
    const results = await Promise.all(options.map((option) => fetchPartnerPrograms(option.source ?? source, origin, destination, option, bar.operator)));
    if (!holder.isConnected) return;
    renderPartnerPrograms(card, bar, holder, results.filter(Boolean));
  } catch (err) {
    const failure = document.createElement("p");
    failure.className = "partner-programs";
    failure.textContent = `Programas parceiros indisponíveis: ${err.message}`;
    holder.replaceWith(failure);
  }
}

async function fetchPartnerPrograms(source, origin, destination, option, chosenOperator = null) {
  let operators;
  try {
    operators = chosenOperator ? [chosenOperator] : (operatorsOf([option.outbound, option.inbound]).operators ?? []);
  } catch {
    // Days without a known operator: naming the airline would be a guess.
    return null;
  }
  const params = new URLSearchParams({ source, origin, destination, cabin: option.cabinClass });
  if (operators.length > 0) params.set("operators", operators.map((operator) => operator.code).join(","));
  const response = await apiFetch(`/api/portal/programs?${params}`);
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.message || body?.error || `o servidor respondeu HTTP ${response.status}`);
  const mins = [option.outbound, option.inbound].filter(hasDays).map((section) => section.min).filter((value) => value != null);
  return {
    cabin: option.cabinClass,
    origin,
    destination,
    roundTrip: hasDays(option.inbound),
    searchMinK: mins.length > 0 ? Math.min(...mins) : null,
    searchMaxK: (() => {
      const maxes = [option.outbound, option.inbound].filter(hasDays).map((section) => section.max).filter((value) => value != null);
      return maxes.length > 0 ? Math.max(...maxes) : null;
    })(),
    checkDates: cheapestDates(option.outbound, 3),
    airlines: body.airlines,
  };
}

const CABIN_BY_PORTAL_NAME = { "Econômica": "economy", "Premium Economy": "premium", Executiva: "business", "Primeira Classe": "first" };
const IBERIA_CABIN_BY_PORTAL_NAME = { "Econômica": "ECONOMY", "Premium Economy": "PREMIUMTOURIST", Executiva: "BUSINESS", "Primeira Classe": "FIRST" };

// The bot's own search for each program it searches live; any other program
// the Seats Aero tab serves goes there. The form is only filled: searching
// spends quota, so the click on Buscar stays with the person.
const PROGRAM_SEARCHES = {
  "American Airlines AAdvantage": (cabin) => ({ tab: "aa", prefix: "aa", fill: () => (aaCabinSelect.value = CABIN_BY_PORTAL_NAME[cabin] ?? aaCabinSelect.value) }),
  "Iberia Club": (cabin) => ({ tab: "iberia", prefix: "iberia", fill: () => (document.getElementById("iberia-cabin").value = IBERIA_CABIN_BY_PORTAL_NAME[cabin] ?? "") }),
  Smiles: () => ({ tab: "smiles", prefix: "smiles" }),
  "Qatar Privilege Club": () => ({ tab: "qatar", prefix: "qatar" }),
  "TAP Miles & Go": () => ({ tab: "tap", prefix: "tap-calendar" }),
  "LATAM Pass": () => ({ tab: "latam", prefix: "latam" }),
};

function programSearch(programName, cabin) {
  if (PROGRAM_SEARCHES[programName]) return PROGRAM_SEARCHES[programName](cabin);
  const seatsAero = seatsAeroOptions?.programs.find((program) => program.name === programName);
  if (!seatsAero) return null;
  return {
    tab: "seatsaero",
    prefix: "seatsaero",
    fill: () => {
      seatsaeroCarrierSelect.value = "";
      checkSeatsAeroPrograms([seatsAero.id]);
      seatsaeroCabinSelect.value = CABIN_BY_PORTAL_NAME[cabin] ?? seatsaeroCabinSelect.value;
    },
  };
}

function openProgramSearch(search, origin, destination) {
  const originInput = document.getElementById(`${search.prefix}-origin`);
  originInput.value = origin;
  document.getElementById(`${search.prefix}-destination`).value = destination;
  search.fill?.();
  activateTab(search.tab);
  originInput.focus();
  originInput.scrollIntoView({ block: "center" });
}

// The dates of the section's lowest value, spread across the year.
function cheapestDates(section, count) {
  if (!hasDays(section)) return [];
  const cheapest = section.days.filter((day) => day.valueK === section.min);
  const pool = cheapest.length > 0 ? cheapest : section.days;
  if (pool.length <= count) return pool.map((day) => day.date);
  return Array.from({ length: count }, (_, i) => pool[Math.round((i * (pool.length - 1)) / (count - 1))].date);
}

function formatPortalMiles(miles, unit) {
  const value = Number(miles);
  if (!Number.isFinite(value)) return `${miles} ${unit}`;
  return value >= 1000 ? `${Math.round(value / 100) / 10}K ${unit}` : `${miles} ${unit}`;
}

// "no alerta" plus the value in K, per cabin: what the alert button sends as
// the alert's other programs. The portal's value for this route comes filled in.
function partnerPick(card, program, cabin, labelCabin, portalValue, estimate, searchMinK, searchMaxK) {
  const pick = document.createElement("span");
  pick.className = "partner-pick";
  const label = document.createElement("label");
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  label.className = "partner-include";
  label.append(checkbox, labelCabin ? `no alerta (${cabin})` : "no alerta");
  const input = document.createElement("input");
  input.type = "number";
  input.min = "0.5";
  input.step = "0.5";
  input.placeholder = "K";
  input.className = "partner-value-input";
  input.setAttribute("aria-label", `Valor de ${program.name} em K ${program.unit}${labelCabin ? `, ${cabin}` : ""}`);
  // The top of the range: without it a partner would show only the off-peak
  // value while the searched program shows "35k a 47,5k".
  const maxInput = document.createElement("input");
  maxInput.type = "number";
  maxInput.min = "0.5";
  maxInput.step = "0.5";
  maxInput.placeholder = "máx.";
  maxInput.className = "partner-value-input";
  maxInput.setAttribute("aria-label", `Valor máximo de ${program.name} em K ${program.unit}, opcional`);
  const until = document.createElement("span");
  until.className = "partner-until";
  until.textContent = "a";
  const value = Number(portalValue?.miles);
  const unit = document.createElement("span");
  unit.className = "partner-unit";
  unit.textContent = `K ${program.unit}`;
  if (Number.isFinite(value) && value >= 1000) {
    input.value = String(value / 1000);
  } else if (estimate) {
    const estimatedK = estimate.kind === "fixed" ? estimate.miles / 1000 : searchMinK;
    if (estimatedK != null) {
      input.value = String(estimatedK);
      if (estimate.kind === "same_as_search" && searchMaxK != null && searchMaxK > estimatedK) maxInput.value = String(searchMaxK);
      const tag = document.createElement("span");
      tag.className = "partner-estimate";
      tag.textContent = "estimativa";
      tag.title = estimate.note;
      unit.append(" ", tag);
    }
  }
  const changed = () => card.root.dispatchEvent(new CustomEvent("alert-dates-changed"));
  checkbox.addEventListener("change", changed);
  for (const field of [input, maxInput]) {
    field.addEventListener("input", () => {
      if (input.value) checkbox.checked = true;
      changed();
    });
  }
  pick.append(label, input, until, maxInput, unit);
  return {
    pick,
    cabin,
    name: program.name,
    fill(k, maxK = null) {
      input.value = String(k);
      maxInput.value = maxK != null && maxK > k ? String(maxK) : "";
      checkbox.checked = true;
      pick.closest(".partner-row")?.removeAttribute("hidden");
      pick.closest("details")?.setAttribute("open", "");
      changed();
    },
    // What the summary line shows, so a closed section never hides what goes into the alert.
    peek() {
      if (!checkbox.checked) return null;
      const range = maxInput.value ? `${input.value || "?"} a ${maxInput.value}` : input.value || "?";
      return `${program.name} ${range}K`;
    },
    prefilled: () => checkbox.checked || input.value !== "",
    read() {
      if (!checkbox.checked) return null;
      const k = parseFloat(input.value);
      if (!(k > 0)) throw new Error(`Preencha o valor de ${program.name} (em K) para ele entrar no alerta.`);
      const maxK = parseFloat(maxInput.value);
      if (maxInput.value && !(maxK > k)) throw new Error(`O máximo de ${program.name} precisa ser maior que o mínimo, ou ficar vazio.`);
      return { name: program.name, miles: Math.round(k * 1000), unit: program.unit, ...(maxK > k && { milesMax: Math.round(maxK * 1000) }) };
    },
  };
}

// An optional check of the estimate on three of the card's dates: some routes
// Iberia does not sell at all (GRU → AKL). Iberia's search shows flights and
// seats, not prices, so a match ticks the value from the card's own search.
// Days that failed never count as "no flight": a broken check says it broke.
function iberiaCheckVerdict(days, airline, filled) {
  const failed = days.filter((day) => day.error);
  const found = days.filter((day) => !day.error && day.matching > 0);
  if (found.length > 0) {
    return {
      state: "ok",
      text: `Iberia vende o trecho com voo da ${airline}. ${filled ? "Iberia incluída no alerta com o valor da busca." : "Preencha o valor para incluir no alerta."}`,
    };
  }
  if (failed.length === days.length) {
    const reasons = [...new Set(failed.map((day) => day.error))];
    return { state: "failed", text: `Iberia: conferência não concluída. ${reasons.join(" / ")} Nenhum valor preenchido.` };
  }
  if (failed.length > 0) {
    return {
      state: "warn",
      text: `${plural(days.length - failed.length, "data conferida", "datas conferidas")} sem voo da ${airline}; ${plural(failed.length, "data com falha", "datas com falha")}. Nenhum valor preenchido.`,
    };
  }
  return { state: "warn", text: `Iberia: nenhum voo da ${airline} nas datas conferidas. Mantenha a Iberia fora do alerta.` };
}

function iberiaCheckDay(day, airline) {
  const item = document.createElement("li");
  const when = document.createElement("span");
  when.className = "partner-check-date";
  when.textContent = day.date.split("-").reverse().slice(0, 2).join("/");
  const what = day.error
    ? "falhou"
    : day.matching === 0
      ? `sem voo da ${airline}`
      : `${plural(day.matching, "voo", "voos")}${day.seats ? `, até ${plural(day.seats, "assento", "assentos")}` : ""}`;
  item.dataset.state = day.error ? "failed" : day.matching === 0 ? "warn" : "ok";
  item.append(when, ` ${what}`);
  return item;
}

function iberiaCheck(airline, result, entry, estimate) {
  const carriers = (seatsAeroOptions?.carriers ?? []).find((carrier) => carrier.name === airline)?.codes ?? [];
  if (carriers.length === 0 || result.checkDates.length === 0) return null;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "partner-check-button";
  button.textContent = `Conferir na Iberia (${plural(result.checkDates.length, "data", "datas")})`;
  button.title = `${estimate.note}. Executa ${result.checkDates.length} buscas na Iberia com o Chrome do bot.`;
  const panel = document.createElement("div");
  panel.className = "partner-check-result";
  panel.setAttribute("role", "status");
  panel.hidden = true;
  const verdict = document.createElement("p");
  verdict.className = "partner-check-verdict";
  const days = document.createElement("ul");
  days.className = "partner-check-days";
  panel.append(verdict, days);

  const show = (state, text, dayItems = []) => {
    panel.hidden = false;
    panel.dataset.state = state;
    verdict.textContent = text;
    days.replaceChildren(...dayItems);
    days.hidden = dayItems.length === 0;
  };
  button.addEventListener("click", async () => {
    button.disabled = true;
    show("running", `Iberia: conferindo ${plural(result.checkDates.length, "data", "datas")}. Duração estimada: alguns minutos.`);
    try {
      const response = await apiFetch("/api/iberia/route-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin: result.origin, destination: result.destination, dates: result.checkDates, carriers, cabin: IBERIA_CABIN_BY_PORTAL_NAME[result.cabin] }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) throw new Error(body?.message || body?.error || `HTTP ${response.status}`);
      const confirmed = body.days.some((day) => !day.error && day.matching > 0);
      const filled = confirmed && result.searchMinK != null;
      if (filled) entry.fill(result.searchMinK, result.searchMaxK);
      const { state, text } = iberiaCheckVerdict(body.days, airline, filled);
      const everyDayFailed = body.days.every((day) => day.error);
      show(state, text, everyDayFailed ? [] : body.days.map((day) => iberiaCheckDay(day, airline)));
      button.disabled = confirmed;
    } catch (err) {
      show("failed", `Iberia: falha na conferência. ${err.message}`);
      button.disabled = false;
    }
  });
  return { button, panel };
}

// Seats Aero only knows direct flights, so a route with a connection comes back
// empty for every program and says so instead of filling anything.
async function fillFromSeatsAero(results, airline, names, seatsAeroIds, picks) {
  const lines = [];
  let quota = null;
  for (const result of results) {
    const directions = [[result.origin, result.destination], ...(result.roundTrip ? [[result.destination, result.origin]] : [])];
    const lowest = new Map();
    for (const [origin, destination] of directions) {
      const response = await apiFetch("/api/seatsaero/partner-values", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin, destination, cabin: CABIN_BY_PORTAL_NAME[result.cabin], carrier: airline, programs: names.map((name) => seatsAeroIds.get(name)) }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.message || body?.error || `Seats Aero: erro HTTP ${response.status}.`);
      quota = body.quotaRemaining ?? quota;
      for (const value of body.values) {
        if (value.minK == null) continue;
        const known = lowest.get(value.name);
        lowest.set(value.name, {
          minK: Math.min(value.minK, known?.minK ?? Infinity),
          maxK: Math.max(value.maxK ?? value.minK, known?.maxK ?? -Infinity),
        });
      }
    }
    for (const name of names) {
      const found = lowest.get(name);
      const entry = picks.find((candidate) => candidate.cabin === result.cabin && candidate.name === name);
      if (found && entry) entry.fill(found.minK, found.maxK);
      lines.push(found ? `${name} ${found.minK}K${found.maxK > found.minK ? ` a ${found.maxK}K` : ""}` : `${name} sem vaga direta`);
    }
  }
  return `${lines.join(" · ")}.${quota != null ? ` Restam ${quota} buscas hoje no Seats Aero.` : ""}`;
}

// The programs the team uses most stay in view; the long tail waits behind a button.
const PARTNERS_SHOWN = 4;

function renderPartnerPrograms(card, bar, holder, results) {
  const picks = [];
  const byAirline = new Map();
  for (const result of results) {
    for (const { airline, programs } of result.airlines) {
      if (!byAirline.has(airline)) byAirline.set(airline, new Map());
      const known = byAirline.get(airline);
      for (const program of programs) {
        const entry = known.get(program.name) ?? { ...program, values: [] };
        if (program.thisRoute) entry.values.push({ ...program.thisRoute, cabin: result.cabin, origin: result.origin, destination: result.destination });
        entry.estimates = { ...entry.estimates, [result.cabin]: program.estimate };
        known.set(program.name, entry);
      }
    }
  }
  if (byAirline.size === 0) return;
  const severalCabins = new Set(results.map((result) => result.cabin)).size > 1;

  holder.innerHTML = "";
  const airlines = [...byAirline].filter(([, programs]) => programs.size > 0).map(([airline]) => airline);
  const summary = document.createElement("summary");
  summary.className = "card-fold-title";
  const summaryLabel = document.createElement("span");
  summaryLabel.textContent = `Outros programas que emitem ${airlines.join(" e ")}`;
  const summaryState = document.createElement("span");
  summaryState.className = "card-fold-state";
  summary.append(summaryLabel, summaryState);
  holder.appendChild(summary);
  for (const [airline, programs] of byAirline) {
    if (programs.size === 0) continue;
    const title = document.createElement("p");
    title.className = "partner-programs-title";
    title.textContent = airline;
    title.hidden = airlines.length < 2;
    const list = document.createElement("ul");
    list.className = "partner-programs-list";
    const ordered = [...programs.values()].sort(
      (a, b) => Number(b.values.length > 0) - Number(a.values.length > 0) || b.routesInPortal - a.routesInPortal,
    );
    for (const program of ordered) {
      const item = document.createElement("li");
      item.className = "partner-row";
      const head = document.createElement("div");
      head.className = "partner-name";
      const name = document.createElement("strong");
      name.textContent = program.name;
      const facts = program.values.map((value) => {
        const where = value.reversed ? ` em ${value.destination} → ${value.origin}` : " nesta rota";
        return `${formatPortalMiles(value.miles, value.unit)}${where}${severalCabins ? ` (${value.cabin})` : ""}`;
      });
      if (program.routesInPortal > 0) facts.push(`usado em ${plural(program.routesInPortal, "rota", "rotas")} do portal`);
      if (program.inPartnerMap && program.routesInPortal === 0) facts.push("parceiro no mapa do portal");
      const detail = document.createElement("span");
      detail.className = "partner-meta";
      detail.textContent = facts.join(", ");
      head.append(name, detail);
      const values = document.createElement("div");
      values.className = "partner-values";
      const actions = document.createElement("div");
      actions.className = "partner-actions";
      const panels = [];
      for (const result of results) {
        const portalValue = program.values.find((value) => value.cabin === result.cabin && !value.reversed) ?? program.values.find((value) => value.cabin === result.cabin);
        const estimate = program.estimates?.[result.cabin];
        const entry = partnerPick(card, program, result.cabin, severalCabins, portalValue, estimate, result.searchMinK, result.searchMaxK);
        picks.push(entry);
        values.appendChild(entry.pick);
        if (program.name === "Iberia Club" && estimate?.kind === "same_as_search" && !portalValue) {
          const check = iberiaCheck(airline, result, entry, estimate);
          if (check) {
            actions.appendChild(check.button);
            panels.push(check.panel);
          }
        }
      }
      const search = programSearch(program.name, results[0].cabin);
      if (search) {
        const check = document.createElement("button");
        check.type = "button";
        check.className = "partner-check-button";
        check.textContent = search.tab === "seatsaero" ? "Abrir no Seats Aero" : "Abrir no bot";
        check.title = `Abre a busca de ${program.name} com ${results[0].origin} → ${results[0].destination} preenchido`;
        check.addEventListener("click", () => openProgramSearch(search, results[0].origin, results[0].destination));
        actions.appendChild(check);
      }
      item.append(head, values, actions, ...panels);
      item.classList.toggle("is-secondary", list.children.length >= PARTNERS_SHOWN && program.values.length === 0 && !Object.values(program.estimates ?? {}).some(Boolean));
      list.appendChild(item);
    }
    holder.append(title, list);
    const secondary = [...list.querySelectorAll(".partner-row.is-secondary")];
    if (secondary.length > 0) {
      for (const row of secondary) row.hidden = true;
      const more = document.createElement("button");
      more.type = "button";
      more.className = "partner-more";
      more.textContent = `Mostrar mais ${plural(secondary.length, "programa", "programas")}`;
      more.addEventListener("click", () => {
        for (const row of secondary) row.hidden = false;
        more.remove();
      });
      holder.appendChild(more);
    }
  }
  const seatsAeroIds = new Map((seatsAeroOptions?.programs ?? []).map((program) => [program.name, program.id]));
  const carriers = new Set((seatsAeroOptions?.carriers ?? []).map((carrier) => carrier.name));
  for (const airline of byAirline.keys()) {
    const askable = [...byAirline.get(airline).keys()].filter((name) => seatsAeroIds.has(name));
    if (askable.length === 0 || !carriers.has(airline)) continue;
    const row = document.createElement("p");
    row.className = "partner-programs-fetch";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button";
    button.textContent = `Buscar valores no Seats Aero${byAirline.size > 1 ? ` (${airline})` : ""}`;
    button.title = "Consome uma busca da cota do Seats Aero por trecho. Encontra apenas voos diretos.";
    const status = document.createElement("span");
    button.addEventListener("click", async () => {
      button.disabled = true;
      status.textContent = "Buscando…";
      try {
        status.textContent = await fillFromSeatsAero(results, airline, askable, seatsAeroIds, picks);
      } catch (err) {
        status.textContent = err.message;
      } finally {
        button.disabled = false;
      }
    });
    row.append(button, status);
    holder.appendChild(row);
  }

  bar.partnersFor = (cabin) => {
    const chosen = new Map();
    for (const entry of picks.filter((candidate) => candidate.cabin === cabin)) {
      const value = entry.read();
      if (value) chosen.set(value.name, value);
    }
    return [...chosen.values()];
  };
  const note = document.createElement("p");
  note.className = "partner-programs-note";
  note.textContent =
    "Valores do portal, como cadastrados. Marque \"no alerta\" para incluir o programa no alerta. O parceiro emite a companhia, mas pode não ter acesso ao mesmo assento: confira antes de anunciar.";
  holder.appendChild(note);
  const refreshSummary = () => {
    if (!holder.isConnected) return;
    const inAlert = picks.map((entry) => entry.peek()).filter(Boolean);
    summaryState.textContent = inAlert.length > 0 ? `no alerta: ${inAlert.join(", ")}` : `${plural(new Set(picks.map((entry) => entry.name)).size, "programa", "programas")}, nenhum no alerta`;
    summaryState.classList.toggle("is-on", inAlert.length > 0);
  };
  card.root.addEventListener("alert-dates-changed", refreshSummary);
  refreshSummary();
  holder.open = picks.some((entry) => entry.prefilled());
  holder.hidden = false;
}

// An "images + caption + copy" block, used for the main alert and the combinations one.
function appendCaption(block, label, caption) {
  if (label) {
    const labelEl = document.createElement("div");
    labelEl.className = "alert-caption-label";
    labelEl.textContent = label;
    block.appendChild(labelEl);
  }

  const captionEl = document.createElement("pre");
  captionEl.className = "alert-caption";
  captionEl.textContent = caption;
  block.appendChild(captionEl);

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button";
  const idleLabel = label ? `Copiar ${label.toLowerCase()}` : "Copiar legenda";
  copyButton.textContent = idleLabel;
  copyButton.addEventListener("click", () => copyToClipboard(copyButton, caption, idleLabel));
  block.appendChild(copyButton);
}

function alertBlock(title, images, caption, { returnCaption, returnCaptionError } = {}) {
  const block = document.createElement("div");
  block.className = "alert-result";

  if (title) {
    const titleEl = document.createElement("div");
    titleEl.className = "alert-title";
    titleEl.textContent = title;
    block.appendChild(titleEl);
  }

  const gallery = document.createElement("div");
  gallery.className = "alert-gallery";
  for (const [index, url] of images.entries()) {
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.download = url.split("/").pop();
    const image = document.createElement("img");
    image.src = url;
    image.width = 220;
    image.decoding = "async";
    image.alt = images.length > 1 ? `Card ${index + 1} de ${images.length} do alerta` : "Card do alerta";
    link.appendChild(image);
    gallery.appendChild(link);
  }
  block.appendChild(gallery);

  const hasReturn = Boolean(returnCaption || returnCaptionError);
  appendCaption(block, hasReturn ? "Legenda da ida" : "", caption);
  if (returnCaption) appendCaption(block, "Legenda da volta", returnCaption);
  if (returnCaptionError) {
    const error = document.createElement("p");
    error.className = "notice";
    error.textContent = returnCaptionError;
    block.appendChild(error);
  }

  return block;
}

function showGeneratedAlert(card, { images, caption, comboImage, comboCaption, returnCaption, returnCaptionError }, request) {
  // Combos only come when outbound and return dates cross: the alert sent after
  // the main one, with the combinations ready.
  const hasCombo = Boolean(comboImage);
  const main = alertBlock(hasCombo ? "Alerta principal" : "", images, caption, { returnCaption, returnCaptionError });
  appendMarkSent(main, request);
  insertAfterAlert(card, main);
  if (hasCombo) insertAfterAlert(card, alertBlock("Combinações ida + volta", [comboImage], comboCaption || ""));
}

// Generating is not sending: the alert only counts as sent, in the portal's log
// and in Reenvios, once someone says it went to the group.
function appendMarkSent(block, request) {
  const bar = document.createElement("div");
  bar.className = "mark-sent";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "action-button mark-sent-button";
  setIconLabel(button, "check", "Marcar como enviado");
  const status = document.createElement("span");
  status.className = "mark-sent-status";
  status.setAttribute("role", "status");
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Registrando no portal…";
    try {
      const response = await apiFetch("/api/portal/sent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body) throw new Error(body?.error || "O servidor não registrou o envio.");
      setIconLabel(button, "check", "Enviado");
      status.textContent =
        body.warning ||
        (body.matchedRoutes > 0
          ? (body.programsUpdated ? "Registrado no portal de alertas, com os valores dos programas atualizados no trecho." : "Registrado no portal de alertas.")
          : "Registrado no histórico do portal. Trecho, companhia e cabine sem cadastro no portal: fora de Reenvios e sem atualização de valores.");
    } catch (err) {
      button.disabled = false;
      status.textContent = err.message;
    }
  });
  bar.append(button, status);
  block.appendChild(bar);
}

function markAlertsOutdated(card) {
  for (const block of card.root.querySelectorAll(":scope > .alert-result:not(.alert-outdated)")) {
    block.classList.add("alert-outdated");
    const warning = document.createElement("p");
    warning.className = "alert-outdated-warning";
    warning.textContent = "Desatualizado: datas alteradas após este alerta. Gere novamente.";
    block.prepend(warning);
    const markSent = block.querySelector(".mark-sent-button");
    if (markSent) markSent.disabled = true;
  }
}

// Stacks generated blocks in order right under the bar that produced them, never
// after the result, which may have a year of dates in front.
function insertAfterAlert(card, block) {
  const previous = card.root.querySelectorAll(":scope > .alert-result");
  const anchor = previous.length ? previous[previous.length - 1] : card.root.querySelector(":scope > .alert-actions");
  if (anchor) anchor.after(block);
  else card.root.querySelector(".job-header").after(block);
}

// A clickable shortcut at the top of the card: each leg's cheapest day with its
// booking link. Every day stays clickable; this only saves scrolling a year of dates.
function showAaBookingShortcut(card, legs) {
  const rows = legs.map(({ label, section }) => ({ label, day: cheapestDayWithLink(section) })).filter(({ day }) => day);
  if (rows.length === 0) return;

  const block = document.createElement("details");
  block.className = "aa-booking-shortcut card-fold";

  const title = document.createElement("summary");
  title.className = "card-fold-title";
  const titleLabel = document.createElement("span");
  titleLabel.textContent = "Ir direto pra emissão";
  const titleState = document.createElement("span");
  titleState.className = "card-fold-state";
  titleState.textContent = rows.map(({ label, day }) => `${day.valueK}K ${label} ${formatShortDate(day.date)}`).join(", ");
  title.append(titleLabel, titleState);
  block.appendChild(title);

  for (const { label, day } of rows) {
    const row = document.createElement("div");
    row.className = "pair-row";

    const value = document.createElement("strong");
    value.className = "pair-value";
    value.textContent = `${day.valueK}K`;

    const dates = document.createElement("span");
    dates.className = "pair-dates";
    setFacts(dates, [label, formatShortDate(day.date)]);

    const link = document.createElement("a");
    link.className = "pair-open";
    link.href = day.link;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Abrir no site da American";

    row.append(value, dates, link);
    block.appendChild(row);
  }

  card.root.querySelector(".job-header").after(block);
}

// Ties keep the first one, the nearest: days come in chronological order.
function cheapestDayWithLink(section) {
  const withLink = (section?.days ?? []).filter((day) => day.link);
  if (withLink.length === 0) return null;
  return withLink.reduce((cheapest, day) => (day.valueK < cheapest.valueK ? day : cheapest));
}

// One cabin per search, one job per direction; no Upgrade tab (a single cabin never crosses another).
async function startAaSearch(origin, destination, cabin, maxStops, ceiling, roundTrip, passengers = 1, countSeats = false, session) {
  session = session || newSession("aa", [origin, destination, cabin, maxStops, ceiling, roundTrip, passengers, countSeats]);
  const cabinLabel = AA_CABIN_LABELS[cabin] || cabin;
  // One passenger is the common case; the title only mentions it when there are more.
  const passengersLabel = (passengers > 1 ? `, ${passengers} passageiros` : "") + (countSeats ? ", contando assentos" : "");
  const card = createJobCard(aaQueue, {
    program: "American Airlines",
    detail: `${cabinLabel}${passengersLabel}`,
    origin,
    destination,
    roundTrip,
  });
  const partialNotices = [];
  const legBodies = LEG_BODIES_BY_SOURCE.aa([origin, destination, cabin, maxStops, ceiling, roundTrip, passengers, countSeats]);

  try {
    const outbound = await runOnServer(
      card,
      { source: "aa", ...legBodies[0] },
      roundTrip ? "Buscando ida…" : "Buscando…",
      session,
    );
    const outboundSection = outbound.result;
    if (outbound.partialNotice) partialNotices.push(outbound.partialNotice);
    renderLegSections(
      card.resultEl,
      roundTrip ? `Ida: ${origin} → ${destination}` : `${origin} → ${destination}`,
      [{ ...outboundSection, label: cabinLabel, colorClass: AA_CABIN_CLASSES[cabin] }],
      outbound.searchId,
    );
    recordLegForCopy(card, [outboundSection]);

    let returnSection = null;
    if (roundTrip) {
      const inbound = await runOnServer(
        card,
        { source: "aa", ...legBodies[1] },
        "Buscando volta…",
        session,
      );
      returnSection = inbound.result;
      if (inbound.partialNotice) partialNotices.push(inbound.partialNotice);
      renderLegSections(
        card.resultEl,
        `Volta: ${destination} → ${origin}`,
        [{ ...returnSection, label: cabinLabel, colorClass: AA_CABIN_CLASSES[cabin] }],
        inbound.searchId,
      );
      recordLegForCopy(card, [returnSection]);
    }

    markFinished(card, partialNotices);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, partialNotices);
    updateCardActions(card);
    // Before the alert bar: both go right under the header, and the last one in stays on top.
    showAaBookingShortcut(card, [
      { label: `${origin} → ${destination}`, section: outboundSection },
      ...(returnSection ? [{ label: `${destination} → ${origin}`, section: returnSection }] : []),
    ]);
    showAlertButtons(card, "aa", origin, destination, [
      { cabinClass: AA_CABIN_LABELS[cabin] || cabin, outbound: outboundSection, inbound: returnSection },
    ]);
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

// LATAM prices the PAIR, not the legs added up: the same GRU⇄JNB that cost
// 243.535 miles leg by leg costs 90.302 bought together. Each confirmed pair
// comes with LATAM's miles+cash ladder, from "all miles" to "fewest miles".
function showMilesConfirmation(card, confirmation) {
  const pairs = confirmation?.pairs ?? [];
  if (pairs.length === 0) return;

  const block = document.createElement("div");
  // Its own class: as `alert-result` it was taken for a generated alert, and new
  // alerts ended up after it, at the bottom of the card.
  block.className = "latam-confirmation";

  const title = document.createElement("div");
  title.className = "alert-title";
  title.textContent = "Ida e volta conferido";
  block.appendChild(title);

  for (const pair of pairs) block.appendChild(pairRow(pair));

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button";
  copyButton.textContent = "Copiar";
  const text = pairs
    .map(
      (pair) =>
        `${pair.options[0].miles.toLocaleString("pt-BR")} pts + R$ ` +
        `${pair.options[0].totalReais.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} · ` +
        `${pair.outboundDate} → ${pair.returnDate}`,
    )
    .join("\n");
  copyButton.addEventListener("click", () => copyToClipboard(copyButton, text, "Copiar"));
  block.appendChild(copyButton);
  // Price near the top: it is the number people look for, and at the bottom it sat behind a year of dates.
  card.root.querySelector(".job-header").after(block);
}

function pairRow(pair) {
  const row = document.createElement("div");
  row.className = "pair-row";

  const value = document.createElement("strong");
  value.className = "pair-value";
  value.textContent = `${integerFormat.format(pair.options[0].miles)} pts + ${reaisCentsFormat.format(pair.options[0].totalReais)}`;

  const dates = document.createElement("span");
  dates.className = "pair-dates";
  dates.textContent = `${formatShortDate(pair.outboundDate)} → ${formatShortDate(pair.returnDate)}`;

  row.append(value, dates);

  // The capture of LATAM's screen sits behind a link: it is proof, not something to fill the screen every time.
  if (pair.image) {
    const link = document.createElement("a");
    link.className = "pair-capture";
    link.href = pair.image;
    link.target = "_blank";
    link.textContent = "Ver captura da LATAM";
    row.appendChild(link);
  }
  return row;
}

// The alert card is PER LEG: one price on the outbound card and one on the
// return. The pair's total put the whole trip's price on both cards, doubling
// the value in the reader's eyes.
function milesOf(pairs) {
  return pairs.flatMap((pair) => [pair.outboundMiles, pair.returnMiles]).filter((value) => typeof value === "number");
}

// The LATAM alert carries ALL calendar dates; the confirmed pairs only bring the
// price. "These are the dates with availability" is what the client wants, not
// "these three pairs I checked". Without a confirmation there is no button: a
// LATAM alert without the points number would be a card with a blank price.
function showLatamAlertButton(card, origin, destination, legs, confirmation, cabinClass = "Econômica") {
  const pairs = confirmation?.pairs ?? [];
  if (pairs.length === 0) return;

  const economyOf = (leg) => leg?.sections?.find((section) => section.label === cabinClass);
  const outboundSection = economyOf(legs[0]);
  const inboundSection = economyOf(legs[1]);
  if (!hasDays(outboundSection) && !hasDays(inboundSection)) return;
  if (milesOf(pairs).length === 0) return;

  const bar = document.createElement("div");
  bar.className = "alert-actions";
  const label = document.createElement("span");
  label.className = "alert-label";
  label.textContent = "Alerta pro grupo:";
  bar.appendChild(label);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "alert-button";
  setAlertButtonState(button, cabinClass, "idle");
  button.title = "Todas as datas do calendário, com os pontos vindos dos pares confirmados";
  button.addEventListener("click", async () => {
    button.disabled = true;
    setAlertButtonState(button, cabinClass, "busy");
    try {
      const outbound = keptSection(outboundSection);
      const inbound = keptSection(inboundSection);
      if (!hasDays(outbound) && !hasDays(inbound)) {
        throw new Error(`Todas as datas da ${cabinClass} removidas do alerta.`);
      }
      // A pair whose date was taken out cannot lend its price: the card would
      // announce points for a day that is no longer in it.
      const keptPairs = pairs.filter(
        (pair) => !excludedOf(outboundSection).has(pair.outboundDate) && !excludedOf(inboundSection).has(pair.returnDate),
      );
      const perLeg = milesOf(keptPairs);
      if (perLeg.length === 0) {
        throw new Error("Datas dos pares conferidos em pontos removidas do alerta. Card sem preço; alerta não gerado.");
      }
      const request = {
        source: "LATAM",
        origin,
        destination,
        cabinClass,
        minK: Math.min(...perLeg) / 1000,
        maxK: Math.max(...perLeg) / 1000,
        outboundText: hasDays(outbound) ? outbound.text : "",
        returnText: hasDays(inbound) ? inbound.text : "",
      };
      const withConnection = withConnections(request, bar);
      showGeneratedAlert(card, await requestAlert(withConnection), withConnection);
      setAlertButtonState(button, cabinClass, "done");
    } catch (err) {
      setAlertButtonState(button, cabinClass, "idle");
      showNotice(card.noticeEl, err.message || "Falha ao gerar o alerta.");
    } finally {
      button.disabled = false;
    }
  });
  card.root.addEventListener("alert-dates-changed", () => {
    if (!button.disabled) setAlertButtonState(button, cabinClass, "idle");
  });
  bar.appendChild(button);
  connectionField(card, bar);
  card.root.querySelector(".job-header").after(bar);
}

const LATAM_CABIN_LABELS = { Business: "Executiva", Economy: "Econômica" };

// Pairs picked by hand (from Google Flights, say): each one confirmed in miles on
// LATAM's site with its capture. The card lists the confirmed dates per
// direction, so they go to an alert like any other card's.
async function startLatamPairsSearch(origin, destination, cabin, dates, session) {
  const args = [origin, destination, cabin, dates];
  session = session || newSession("latam-pairs", args);
  const cabinLabel = LATAM_CABIN_LABELS[cabin] || cabin;
  const card = createJobCard(latamPairsQueue, { program: "LATAM", detail: `${cabinLabel}, datas testadas`, origin, destination, roundTrip: true });
  try {
    const [body] = LEG_BODIES_BY_SOURCE["latam-pairs"](args);
    const tested = await runOnServer(card, { source: "latam-pairs", ...body }, "Sorteando e conferindo os pares em milhas…", session);
    showTestedPairs(card, tested, cabinLabel, origin, destination);
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

// The card of pairs confirmed in miles, whether they were picked by hand or from Google Flights.
function showTestedPairs(card, tested, cabinLabel, origin, destination) {
  const legs = tested.result;
  for (const leg of legs) {
    renderLegSections(card.resultEl, leg.label, leg.sections);
    recordLegForCopy(card, leg.sections);
  }
  showMilesConfirmation(card, tested.confirmation);
  markFinished(card, [tested.partialNotice]);
  card.resultEl.hidden = card.minimized;
  showPartialNotices(card, [tested.partialNotice, ...(tested.notices || [])].filter(Boolean));
  updateCardActions(card);
  showAlertButtons(card, "LATAM", origin, destination, [
    { cabinClass: cabinLabel, outbound: legs[0]?.sections[0], inbound: legs[1]?.sections[0] },
  ]);
}

// Google Flights filtered to LATAM: the cheapest round trips of its calendar, in reais.
async function startGoogleLatamSearch(origin, destination, cabin, stayDays, bandPercent, session) {
  const args = [origin, destination, cabin, stayDays, bandPercent];
  session = session || newSession("google-latam", args);
  const cabinLabel = LATAM_CABIN_LABELS[cabin] || cabin;
  const card = createJobCard(latamGoogleQueue, { program: "LATAM", detail: `${cabinLabel}, via Google Flights`, origin, destination, roundTrip: true });
  try {
    const [body] = LEG_BODIES_BY_SOURCE["google-latam"](args);
    const tested = await runOnServer(card, { source: "google-latam", ...body }, "Lendo o calendário do Google Flights…", session);
    if (tested.google) {
      setFacts(card.ceilingsEl, [
        { text: "Google Flights", className: "fact-lead" },
        `menor ida e volta ${reaisFormat.format(tested.google.lowestReais)}`,
        `${tested.google.stayDays} dias de viagem`,
        `${tested.google.kept} de ${tested.google.days} datas até ${tested.google.bandPercent}% acima`,
      ]);
      card.ceilingsEl.hidden = false;
    }
    const legs = tested.result;
    for (const leg of legs) {
      renderLegSections(card.resultEl, leg.label, leg.sections);
      recordLegForCopy(card, leg.sections);
    }
    markFinished(card, [tested.partialNotice]);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, [tested.partialNotice, ...(tested.notices || [])].filter(Boolean));
    updateCardActions(card);
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

// One search returns both legs (the calendar has both directions, in reais).
// The alert comes from the miles confirmation, where the number the client pays shows up.
async function startLatamSearch(origin, destination, ceilings, confirmMiles, session) {
  session = session || newSession("latam", [origin, destination, ceilings, confirmMiles]);
  const card = createJobCard(latamQueue, { program: "LATAM", origin, destination, roundTrip: true });

  try {
    const { result: legs, partialNotice, confirmation, searchId } = await runOnServer(
      card,
      { source: "latam", ...LEG_BODIES_BY_SOURCE.latam([origin, destination, ceilings, confirmMiles])[0] },
      "Buscando ida e volta…",
      session,
    );
    for (const [index, leg] of legs.entries()) {
      renderLegSections(card.resultEl, leg.label, leg.sections, index === legs.length - 1 ? searchId : undefined);
      recordLegForCopy(card, leg.sections);
    }
    if (confirmation) showMilesConfirmation(card, confirmation);
    showLatamAlertButton(card, origin, destination, legs, confirmation);

    markFinished(card, [partialNotice]);
    card.resultEl.hidden = card.minimized;
    if (partialNotice) showPartialNotices(card, [partialNotice]);
    updateCardActions(card);
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

function searchRoutes(origin, destination, roundTrip) {
  return roundTrip
    ? [
        [origin, destination],
        [destination, origin],
      ]
    : [[origin, destination]];
}

// Paid searches only enter the history when they end, so without this a double
// click on Buscar started the same paid search twice with no warning.
const runningSearches = new Map();

function trackRunning(program, origin, destination, roundTrip, search) {
  const keys = searchRoutes(origin, destination, roundTrip).map(([from, to]) => `${program}|${from}|${to}`);
  for (const key of keys) runningSearches.set(key, (runningSearches.get(key) || 0) + 1);
  search.finally(() => {
    for (const key of keys) {
      const count = runningSearches.get(key) - 1;
      if (count > 0) runningSearches.set(key, count);
      else runningSearches.delete(key);
    }
  });
}

// The paid sources have a query limit, so a route anyone searched recently asks
// before searching again. It reads the shared history, not just this browser's.
// Resolves false to stop, true when nothing was searched recently, "fresh"
// when the user asked to search again anyway (the search must then skip the
// recent result, or it lands on it and asks again), and { open } to open that
// earlier result instead of spending a query.
async function repeatWarning(program, origin, destination, roundTrip, { canOpen = false } = {}) {
  const quota = program === "tap" ? "do AwardTool" : "do SeatSpy";
  const spends = `Buscar novamente consome outra consulta ${quota}.`;
  let history;
  try {
    history = await loadHistory();
  } catch (err) {
    return askUser({
      title: "Falha ao conferir o histórico",
      body: `${err.message} Se o trecho já foi buscado: ${spends}`,
      confirmLabel: "Buscar mesmo assim",
    });
  }

  const routes = [];
  let running = false;
  for (const [from, to] of searchRoutes(origin, destination, roundTrip)) {
    if (runningSearches.has(`${program}|${from}|${to}`)) {
      running = true;
      routes.push({ origin: from, destination: to, lines: ["Busca em andamento nesta tela"] });
      continue;
    }
    const previous = latestSearchOf(history, from, to, program);
    if (!previous || Date.now() - previous.timestamp >= TOLERANCE_MS) continue;
    // A round trip found twice is one search: one sign with both directions.
    if (previous.roundTrip && routes.some((route) => route.previous === previous)) continue;
    const who = whoSearched(previous) || "Alguém";
    routes.push({
      origin: previous.roundTrip ? previous.origin : from,
      destination: previous.roundTrip ? previous.destination : to,
      roundTrip: previous.roundTrip,
      previous,
      lines: [
        `${who.charAt(0).toUpperCase()}${who.slice(1)} buscou ${formatRelativeTime(previous.timestamp)}`,
        formatDateTime(previous.timestamp),
      ],
    });
  }
  if (routes.length === 0) return true;

  const openable = canOpen && !running
    ? routes.map((route) => route.previous).find((item) => item?.groupId && (item.status === "done" || item.status === "partial"))
    : null;
  const choice = await askUser({
    title: running ? "Essa busca ainda está rodando" : routes.length > 1 ? "Esses trechos já foram buscados" : "Esse trecho já foi buscado",
    routes,
    body: running
      ? spends
      : `Última busca feita há menos de ${TOLERANCE_DAYS} dias. ${spends}${openable ? " Abrir o resultado anterior não consome cota." : ""}`,
    confirmLabel: "Buscar de novo",
    extraLabel: openable ? "Abrir resultado anterior" : "",
  });
  if (choice === "extra") return { open: openable };
  return choice && "fresh";
}

// A new search the user confirmed over a recent one: it must not come back as that recent result.
function freshSession(source, args) {
  const session = newSession(source, args);
  session.forceFresh = true;
  return session;
}

tapForm.addEventListener("submit", (event) => {
  event.preventDefault();
  clearNotice(tapNotice);
  const origin = tapOriginInput.value.trim().toUpperCase();
  const destination = tapDestinationInput.value.trim().toUpperCase();
  const roundTrip = tapRoundTripCheckbox.checked;
  if (!origin || !destination) {
    showNotice(tapNotice, "Preencha origem e destino.");
    return;
  }
  const fromError = tapFromError();
  setDateError(tapFromInput, fromError);
  if (fromError) {
    tapFromInput.focus();
    return;
  }
  const inK = (input) => {
    const value = parseFloat(input.value);
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const window = {};
  if (tapFromInput.value.trim()) window.from = parseTypedDate(tapFromInput.value);
  if (tapDaysInput.value.trim()) window.days = Number(tapDaysInput.value);
  const args = [origin, destination, roundTrip, { business: inK(tapBusinessCeilingInput), economy: inK(tapEconomyCeilingInput) }, window];
  trackRunning("tap-miles", origin, destination, roundTrip, startTapSearch(...args));
});

function tapFromError() {
  const text = tapFromInput.value.trim();
  if (!text) return null;
  const iso = parseTypedDate(text);
  if (!iso) return /^\d{2}\/\d{2}\/\d{4}$/.test(text) ? `${text} não existe no calendário.` : "Data inválida. Use DD/MM/AAAA.";
  if (iso < localIsoDay(1)) return `Use a partir de ${formatFullDate(localIsoDay(1))}.`;
  return null;
}

tapFromInput.addEventListener("input", (event) => {
  if (event.inputType?.startsWith("insert")) tapFromInput.value = maskTypedDate(tapFromInput.value);
  if (tapFromInput.value.length === 10 || tapFromInput.getAttribute("aria-invalid") === "true") setDateError(tapFromInput, tapFromError());
});

function selectTapMode(button) {
  markSelectedTab(tapModeButtons, button);
  tapCalendarForm.hidden = tapQueue.hidden = button.dataset.mode !== "calendar";
  tapForm.hidden = tapLiveQueue.hidden = button.dataset.mode !== "live";
}

tapModeButtons.forEach((button) => {
  button.addEventListener("click", () => selectTapMode(button));
  button.addEventListener("keydown", (event) => onTabListKeydown(event, tapModeButtons, selectTapMode));
});

// The miles range, stops and data age from the Panorama form, or null after
// showing what is wrong with them. The showcase uses the same ones.
function tapCalendarOptions() {
  const maxAgeHours = Number(tapCalendarMaxAgeInput.value);
  if (!Number.isInteger(maxAgeHours) || maxAgeHours < 1 || maxAgeHours > 720) {
    showNotice(tapNotice, "A idade máxima do dado deve ser um número inteiro de horas, de 1 a 720.");
    return null;
  }
  const inK = (input) => {
    const value = parseFloat(input.value);
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const ceilings = { business: inK(tapCalendarBusinessCeilingInput), economy: inK(tapCalendarEconomyCeilingInput) };
  const floors = { business: inK(tapCalendarBusinessFloorInput), economy: inK(tapCalendarEconomyFloorInput) };
  const defaults = { business: 181, economy: 60 };
  const inverted = ["business", "economy"].find((cabin) => floors[cabin] && floors[cabin] > (ceilings[cabin] ?? defaults[cabin]));
  if (inverted) {
    showNotice(tapNotice, `O mínimo da ${inverted === "business" ? "Executiva" : "Econômica"} está acima do máximo.`);
    return null;
  }
  return { ceilings, floors, nonstopOnly: tapCalendarStopsSelect.value === "nonstop", maxAgeHours };
}

// Each form's search arguments, or null after showing what is missing. "Buscar"
// and "Adicionar à fila" both start from them.
function tapCalendarArgs() {
  clearNotice(tapNotice);
  const origin = tapCalendarOriginInput.value.trim().toUpperCase();
  const destination = tapCalendarDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(tapNotice, "Preencha origem e destino.");
    return null;
  }
  const options = tapCalendarOptions();
  return options && [origin, destination, tapCalendarRoundTripCheckbox.checked, options];
}

tapCalendarForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const args = tapCalendarArgs();
  if (args) startTapCalendarSearch(...args);
});

// A date AwardTool has not seen for longer may well have been issued already.
const SHOWCASE_MAX_AGE_HOURS = 8 * 24;

function tapShowcaseArgs() {
  clearNotice(tapNotice);
  const options = tapCalendarOptions();
  return options && [{ ...options, maxAgeHours: SHOWCASE_MAX_AGE_HOURS }];
}

tapShowcaseButton.addEventListener("click", () => {
  const args = tapShowcaseArgs();
  if (args) startTapShowcase(...args);
});

function latamArgs() {
  clearNotice(latamNotice);
  const origin = latamOriginInput.value.trim().toUpperCase();
  const destination = latamDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(latamNotice, "Preencha origem e destino.");
    return null;
  }
  const ceiling = parseFloat(latamCeilingInput.value);
  return [
    origin,
    destination,
    {
      maxReais: Number.isFinite(ceiling) && ceiling > 0 ? ceiling : null,
      lowestFareOnly: latamLowestFareCheckbox.checked,
    },
    latamConfirmMilesCheckbox.checked,
  ];
}

latamForm.addEventListener("submit", (event) => {
  event.preventDefault();
  // Searching LATAM is free, so there is no repeat warning like the paid sources have.
  const args = latamArgs();
  if (args) startLatamSearch(...args);
});

// Each sub-tab keeps its own cards: a Google Flights search is not a calendar one.
function selectLatamMode(button) {
  markSelectedTab(latamModeButtons, button);
  const { mode } = button.dataset;
  latamForm.hidden = latamQueue.hidden = mode !== "calendar";
  latamPairsForm.hidden = latamPairsQueue.hidden = mode !== "pairs";
  latamGoogleForm.hidden = latamGoogleQueue.hidden = mode !== "google";
}

const SUBTAB_BY_SOURCE = {
  tap: [() => tapModeButtons, selectTapMode, "live"],
  "tap-calendar": [() => tapModeButtons, selectTapMode, "calendar"],
  "tap-showcase": [() => tapModeButtons, selectTapMode, "calendar"],
  latam: [() => latamModeButtons, selectLatamMode, "calendar"],
  "latam-pairs": [() => latamModeButtons, selectLatamMode, "pairs"],
  "google-latam": [() => latamModeButtons, selectLatamMode, "google"],
};

// The tab, and its sub-tab, where a source's cards are.
function showSourceTab(source) {
  activateTab(TAB_BY_SOURCE[source]);
  const subtab = SUBTAB_BY_SOURCE[source];
  if (!subtab) return;
  const [buttons, select, mode] = subtab;
  select([...buttons()].find((button) => button.dataset.mode === mode));
}

latamModeButtons.forEach((button) => {
  button.addEventListener("click", () => selectLatamMode(button));
  button.addEventListener("keydown", (event) => onTabListKeydown(event, latamModeButtons, selectLatamMode));
});

// "10/12/2026, 12/12/2026" or the alert's own "Dez 2026: 10, 12 (4), 15", mixed
// freely. Returns the ISO dates and what could not be read.
function readDateList(text) {
  const dates = new Set();
  const wrong = [];
  for (const token of text.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) ?? []) {
    const [day, month, year] = token.split("/");
    const iso = parseTypedDate(`${day.padStart(2, "0")}/${month.padStart(2, "0")}/${year}`);
    if (iso) dates.add(iso);
    else wrong.push(token);
  }
  for (const [, monthName, year, days] of text.matchAll(/([A-Za-zç]{3})[a-zç]*\.?\s+(\d{4})[ \t]*:[ \t]*([\d,() \t]+)/gi)) {
    const month = MONTHS_PT.findIndex((name) => name.toLowerCase() === monthName.toLowerCase()) + 1;
    if (month === 0) {
      wrong.push(`${monthName} ${year}`);
      continue;
    }
    // "(4)" is the seat count some alerts carry after the day.
    for (const day of days.replace(/\(\d+\)/g, "").match(/\d{1,2}/g) ?? []) {
      const iso = parseTypedDate(`${day.padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`);
      if (iso) dates.add(iso);
      else wrong.push(`${day}/${month}/${year}`);
    }
  }
  return { dates: [...dates].sort(), wrong };
}

function latamPairsArgs() {
  clearNotice(latamNotice);
  const origin = latamPairsOriginInput.value.trim().toUpperCase();
  const destination = latamPairsDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(latamNotice, "Preencha origem e destino.");
    return null;
  }
  const outbound = readDateList(latamPairsOutboundInput.value);
  const back = readDateList(latamPairsReturnInput.value);
  for (const [list, input, label] of [
    [outbound, latamPairsOutboundInput, "ida"],
    [back, latamPairsReturnInput, "volta"],
  ]) {
    if (list.wrong.length > 0) {
      showNotice(latamNotice, `Datas de ${label} que não existem: ${list.wrong.join(", ")}.`);
      input.focus();
      return null;
    }
    if (list.dates.length === 0) {
      showNotice(latamNotice, `Informe as datas de ${label}, como 10/12/2026 ou Dez 2026: 10, 12.`);
      input.focus();
      return null;
    }
  }
  return [origin, destination, latamPairsCabinSelect.value, { outbound: outbound.dates, return: back.dates }];
}

function latamGoogleArgs() {
  clearNotice(latamNotice);
  const origin = latamGoogleOriginInput.value.trim().toUpperCase();
  const destination = latamGoogleDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(latamNotice, "Preencha origem e destino.");
    return null;
  }
  const stayDays = Number(latamGoogleStayInput.value);
  if (!Number.isInteger(stayDays) || stayDays < 3 || stayDays > 30) {
    showNotice(latamNotice, "Os dias de viagem devem ser um número inteiro de 3 a 30.");
    latamGoogleStayInput.focus();
    return null;
  }
  const bandPercent = Number(latamGoogleBandInput.value);
  if (!Number.isInteger(bandPercent) || bandPercent < 0 || bandPercent > 100) {
    showNotice(latamNotice, "A faixa acima do menor preço deve ser um número inteiro de 0 a 100.");
    latamGoogleBandInput.focus();
    return null;
  }
  return [origin, destination, latamGoogleCabinSelect.value, stayDays, bandPercent];
}

latamGoogleForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const args = latamGoogleArgs();
  if (args) startGoogleLatamSearch(...args);
});

latamPairsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const args = latamPairsArgs();
  if (args) startLatamPairsSearch(...args);
});

// One direction per job, like AA. No cabin: the grid returns one value per day
// without saying which cabin it is, so there is nothing to choose.
async function startIberiaSearch(origin, destination, ceilingAvios, roundTrip, detailDays = 0, maxStops = null, cabin = "", session) {
  session = session || newSession("iberia", [origin, destination, ceilingAvios, roundTrip, detailDays, maxStops, cabin]);
  const card = createJobCard(iberiaQueue, { program: "Iberia", detail: "Avios", origin, destination, roundTrip });
  const partialNotices = [];
  const notices = [];
  const baseBody = { source: "iberia", ceiling: ceilingAvios, detailDays, maxStops, cabins: cabin ? [cabin] : [] };

  try {
    const outbound = await runOnServer(
      card,
      { ...baseBody, origin, destination },
      roundTrip ? "Buscando ida…" : "Buscando…",
      session,
    );
    if (outbound.partialNotice) partialNotices.push(outbound.partialNotice);
    notices.push(...(outbound.notices || []).map((notice) => (roundTrip ? `Ida: ${notice}` : notice)));
    renderLegSections(
      card.resultEl,
      roundTrip ? `Ida: ${origin} → ${destination}` : `${origin} → ${destination}`,
      [{ ...outbound.result, label: "Menor preço do dia, qualquer cabine", colorClass: "" }],
      outbound.searchId,
    );
    recordLegForCopy(card, [outbound.result]);

    let inbound = null;
    if (roundTrip) {
      inbound = await runOnServer(
        card,
        { ...baseBody, origin: destination, destination: origin },
        "Buscando volta…",
        session,
      );
      if (inbound.partialNotice) partialNotices.push(inbound.partialNotice);
      notices.push(...(inbound.notices || []).map((notice) => `Volta: ${notice}`));
      renderLegSections(
        card.resultEl,
        `Volta: ${destination} → ${origin}`,
        [{ ...inbound.result, label: "Menor preço do dia, qualquer cabine", colorClass: "" }],
        inbound.searchId,
      );
      recordLegForCopy(card, [inbound.result]);
    }

    markFinished(card, partialNotices);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, [...partialNotices, ...notices]);
    updateCardActions(card);
    // Without this the per-flight sheet was created and the card said nothing:
    // the file existed and so did the Google tab, but it looked like nothing was made.
    showSpreadsheetLink(card, outbound.spreadsheetUrl, roundTrip ? "ida" : "busca");
    showSpreadsheetLink(card, inbound?.spreadsheetUrl, "volta");
    showLocalFile(card, outbound.localFile, roundTrip ? "ida" : "busca");
    showLocalFile(card, inbound?.localFile, "volta");
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

function iberiaArgs() {
  clearNotice(iberiaNotice);
  const origin = iberiaOriginInput.value.trim().toUpperCase();
  const destination = iberiaDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(iberiaNotice, "Preencha origem e destino.");
    return null;
  }
  const ceilingK = parseFloat(iberiaCeilingInput.value);
  return [
    origin,
    destination,
    Number.isFinite(ceilingK) && ceilingK > 0 ? Math.round(ceilingK * 1000) : null,
    iberiaRoundTripCheckbox.checked,
    Number(iberiaDetailDaysSelect.value) || 0,
    iberiaStopsSelect.value === "" ? null : Number(iberiaStopsSelect.value),
    iberiaCabinSelect.value,
  ];
}

iberiaForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const args = iberiaArgs();
  if (args) startIberiaSearch(...args);
});

function aaArgs() {
  clearNotice(aaNotice);
  const origin = aaOriginInput.value.trim().toUpperCase();
  const destination = aaDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(aaNotice, "Preencha origem e destino.");
    return null;
  }
  const ceilingK = parseFloat(aaCeilingInput.value);
  return [
    origin,
    destination,
    aaCabinSelect.value,
    aaStopsSelect.value === "" ? null : Number(aaStopsSelect.value),
    Number.isFinite(ceilingK) && ceilingK > 0 ? Math.round(ceilingK * 1000) : null,
    aaRoundTripCheckbox.checked,
    Number(aaPassengersSelect.value) || 1,
    aaCountSeatsCheckbox.checked,
  ];
}

aaForm.addEventListener("submit", (event) => {
  event.preventDefault();
  // Searching AA is free, so there is no repeat warning like the paid sources have.
  const args = aaArgs();
  if (args) startAaSearch(...args);
});

// One job per direction, like AA: the calendar is read one way at a time.
async function startQatarSearch(origin, destination, ceiling, roundTrip, session) {
  session = session || newSession("qatar", [origin, destination, ceiling, roundTrip]);
  const card = createJobCard(qatarQueue, { program: "Qatar", detail: "Econômica, Avios", origin, destination, roundTrip });
  const partialNotices = [];
  const legBodies = LEG_BODIES_BY_SOURCE.qatar([origin, destination, ceiling, roundTrip]);
  const sections = [];

  try {
    for (const [index, body] of legBodies.entries()) {
      const label = !roundTrip ? `${origin} → ${destination}` : index === 0 ? `Ida: ${origin} → ${destination}` : `Volta: ${destination} → ${origin}`;
      const leg = await runOnServer(card, { source: "qatar", ...body }, !roundTrip ? "Buscando…" : index === 0 ? "Buscando ida…" : "Buscando volta…", session);
      if (leg.partialNotice) partialNotices.push(roundTrip ? `${index === 0 ? "Ida" : "Volta"}: ${leg.partialNotice}` : leg.partialNotice);
      renderLegSections(card.resultEl, label, [{ ...leg.result, colorClass: "cabin-economy" }], leg.searchId);
      recordLegForCopy(card, [leg.result]);
      sections.push(leg.result);
    }

    markFinished(card, partialNotices);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, partialNotices);
    updateCardActions(card);
    showAlertButtons(card, "QR", origin, destination, [{ cabinClass: "Econômica", outbound: sections[0], inbound: sections[1] ?? null }]);
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

function qatarArgs() {
  clearNotice(qatarNotice);
  const origin = qatarOriginInput.value.trim().toUpperCase();
  const destination = qatarDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(qatarNotice, "Preencha origem e destino.");
    return null;
  }
  const ceilingK = parseFloat(qatarCeilingInput.value);
  return [origin, destination, Number.isFinite(ceilingK) && ceilingK > 0 ? Math.round(ceilingK * 1000) : null, qatarRoundTripCheckbox.checked];
}

qatarForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const args = qatarArgs();
  if (args) startQatarSearch(...args);
});

const SEATSAERO_CABIN_LABELS = { economy: "Econômica", premium: "Premium Economy", business: "Executiva", first: "Primeira Classe" };
let seatsAeroOptions = null;

function fillSeatsAeroOptions(options) {
  seatsaeroProgramList.replaceChildren(
    ...options.programs.map((program) => {
      const label = document.createElement("label");
      label.className = "checkbox";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = program.id;
      label.append(input, program.name);
      return label;
    }),
  );
  refreshSeatsAeroProgramsState();
  seatsaeroCarrierSelect.replaceChildren(
    new Option("Qualquer", ""),
    ...[...options.carriers].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((carrier) => new Option(carrier.name, carrier.name)),
  );
  if (!options.configured) {
    showNotice(seatsaeroNotice, "A chave do Seats Aero não está configurada neste servidor. Falta SEATS_AERO_API_KEY no .env.");
  }
}

async function loadSeatsAeroOptions() {
  if (seatsAeroOptions) return seatsAeroOptions;
  const response = await apiFetch("/api/seatsaero/options");
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || `O servidor respondeu ${response.status} ao ler os programas do Seats Aero.`);
  seatsAeroOptions = body;
  fillSeatsAeroOptions(body);
  return body;
}

function seatsAeroCarrier(name) {
  return seatsAeroOptions?.carriers.find((carrier) => carrier.name === name) ?? null;
}

function checkSeatsAeroPrograms(programs) {
  for (const input of seatsaeroProgramList.querySelectorAll("input")) input.checked = programs.includes(input.value);
  refreshSeatsAeroProgramsState();
}

function refreshSeatsAeroProgramsState() {
  const names = [...seatsaeroProgramList.querySelectorAll("input:checked")].map((input) => input.parentElement.textContent.trim());
  const state = document.getElementById("seatsaero-programs-state");
  state.classList.toggle("is-on", names.length > 0);
  state.textContent =
    names.length === 0 ? "nenhum marcado: escolha a companhia ou marque aqui" : names.length <= 3 ? names.join(", ") : `${names.length} marcados`;
}

function recipeCeilingText({ program, outbound, return: inbound }) {
  const value = (miles) => (miles === null ? "sem teto" : milesK(miles));
  return outbound === inbound ? `${program} ${value(outbound)}` : `${program} ida ${value(outbound)} / volta ${value(inbound)}`;
}

function recipeNotice(recipe) {
  const names = recipe.names.map((name) => `"${name}"`).join(", ");
  const parts = [
    `Preenchido ${recipe.count > 1 ? `pelas ${recipe.count} receitas do trecho (${names})` : `pela receita ${names}`} do portal (última alteração em ${calendarDate(recipe.updatedAt)}).`,
  ];
  for (const text of recipe.unclear) parts.push(`Teto "${text}" de receita não é um valor em milhas e foi ignorado. Confira no portal.`);
  if (recipe.unknownPrograms.length > 0) parts.push(`Programas da receita que o Seats Aero não atende: ${recipe.unknownPrograms.join(", ")}.`);
  if (recipe.programs.length === 0) parts.push("Nenhum programa da receita é atendido; marcados os programas da companhia.");
  if (!recipe.uniform) {
    const applied = recipe.ceiling === null ? "nenhum, porque um programa não tem teto" : `o maior, ${milesK(recipe.ceiling)}`;
    parts.push(
      `Tetos diferentes por programa ou sentido (${recipe.ceilings.map(recipeCeilingText).join("; ")}); aplicado ${applied}. ` +
        "Confira os dias de cada programa contra o teto dele antes de enviar.",
    );
  }
  return parts.join(" ");
}

// `recipe` is the portal's saved search for the route; without it the programs
// come from the airline map and there is no ceiling.
async function prefillSeatsAero({ origin, destination, roundTrip, cabin, carrier, programs, ceiling, maxAgeHours, connections, recipe }) {
  activateTab("seatsaero");
  try {
    await loadSeatsAeroOptions();
  } catch (err) {
    showNotice(seatsaeroNotice, err.message);
    return;
  }
  clearNotice(seatsaeroNotice);
  seatsaeroOriginInput.value = origin;
  seatsaeroDestinationInput.value = destination;
  seatsaeroRoundTripCheckbox.checked = Boolean(roundTrip);
  seatsaeroConnectionsCheckbox.checked = Boolean(connections);
  if (cabin) seatsaeroCabinSelect.value = cabin;
  seatsaeroCarrierSelect.value = seatsAeroCarrier(carrier) ? carrier : "";
  const recipePrograms = recipe?.programs.length ? recipe.programs : null;
  checkSeatsAeroPrograms(recipePrograms ?? programs ?? seatsAeroCarrier(carrier)?.programs ?? []);
  const ceilingMiles = recipe ? recipe.ceiling : (ceiling ?? null);
  seatsaeroCeilingInput.value = ceilingMiles ? String(ceilingMiles / 1000) : "";
  if (maxAgeHours && [...seatsaeroMaxAgeSelect.options].some((option) => option.value === String(maxAgeHours))) {
    seatsaeroMaxAgeSelect.value = String(maxAgeHours);
  }
  if (recipe) showNotice(seatsaeroNotice, recipeNotice(recipe));
  seatsaeroOriginInput.focus();
}

async function startSeatsAeroSearch(origin, destination, options, roundTrip, session) {
  session = session || newSession("seatsaero", [origin, destination, options, roundTrip]);
  const cabinLabel = SEATSAERO_CABIN_LABELS[options.cabin] || options.cabin;
  const card = createJobCard(seatsaeroQueue, {
    program: "Seats Aero",
    detail: [cabinLabel, options.carrier, options.connections && "com conexão"].filter(Boolean).join(", "),
    origin,
    destination,
    roundTrip,
  });
  const partialNotices = [];
  const notices = [];
  const legs = [];

  try {
    for (const [index, body] of LEG_BODIES_BY_SOURCE.seatsaero([origin, destination, options, roundTrip]).entries()) {
      const label = !roundTrip ? `${origin} → ${destination}` : index === 0 ? `Ida: ${origin} → ${destination}` : `Volta: ${destination} → ${origin}`;
      const leg = await runOnServer(card, { source: "seatsaero", ...body }, !roundTrip ? "Buscando…" : index === 0 ? "Buscando ida…" : "Buscando volta…", session);
      if (leg.partialNotice) partialNotices.push(roundTrip ? `${index === 0 ? "Ida" : "Volta"}: ${leg.partialNotice}` : leg.partialNotice);
      for (const notice of leg.notices || []) notices.push(roundTrip ? `${index === 0 ? "Ida" : "Volta"}: ${notice}` : notice);
      renderLegSections(card.resultEl, label, leg.result.sections, leg.searchId);
      recordLegForCopy(card, leg.result.sections);
      legs.push(leg.result.sections);
    }

    markFinished(card, partialNotices);
    card.resultEl.hidden = card.minimized;
    showPartialNotices(card, [...partialNotices, ...notices]);
    updateCardActions(card);
    const [outbound, inbound] = legs;
    // One alert per program: each has its own price, and the alert names the program.
    showAlertButtons(
      card,
      "seatsaero",
      origin,
      destination,
      outbound.map((section) => ({
        cabinClass: cabinLabel,
        buttonLabel: section.label,
        source: `seatsaero:${section.program}`,
        outbound: section,
        inbound: inbound?.find((other) => other.program === section.program) ?? null,
      })),
    );
    addSeatsToggle(card, legs.flat());
  } catch (err) {
    showFailure(card, err);
  } finally {
    card.progressEl.hidden = true;
  }
}

function seatsaeroArgs() {
  clearNotice(seatsaeroNotice);
  const origin = seatsaeroOriginInput.value.trim().toUpperCase();
  const destination = seatsaeroDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(seatsaeroNotice, "Preencha origem e destino.");
    return null;
  }
  const programs = [...seatsaeroProgramList.querySelectorAll("input:checked")].map((input) => input.value);
  if (programs.length === 0) {
    seatsaeroProgramList.closest("details").open = true;
    showNotice(seatsaeroNotice, "Marque pelo menos um programa, ou escolha a companhia para marcar os dela.");
    return null;
  }
  const options = { cabin: seatsaeroCabinSelect.value, programs, maxAgeHours: Number(seatsaeroMaxAgeSelect.value) };
  if (seatsaeroCarrierSelect.value) options.carrier = seatsaeroCarrierSelect.value;
  if (seatsaeroConnectionsCheckbox.checked) {
    if (!options.carrier) {
      showNotice(seatsaeroNotice, "Busca com conexão exige a companhia operadora: sem ela, o preço do dia pode ser de outra companhia.");
      return null;
    }
    options.connections = true;
  }
  const ceilingK = parseFloat(seatsaeroCeilingInput.value);
  if (Number.isFinite(ceilingK) && ceilingK > 0) options.ceiling = Math.round(ceilingK * 1000);
  return [origin, destination, options, seatsaeroRoundTripCheckbox.checked];
}

seatsaeroForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const args = seatsaeroArgs();
  if (args) startSeatsAeroSearch(...args);
});
seatsaeroProgramList.addEventListener("change", refreshSeatsAeroProgramsState);
seatsaeroCarrierSelect.addEventListener("change", () => {
  const carrier = seatsAeroCarrier(seatsaeroCarrierSelect.value);
  if (carrier) checkSeatsAeroPrograms(carrier.programs);
});
loadSeatsAeroOptions().catch((err) => showNotice(seatsaeroNotice, err.message));

// "31/12/2026" → "2026-12-31". A date that does not exist (31/02) is null, never
// rolled over into the next month.
function parseTypedDate(text) {
  const match = text.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return date.getUTCFullYear() === Number(year) && date.getUTCMonth() + 1 === Number(month) && date.getUTCDate() === Number(day)
    ? iso
    : null;
}

// Mirrors SALE_WINDOW_DAYS in src/scrapers/smiles/smiles.scraper.ts: Smiles
// sells up to today + 329 days. The server would silently move a date outside
// the window (past → tomorrow, too far → last day on sale), so it is refused here.
const SMILES_SALE_WINDOW_DAYS = 330;

function localIsoDay(daysFromToday) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function smilesDateError(input) {
  const text = input.value.trim();
  if (!text) return null;
  const iso = parseTypedDate(text);
  if (!iso) return /^\d{2}\/\d{2}\/\d{4}$/.test(text) ? `${text} não existe no calendário.` : "Data inválida. Use DD/MM/AAAA.";
  const firstDay = localIsoDay(1);
  const lastDay = localIsoDay(SMILES_SALE_WINDOW_DAYS - 1);
  if (iso < firstDay) return `Use a partir de ${formatFullDate(firstDay)}.`;
  if (iso > lastDay) return `A Smiles só vende até ${formatFullDate(lastDay)}.`;
  return null;
}

function setDateError(input, message) {
  const form = input.form;
  form.querySelector(`[data-error-for="${input.id}"]`).classList.toggle("is-open", Boolean(message));
  if (message) {
    document.getElementById(`${input.id}-error`).textContent = message;
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", `${input.id}-error`);
  } else {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
}

// Each field on its own, plus the order between them once both are valid. The
// message for the range goes on "Até", the field that has to change.
function validateSmilesDates() {
  const fromError = smilesDateError(smilesFromInput);
  let untilError = smilesDateError(smilesUntilInput);
  if (!fromError && !untilError && smilesFromInput.value.trim() && smilesUntilInput.value.trim()) {
    if (parseTypedDate(smilesUntilInput.value) < parseTypedDate(smilesFromInput.value)) {
      untilError = "Data anterior à data inicial.";
    }
  }
  setDateError(smilesFromInput, fromError);
  setDateError(smilesUntilInput, untilError);
  if (fromError) return smilesFromInput;
  if (untilError) return smilesUntilInput;
  return null;
}

// Builds DD/MM/AAAA from the typed digits and refuses a digit no day or month
// can have: "5" as a day becomes "05", a "4" after "3" in the day is dropped,
// and so is a "3" after "1" in the month. Impossible dates such as 31/02 are
// caught once the date is complete.
function maskTypedDate(text) {
  const parts = ["", "", ""];
  for (const digit of text.replace(/\D/g, "")) {
    const [day, month] = parts;
    if (day.length < 2) {
      if (day === "" && digit > "3") parts[0] = `0${digit}`;
      else if (!(day === "3" && digit > "1") && !(day === "0" && digit === "0")) parts[0] += digit;
    } else if (month.length < 2) {
      if (month === "" && digit > "1") parts[1] = `0${digit}`;
      else if (!(month === "1" && digit > "2") && !(month === "0" && digit === "0")) parts[1] += digit;
    } else if (parts[2].length < 4) {
      parts[2] += digit;
    }
  }
  return parts.filter(Boolean).join("/");
}

// Typing fills in the slashes; deleting is left alone so the caret never jumps
// while a date is being fixed. A half-typed date is never marked wrong: the
// check runs once all ten characters are in, or when the field is left.
for (const input of [smilesFromInput, smilesUntilInput]) {
  input.addEventListener("input", (event) => {
    if (event.inputType?.startsWith("insert")) input.value = maskTypedDate(input.value);
    if (input.value.length === 10) validateSmilesDates();
    else if (input.getAttribute("aria-invalid") === "true" && !smilesDateError(input)) setDateError(input, null);
  });
  input.addEventListener("blur", () => {
    if (input.value.trim()) validateSmilesDates();
  });
}

// Empty stays empty (the server's default period).
function readPeriod() {
  const invalidInput = validateSmilesDates();
  if (invalidInput) return { invalidInput };
  const period = {};
  if (smilesFromInput.value.trim()) period.from = parseTypedDate(smilesFromInput.value);
  if (smilesUntilInput.value.trim()) period.until = parseTypedDate(smilesUntilInput.value);
  return { period };
}

function smilesArgs() {
  clearNotice(smilesNotice);
  const origin = smilesOriginInput.value.trim().toUpperCase();
  const destination = smilesDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(smilesNotice, "Preencha origem e destino.");
    return null;
  }
  const { period, invalidInput } = readPeriod();
  if (invalidInput) {
    invalidInput.focus();
    return null;
  }
  const ceilings = {
    economy: ceilingInMiles(smilesEconomyCeilingInput),
    premium: ceilingInMiles(smilesPremiumCeilingInput),
    business: ceilingInMiles(smilesBusinessCeilingInput),
  };
  const guided = smilesGuidedCheckbox.checked;
  if (guided && Object.values(ceilings).every((ceiling) => ceiling == null)) {
    showNotice(smilesNotice, "Busca guiada exige pelo menos um teto: ele define os dias consultados a partir do Seats Aero.");
    smilesEconomyCeilingInput.focus();
    return null;
  }
  return [origin, destination, ceilings, smilesRoundTripCheckbox.checked, period, guided];
}

// The ceilings are what keeps a sweep short, so the form keeps the last ones.
const SMILES_CEILINGS_KEY = "awardtool.smiles.ceilings";
const smilesCeilingInputs = [smilesEconomyCeilingInput, smilesPremiumCeilingInput, smilesBusinessCeilingInput];

try {
  const saved = JSON.parse(localStorage.getItem(SMILES_CEILINGS_KEY));
  if (Array.isArray(saved)) smilesCeilingInputs.forEach((input, index) => (input.value = saved[index] ?? ""));
} catch (err) {
  console.debug("Tetos da Smiles não lidos do navegador:", err);
}
for (const input of smilesCeilingInputs) {
  input.addEventListener("change", () => {
    try {
      localStorage.setItem(SMILES_CEILINGS_KEY, JSON.stringify(smilesCeilingInputs.map((field) => field.value)));
    } catch (err) {
      console.debug("Tetos da Smiles não guardados no navegador:", err);
    }
  });
}

smilesForm.addEventListener("submit", (event) => {
  event.preventDefault();
  // Searching Smiles is free: no repeat warning like the paid sources have.
  const args = smilesArgs();
  if (args) startSmilesSearch(...args);
});

// The form warns about a route the airline does not fly while it is typed, from
// the map the server reads off SeatSpy's own form. It only advises: the search
// still checks the live form before spending a credit, and decides.
const seatspyOriginOptions = document.getElementById("seatspy-origin-options");
const seatspyDestinationOptions = document.getElementById("seatspy-destination-options");
const seatspyRoutes = new Map();
const SHOWN_DESTINATIONS = 12;
let seatspyHintsRun = 0;

function seatspyRoutesOf(airline) {
  if (!seatspyRoutes.has(airline)) {
    const loading = apiFetch(`/api/seatspy/routes/${airline}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.origins) throw new Error(body?.error || `O servidor respondeu ${response.status}.`);
        return body.origins;
      })
      .catch((err) => {
        console.error(`Mapa de rotas do SeatSpy (${airline}) indisponível; rota conferida durante a busca:`, err);
        // Asked again next time instead of staying without hints until a reload.
        seatspyRoutes.delete(airline);
        return null;
      });
    seatspyRoutes.set(airline, loading);
  }
  return seatspyRoutes.get(airline);
}

function airportMatches(airport, code) {
  return airport.iata === code || airport.iatas.split(/[\s,]+/).includes(code);
}

function fillAirportOptions(datalist, airports) {
  datalist.replaceChildren(
    ...airports.map((airport) => {
      const option = document.createElement("option");
      option.value = airport.iata;
      option.label = airport.title;
      return option;
    }),
  );
}

const seatspyRouteHintReveal = document.getElementById("seatspy-route-hint-reveal");
const seatspyRouteHint = document.getElementById("seatspy-route-hint");

function setSeatspyHint(input, message) {
  seatspyRouteHintReveal.classList.toggle("is-open", Boolean(message));
  if (message) {
    seatspyRouteHint.textContent = message;
    input.setAttribute("aria-describedby", seatspyRouteHint.id);
  } else {
    input.removeAttribute("aria-describedby");
  }
}

async function updateSeatspyHints() {
  const run = ++seatspyHintsRun;
  const airline = seatspyProgramSelect.value;
  const origins = await seatspyRoutesOf(airline);
  // Typing on while the map loads must not leave a hint about older values.
  if (run !== seatspyHintsRun) return;
  setSeatspyHint(seatspyOriginInput, "");
  setSeatspyHint(seatspyDestinationInput, "");
  if (!origins) return;

  const airlineName = seatspyProgramSelect.selectedOptions[0].textContent;
  const origin = seatspyOriginInput.value.trim().toUpperCase();
  const destination = seatspyDestinationInput.value.trim().toUpperCase();
  fillAirportOptions(seatspyOriginOptions, Object.values(origins));
  if (origin.length !== 3) {
    seatspyDestinationOptions.replaceChildren();
    return;
  }

  const from = Object.values(origins).filter((airport) => airportMatches(airport, origin));
  if (from.length === 0) {
    seatspyDestinationOptions.replaceChildren();
    setSeatspyHint(seatspyOriginInput, `SeatSpy: nenhum voo da ${airlineName} saindo de ${origin}.`);
    return;
  }
  const destinations = [...new Map(from.flatMap((airport) => airport.destinations).map((airport) => [airport.iata, airport])).values()];
  fillAirportOptions(seatspyDestinationOptions, destinations);
  if (destination.length !== 3 || destinations.some((airport) => airportMatches(airport, destination))) return;

  const named = destinations.slice(0, SHOWN_DESTINATIONS).map((airport) => `${airport.iata} (${airport.title})`);
  const more = destinations.length > SHOWN_DESTINATIONS ? ` e mais ${destinations.length - SHOWN_DESTINATIONS}` : "";
  setSeatspyHint(
    seatspyDestinationInput,
    `SeatSpy: ${airlineName} não opera ${origin} → ${destination}. Destinos a partir de ${origin}: ${named.join(", ")}${more}.`,
  );
}

seatspyProgramSelect.addEventListener("change", updateSeatspyHints);
seatspyOriginInput.addEventListener("input", updateSeatspyHints);
seatspyDestinationInput.addEventListener("input", updateSeatspyHints);
document.getElementById("tab-seatspy").addEventListener("click", updateSeatspyHints);

function seatspyArgs() {
  clearNotice(seatspyNotice);
  const origin = seatspyOriginInput.value.trim().toUpperCase();
  const destination = seatspyDestinationInput.value.trim().toUpperCase();
  if (!origin || !destination) {
    showNotice(seatspyNotice, "Preencha origem e destino.");
    return null;
  }
  return [seatspyProgramSelect.value, origin, destination, seatspyRoundTripCheckbox.checked, true];
}

seatspyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formArgs = seatspyArgs();
  if (!formArgs) return;
  const [program, origin, destination, roundTrip] = formArgs;
  const choice = await repeatWarning(program, origin, destination, roundTrip, { canOpen: true });
  if (!choice) return;
  if (choice.open) {
    openFromHistory(choice.open, null, seatspyNotice);
    return;
  }
  const args = [program, origin, destination, roundTrip, true];
  trackRunning(
    program,
    origin,
    destination,
    roundTrip,
    startSeatspySearch(...args, choice === "fresh" ? freshSession("seatspy", args) : undefined),
  );
});

// The queue: searches that run on the server by themselves, now or from a set
// hour, one at a time per browser of the bot. The server runs each leg as an
// ordinary search of whoever queued it, so the result opens like the history's.
const queueList = document.getElementById("queue-list");
const queueEmpty = document.getElementById("queue-empty");
const queueNotice = document.getElementById("queue-notice");
const queueCount = document.getElementById("queue-count");
const queueTimeInput = document.getElementById("queue-time");
const queueWhenInputs = document.querySelectorAll('input[name="queue-when"]');
const QUEUE_SCHEDULE_KEY = "awardtool.queue.schedule";

const QUEUE_ARGS_BY_SOURCE = {
  "tap-calendar": [tapCalendarArgs, tapNotice],
  "tap-showcase": [tapShowcaseArgs, tapNotice],
  aa: [aaArgs, aaNotice],
  qatar: [qatarArgs, qatarNotice],
  iberia: [iberiaArgs, iberiaNotice],
  seatsaero: [seatsaeroArgs, seatsaeroNotice],
  latam: [latamArgs, latamNotice],
  "latam-pairs": [latamPairsArgs, latamNotice],
  "google-latam": [latamGoogleArgs, latamNotice],
  smiles: [smilesArgs, smilesNotice],
  seatspy: [seatspyArgs, seatspyNotice],
};

const QUEUE_STATUS_LABELS = {
  waiting: "Aguardando",
  running: "Rodando",
  done: "Pronta",
  partial: "Parcial",
  error: "Erro",
  cancelled: "Cancelada",
};

function queueLabel(source, args) {
  if (source === "tap-showcase") return "Vitrine TAP Brasil → Europa";
  if (source === "google-latam") {
    const [origin, destination, cabin, stayDays] = args;
    return `LATAM ${origin} → ${destination} via Google Flights, ${stayDays} dias, na ${LATAM_CABIN_LABELS[cabin] || cabin}`;
  }
  if (source === "latam-pairs") {
    const [origin, destination, cabin] = args;
    return `LATAM ${origin} → ${destination}, datas testadas na ${LATAM_CABIN_LABELS[cabin] || cabin}`;
  }
  if (source === "seatsaero") {
    const [origin, destination, options, roundTrip] = args;
    const detail = [SEATSAERO_CABIN_LABELS[options.cabin] || options.cabin, options.carrier].filter(Boolean).join(", ");
    return `Seats Aero ${origin} → ${destination}${roundTrip ? ", ida e volta" : ""}, ${detail}`;
  }
  if (source === "smiles" && args[5]) {
    const [origin, destination, ceilings, roundTrip] = args;
    const limits = Object.entries(ceilings)
      .filter(([, miles]) => miles != null)
      .map(([cabin, miles]) => `${SMILES_CABIN_LABELS[cabin]} até ${milesK(miles)}`);
    return `Smiles ${origin} → ${destination}${roundTrip ? ", ida e volta" : ""}, guiada, ${limits.join(", ")}`;
  }
  if (source === "seatspy") {
    const [program, origin, destination, roundTrip] = args;
    return `${PROGRAM_LABELS[program] || program} (SeatSpy) ${origin} → ${destination}${roundTrip ? ", ida e volta" : ""}`;
  }
  const [origin, destination] = args;
  const roundTrip = source === "latam" || (source === "aa" ? args[5] : args[source === "smiles" || source === "qatar" || source === "iberia" ? 3 : 2]);
  const detail = source === "aa" ? `, ${AA_CABIN_LABELS[args[2]] || args[2]}` : "";
  return `${PROGRAM_LABELS[source] || PROGRAM_LABELS[PROGRAM_BY_SOURCE[source]] || source} ${origin} → ${destination}${roundTrip ? ", ida e volta" : ""}${detail}`;
}

function loadQueueSchedule() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUEUE_SCHEDULE_KEY));
    if (saved?.when === "at" && /^\d{2}:\d{2}$/.test(saved.time)) {
      queueTimeInput.value = saved.time;
      for (const input of queueWhenInputs) input.checked = input.value === "at";
    }
  } catch (err) {
    console.debug("Horário da fila não lido do navegador:", err);
  }
}

function saveQueueSchedule() {
  const when = [...queueWhenInputs].find((input) => input.checked)?.value ?? "now";
  try {
    localStorage.setItem(QUEUE_SCHEDULE_KEY, JSON.stringify({ when, time: queueTimeInput.value }));
  } catch (err) {
    console.debug("Horário da fila não guardado no navegador:", err);
  }
}

// The next time this clock shows the chosen hour: 02:00 asked at 23:00 is tonight,
// asked at 03:00 it is tomorrow.
function queueRunAfter() {
  const when = [...queueWhenInputs].find((input) => input.checked)?.value;
  if (when !== "at" || !queueTimeInput.value) return null;
  const [hours, minutes] = queueTimeInput.value.split(":").map(Number);
  const next = new Date();
  next.setHours(hours, minutes, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  return next;
}

function queueWhenText(date) {
  if (date <= new Date()) return "assim que possível";
  const today = new Date().toDateString() === date.toDateString();
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return today ? `hoje às ${time}` : `amanhã às ${time}`;
}

async function enqueueFromForm(button) {
  const source = button.dataset.queueSource;
  const [readArgs, noticeEl] = QUEUE_ARGS_BY_SOURCE[source];
  const args = readArgs();
  if (!args) return;
  const runAfter = queueRunAfter();
  const label = queueLabel(source, args);
  button.disabled = true;
  try {
    const response = await apiFetch("/api/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        args,
        legs: LEG_BODIES_BY_SOURCE[source](args),
        label,
        ...(runAfter && { runAfter: runAfter.toISOString() }),
      }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || "Falha ao adicionar à fila.");
    const text = `Adicionado à fila: ${label}, execução ${queueWhenText(new Date(body.runAfter))}. Andamento na aba Fila.`;
    showNotice(noticeEl, text);
    queuedNotices.set(body.id, { noticeEl, text });
  } catch (err) {
    showNotice(noticeEl, err.message);
  } finally {
    button.disabled = false;
  }
}

function createQueueItem(item) {
  const row = document.createElement("div");
  row.className = `history-item queue-item history-item-${item.status}`;

  const main = document.createElement("div");
  main.className = "history-item-main queue-item-main";
  const label = document.createElement("span");
  label.className = "queue-item-label";
  label.textContent = item.label;
  main.appendChild(label);
  const who = whoSearched(item);
  if (who) {
    const user = document.createElement("span");
    user.className = "history-item-user";
    user.textContent = `por ${who}`;
    main.appendChild(user);
  }

  const right = document.createElement("div");
  right.className = "history-item-right";
  const status = document.createElement("span");
  status.className = `history-item-status history-status-${item.status}`;
  status.textContent = QUEUE_STATUS_LABELS[item.status] || item.status;
  const when = document.createElement("span");
  when.className = "history-item-relative queue-item-when";
  if (item.status === "waiting") when.textContent = queueWhenText(new Date(item.runAfter));
  else if (item.status === "running") when.textContent = item.legCount > 1 ? `perna ${item.nextLeg + 1} de ${item.legCount}` : "rodando";
  else if (item.finishedAt) when.textContent = formatRelativeTime(Date.parse(item.finishedAt));
  right.append(status, when);

  const actions = document.createElement("div");
  actions.className = "history-item-actions";
  const action = (text, onClick, spoken) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button";
    button.textContent = text;
    button.setAttribute("aria-label", `${spoken}: ${item.label}`);
    button.addEventListener("click", () => onClick(button));
    actions.appendChild(button);
  };
  const post = async (button, path) => {
    clearNotice(queueNotice);
    button.disabled = true;
    try {
      const response = await apiFetch(`/api/queue/${encodeURIComponent(item.id)}/${path}`, { method: "POST" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Falha ao alterar o item.");
      refreshQueue();
    } catch (err) {
      showNotice(queueNotice, err.message);
      button.disabled = false;
    }
  };
  if (item.status === "waiting" && Date.parse(item.runAfter) > Date.now()) action("Rodar agora", (button) => post(button, "run-now"), "Rodar agora");
  if (item.status === "running") action("Ver", () => showSourceTab(item.source), "Ver a busca rodando");
  if (item.status === "waiting" || item.status === "running") action("Cancelar", (button) => post(button, "cancel"), "Cancelar");
  if (item.status === "done" || item.status === "partial") {
    action("Abrir", (button) => openFromHistory({ groupId: item.id }, button, queueNotice), "Abrir o resultado");
  }

  row.append(main, right, actions);
  if (item.error) {
    const error = document.createElement("p");
    error.className = "queue-item-error";
    error.textContent = item.error;
    row.appendChild(error);
  }
  return row;
}

const QUEUE_GROUPS = [
  ["Rodando", (item) => item.status === "running"],
  ["Aguardando", (item) => item.status === "waiting"],
  ["Terminados nas últimas 48 h", (item) => !["running", "waiting"].includes(item.status)],
];

let queueLoad = null;
// The notice under a form follows its item: waiting, running, then gone.
const queuedNotices = new Map();

function followQueueNotices(items) {
  for (const [id, notice] of queuedNotices) {
    const item = items.find((candidate) => candidate.id === id);
    if (item?.status === "waiting") continue;
    const shown = !notice.noticeEl.hidden && notice.noticeEl.textContent === notice.text;
    if (item?.status === "running") {
      notice.text = `Executando da fila: ${item.label}. Resultado no card abaixo.`;
      if (shown) notice.noticeEl.textContent = notice.text;
      continue;
    }
    queuedNotices.delete(id);
    if (shown) clearNotice(notice.noticeEl);
  }
}

async function loadQueue() {
  const response = await apiFetch("/api/queue");
  const body = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body)) throw new Error(body?.error || "Falha ao carregar a fila.");
  const pending = body.filter((item) => item.status === "waiting" || item.status === "running").length;
  queueCount.textContent = pending;
  queueCount.hidden = pending === 0;
  followQueueNotices(body);
  return body;
}

async function renderQueue() {
  clearNotice(queueNotice);
  let items;
  try {
    items = await loadQueue();
  } catch (err) {
    showNotice(queueNotice, err.message);
    return;
  }
  queueList.innerHTML = "";
  queueEmpty.hidden = items.length > 0;
  for (const [title, belongs] of QUEUE_GROUPS) {
    const group = items.filter(belongs);
    if (group.length === 0) continue;
    // Finished ones newest first; the others in the order they run.
    if (title.startsWith("Terminados")) group.sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
    const section = document.createElement("section");
    section.className = "day-group";
    const header = document.createElement("div");
    header.className = "day-header";
    const label = document.createElement("h2");
    label.className = "day-label queue-group-title";
    label.textContent = title;
    const count = document.createElement("span");
    count.className = "day-subtitle";
    count.textContent = plural(group.length, "item", "itens");
    header.append(label, count);
    section.appendChild(header);
    for (const item of group) section.appendChild(createQueueItem(item));
    queueList.appendChild(section);
  }
}

// Every change on the server ends up here; the count on the tab stays current
// even with the tab closed.
function refreshQueue() {
  clearTimeout(queueLoad);
  queueLoad = setTimeout(() => {
    if (panels.queue.hidden) loadQueue().catch((err) => console.debug("Contagem da fila não atualizada:", err));
    else renderQueue();
  }, 300);
}

for (const button of document.querySelectorAll(".queue-button")) {
  button.addEventListener("click", () => enqueueFromForm(button));
}
for (const input of [...queueWhenInputs, queueTimeInput]) input.addEventListener("change", saveQueueSchedule);
queueTimeInput.addEventListener("input", () => {
  for (const input of queueWhenInputs) input.checked = input.value === "at";
});
loadQueueSchedule();
refreshQueue();

// Reenvios: portal routes nobody sent lately, read live from the alert portal.
const resendForm = document.getElementById("resend-form");
const resendDaysSelect = document.getElementById("resend-days");
const resendCabinSelect = document.getElementById("resend-cabin");
const resendSummary = document.getElementById("resend-summary");
const resendNotice = document.getElementById("resend-notice");
const resendLoading = document.getElementById("resend-loading");
const resendList = document.getElementById("resend-list");
const resendFilters = document.getElementById("resend-filters");
const resendStatusBar = document.getElementById("resend-status");
const resendAirlineSelect = document.getElementById("resend-airline");
const resendProgramSelect = document.getElementById("resend-program");
const resendSearchInput = document.getElementById("resend-search");
const resendSortSelect = document.getElementById("resend-sort");
const resendQueueSmilesButton = document.getElementById("resend-queue-smiles");
const resendQueueHint = document.getElementById("resend-queue-hint");

// The portal names the operating airline; the bot searches by program. Only the
// airlines a tab here can search get the button.
const RESEND_PROGRAM_BY_AIRLINE = {
  "American Airlines": "AA",
  LATAM: "LATAM",
  GOL: "SMILES",
  "Qatar Airways": "QATAR",
  "TAP Air Portugal": "tap-calendar",
  Iberia: "IB",
  "Air France": "AF",
  KLM: "KLM",
  "Etihad Airways": "EY",
  "British Airways": "BA",
  "Cathay Pacific": "CX",
  Qantas: "QF",
};
const AA_CABIN_BY_PORTAL = { "Econômica": "economy", "Premium Economy": "premium", Executiva: "business", "Primeira Classe": "first" };
const CABIN_CLASS_BY_PORTAL = { "Econômica": "cabin-economy", "Premium Economy": "cabin-premium", Executiva: "cabin-business", "Primeira Classe": "cabin-first" };
const RESEND_GROUPS = [
  ["Especiais", (entry) => entry.cabin === "Executiva" || entry.cabin === "Primeira Classe"],
  ["Econômicas", (entry) => entry.cabin !== "Executiva" && entry.cabin !== "Primeira Classe"],
];
const RESEND_STATUSES = [
  { kind: "ready", label: "Pronto", title: "Datas à frente em todas as pernas, e o Seats Aero buscou nos últimos 7 dias" },
  { kind: "check", label: "Conferir", title: "Datas futuras, mas busca antiga, nunca executada ou com uma perna já vencida: busque novamente antes de enviar" },
  { kind: "expired", label: "Vencido", title: "Todas as datas cadastradas já passaram" },
  { kind: "no_dates", label: "Sem datas", title: "Nenhuma data cadastrada no portal" },
  { kind: "unreadable", label: "Ilegível", title: "Linha de datas no portal com erro de digitação: corrija no portal" },
];
const RESEND_STATUS_RANK = Object.fromEntries(RESEND_STATUSES.map((status, index) => [status.kind, index]));
const RESEND_DATE_FIELDS = {
  datas_ida_text: "ida",
  datas_ida_text_offpeak: "ida off-peak",
  datas_ida_text_parceira: "ida parceira",
  datas_volta_text: "volta",
  datas_volta_text_offpeak: "volta off-peak",
  datas_volta_text_parceira: "volta parceira",
};
const resendShownStatuses = new Set(["ready", "check"]);
const SMILES_CABIN_BY_PORTAL = { "Econômica": "economy", "Premium Economy": "premium", Executiva: "business" };
const SMILES_CABIN_LABELS = { economy: "Econômica", premium: "Conforto", business: "Executiva" };
let resendSmilesEntries = [];

const milesK = (miles) => `${(miles / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}K`;

// A guided Smiles search with the Smiles value of the route's last alert as the
// ceiling: what the team already found worth sending.
function smilesQueueArgs(entry) {
  const cabin = SMILES_CABIN_BY_PORTAL[entry.cabin];
  if (!cabin || entry.smiles?.kind !== "miles") return null;
  const ceilings = { economy: null, premium: null, business: null, [cabin]: entry.smiles.miles };
  return [entry.origin, entry.destination, ceilings, entry.roundTrip, {}, true];
}

// One search per route: the guide reads every cabin in a single Seats Aero call,
// so a route alerted in two cabins merges both ceilings.
function mergedSmilesArgs(entries) {
  const byRoute = new Map();
  for (const entry of entries) {
    const [origin, destination, ceilings, roundTrip, period, guided] = smilesQueueArgs(entry);
    const key = `${origin}-${destination}`;
    const merged = byRoute.get(key);
    if (!merged) {
      byRoute.set(key, [origin, destination, ceilings, roundTrip, period, guided]);
      continue;
    }
    for (const [cabin, miles] of Object.entries(ceilings)) {
      if (miles != null) merged[2][cabin] = Math.max(miles, merged[2][cabin] ?? 0);
    }
    merged[3] = merged[3] || roundTrip;
  }
  return [...byRoute.values()];
}

async function queueSmilesFromAlerts(entries) {
  const response = await apiFetch("/api/queue");
  const items = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(items)) throw new Error(items?.error || "Falha ao ler a fila.");
  const busy = new Set();
  for (const item of items) {
    if (item.source !== "smiles" || (item.status !== "waiting" && item.status !== "running")) continue;
    for (const [cabin, miles] of Object.entries(item.args[2] || {})) {
      if (miles != null) busy.add(`${item.args[0]}-${item.args[1]}-${cabin}`);
    }
  }
  const runAfter = queueRunAfter();
  let queued = 0;
  let skipped = 0;
  let when = null;
  for (const args of mergedSmilesArgs(entries)) {
    const [origin, destination, ceilings] = args;
    const cabins = Object.keys(ceilings).filter((cabin) => ceilings[cabin] != null);
    const fresh = cabins.filter((cabin) => !busy.has(`${origin}-${destination}-${cabin}`));
    if (fresh.length === 0) {
      skipped++;
      continue;
    }
    for (const cabin of cabins) if (!fresh.includes(cabin)) ceilings[cabin] = null;
    const added = await apiFetch("/api/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "smiles",
        args,
        legs: LEG_BODIES_BY_SOURCE.smiles(args),
        label: queueLabel("smiles", args),
        ...(runAfter && { runAfter: runAfter.toISOString() }),
      }),
    });
    const body = await added.json().catch(() => null);
    if (!added.ok) throw new Error(`${queued} adicionada(s) à fila; ${origin}-${destination} com falha: ${body?.error || `HTTP ${added.status}`}`);
    for (const cabin of fresh) busy.add(`${origin}-${destination}-${cabin}`);
    queued++;
    when = new Date(body.runAfter);
  }
  return { queued, skipped, when };
}

function queuedSmilesText({ queued, skipped, when }) {
  const parts = [];
  if (queued > 0) parts.push(`${plural(queued, "busca guiada da Smiles adicionada", "buscas guiadas da Smiles adicionadas")} à fila; execução ${queueWhenText(when)}.`);
  if (skipped > 0) parts.push(`${plural(skipped, "trecho ignorado", "trechos ignorados")}: já na fila da Smiles.`);
  return `${parts.join(" ")} Andamento na aba Fila.`;
}
let resendData = null;
let resendRequest = 0;

const calendarDate = (iso) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

function tripDate(date) {
  const [year, month, day] = date.split("-");
  return Number(year) === new Date().getFullYear() ? `${day}/${month}` : `${day}/${month}/${year.slice(2)}`;
}

function aheadText({ outbound, inbound }) {
  if (outbound > 0 && inbound > 0) return `${plural(outbound, "data", "datas")} de ida e ${inbound} de volta à frente`;
  return outbound > 0 ? `${plural(outbound, "data", "datas")} de ida à frente` : `${plural(inbound, "data", "datas")} de volta à frente`;
}

function resendDatesFacts(dates) {
  switch (dates.kind) {
    case "ready":
      return [aheadText(dates.future), `próxima ${tripDate(dates.nextDate)}`, `Seats Aero buscou ${formatRelativeTime(Date.parse(dates.searchedAt))}`];
    case "check": {
      const why = dates.reasons.map((reason) => {
        if (reason === "never_searched") return "Seats Aero nunca buscou";
        if (reason === "stale_search") return `Seats Aero buscou em ${calendarDate(dates.searchedAt)}`;
        return dates.future.outbound === 0 ? "a ida já passou" : "a volta já passou";
      });
      return [aheadText(dates.future), `próxima ${tripDate(dates.nextDate)}`, ...why.map((text) => ({ text, className: "resend-why" }))];
    }
    case "expired":
      return [{ text: `a última data (${tripDate(dates.lastDate)}) já passou`, className: "resend-why" }];
    case "no_dates":
      return ["nenhuma data no portal"];
    case "unreadable":
      return [{ text: `${RESEND_DATE_FIELDS[dates.field] || dates.field} ilegível: "${dates.line}"`, className: "resend-why" }];
  }
  throw new Error(`Situação de datas desconhecida: ${dates.kind}`);
}

function programsText(programs) {
  const shown = programs.filter((program) => program.name).slice(0, 3);
  if (shown.length === 0) return null;
  const parts = shown.map((program) => {
    const miles = /^\d+$/.test(program.miles) ? Number(program.miles).toLocaleString("pt-BR") : program.miles;
    return miles ? `${program.name} ${miles} ${program.unit}` : program.name;
  });
  const more = programs.filter((program) => program.name).length - shown.length;
  return { text: parts.join(" · ") + (more > 0 ? ` +${more}` : ""), className: "resend-programs" };
}

// The server holds a search while its program is busy and the card shows
// "Na fila", so submitting right away is all the queueing needed.
function startResendSearch(item) {
  repeatSearch(item);
  const forms = { AA: aaForm, LATAM: latamForm, SMILES: smilesForm, QATAR: qatarForm, "tap-calendar": tapCalendarForm };
  const form = forms[item.program] ?? (seatspyProgramSelect.value === item.program ? seatspyForm : null);
  form?.requestSubmit();
}

function createResendItem(entry) {
  const row = document.createElement("div");
  row.className = "history-item resend-item";

  const main = document.createElement("div");
  main.className = "history-item-main";
  const airline = document.createElement("span");
  airline.className = "resend-airline";
  airline.textContent = entry.airline;
  airline.title = entry.airline;
  const route = document.createElement("span");
  route.className = "history-item-route";
  appendRoute(route, entry.origin, entry.destination, entry.roundTrip);
  main.append(route, airline);

  const cabin = document.createElement("div");
  cabin.className = "history-item-cabins";
  const cabinTag = document.createElement("span");
  cabinTag.className = `history-item-cabin ${CABIN_CLASS_BY_PORTAL[entry.cabin] || ""}`;
  cabinTag.textContent = entry.cabin;
  const status = RESEND_STATUSES[RESEND_STATUS_RANK[entry.dates.kind]];
  const statusTag = document.createElement("span");
  statusTag.className = `history-item-status resend-status-${entry.dates.kind}`;
  statusTag.textContent = status.label;
  statusTag.title = status.title;
  cabin.append(cabinTag, statusTag);

  const facts = document.createElement("div");
  facts.className = "resend-facts";
  setFacts(facts, [
    entry.lastSentAt
      ? { text: `enviado ${formatRelativeTime(Date.parse(entry.lastSentAt))} (${calendarDate(entry.lastSentAt)})`, className: "resend-last-sent" }
      : { text: "sem envio registrado", className: "resend-last-sent" },
    ...resendDatesFacts(entry.dates),
    entry.lastBotSearchAt && `bot buscou o par ${formatRelativeTime(Date.parse(entry.lastBotSearchAt))}`,
    entry.routeIds.length > 1 && `${entry.routeIds.length} cadastros iguais no portal`,
    entry.recipe && (entry.recipe.count > 1 ? `${entry.recipe.count} receitas: ${entry.recipe.names.join(", ")}` : `receita: ${entry.recipe.names[0]}`),
  ]);
  const programs = programsText(entry.programs);
  if (programs) {
    const line = document.createElement("span");
    line.className = programs.className;
    line.textContent = programs.text;
    facts.appendChild(line);
  }

  const actions = document.createElement("div");
  actions.className = "history-item-actions resend-actions";
  const program = RESEND_PROGRAM_BY_AIRLINE[entry.airline];
  if (program) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button";
    setIconLabel(button, "repeat", "Buscar de novo");
    button.setAttribute("aria-label", `Buscar de novo ${entry.origin} para ${entry.destination}, ${entry.airline}, ${entry.cabin}`);
    button.addEventListener("click", () =>
      startResendSearch({
        program,
        origin: entry.origin,
        destination: entry.destination,
        roundTrip: entry.roundTrip,
        cabin: AA_CABIN_BY_PORTAL[entry.cabin],
        passengers: 1,
      }),
    );
    actions.appendChild(button);
  }
  if (smilesQueueArgs(entry)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button";
    setIconLabel(button, "repeat", `Smiles na fila · ${milesK(entry.smiles.miles)}`);
    button.title = `Busca guiada pelo Seats Aero na Smiles, com teto de ${milesK(entry.smiles.miles)} na ${entry.cabin}: o valor da Smiles no último alerta. Executa no horário da aba Fila.`;
    button.setAttribute("aria-label", `Pôr na fila da Smiles ${entry.origin} para ${entry.destination}, ${entry.cabin}, até ${milesK(entry.smiles.miles)}`);
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        showNotice(resendNotice, queuedSmilesText(await queueSmilesFromAlerts([entry])));
      } catch (err) {
        showNotice(resendNotice, err.message);
        button.disabled = false;
      }
    });
    actions.appendChild(button);
  }
  if (entry.recipe) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button";
    setIconLabel(button, "repeat", "Receita no Seats Aero");
    button.title = `Abre a aba Seats Aero com os programas e o teto das receitas do trecho no portal (${entry.recipe.names.join(", ")}).`;
    button.setAttribute("aria-label", `Receita no Seats Aero para ${entry.origin} para ${entry.destination}, ${entry.airline}, ${entry.cabin}`);
    button.addEventListener("click", () =>
      prefillSeatsAero({
        origin: entry.origin,
        destination: entry.destination,
        roundTrip: entry.roundTrip,
        cabin: AA_CABIN_BY_PORTAL[entry.cabin],
        carrier: entry.airline,
        recipe: entry.recipe,
      }),
    );
    actions.appendChild(button);
  } else if (!program && seatsAeroCarrier(entry.airline)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-button";
    setIconLabel(button, "repeat", "Buscar no Seats Aero");
    button.setAttribute("aria-label", `Buscar no Seats Aero ${entry.origin} para ${entry.destination}, ${entry.airline}, ${entry.cabin}`);
    button.addEventListener("click", () =>
      prefillSeatsAero({
        origin: entry.origin,
        destination: entry.destination,
        roundTrip: entry.roundTrip,
        cabin: AA_CABIN_BY_PORTAL[entry.cabin],
        carrier: entry.airline,
      }),
    );
    actions.appendChild(button);
  } else if (!program) {
    const none = document.createElement("span");
    none.className = "resend-no-tab";
    none.textContent = "Sem aba no bot";
    none.title = `Sem busca no bot para ${entry.airline}. Use o portal ou o AwardTool.`;
    actions.appendChild(none);
  }

  row.append(main, cabin, facts, actions);
  return row;
}

function resendSection(title, entries, subtitle) {
  const section = document.createElement("section");
  section.className = "day-group";
  const header = document.createElement("div");
  header.className = "day-header";
  const label = document.createElement("h2");
  label.className = "day-label queue-group-title";
  label.textContent = title;
  const count = document.createElement("span");
  count.className = "day-subtitle";
  count.textContent = subtitle ?? plural(entries.length, "trecho", "trechos");
  header.append(label, count);
  section.appendChild(header);
  for (const entry of entries) section.appendChild(createResendItem(entry));
  return section;
}

function resendSorter(order) {
  const sentTime = (entry) => (entry.lastSentAt ? Date.parse(entry.lastSentAt) : -Infinity);
  const ahead = (entry) => ("future" in entry.dates ? entry.dates.future.outbound + entry.dates.future.inbound : -1);
  const next = (entry) => ("nextDate" in entry.dates ? entry.dates.nextDate : "9999");
  if (order === "oldest") return (a, b) => sentTime(a) - sentTime(b);
  if (order === "most") return (a, b) => ahead(b) - ahead(a) || sentTime(a) - sentTime(b);
  if (order === "soonest") return (a, b) => next(a).localeCompare(next(b)) || sentTime(a) - sentTime(b);
  return (a, b) => RESEND_STATUS_RANK[a.dates.kind] - RESEND_STATUS_RANK[b.dates.kind] || sentTime(a) - sentTime(b);
}

function fillResendSelect(select, values, allLabel) {
  const current = select.value;
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  const options = [...counts].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).map(([value, count]) => new Option(`${value} (${count})`, value));
  select.replaceChildren(new Option(allLabel, ""), ...options);
  select.value = counts.has(current) ? current : "";
}

function fillResendFilters() {
  const entries = [...resendData.stale, ...resendData.neverSent];
  fillResendSelect(resendCabinSelect, entries.map((entry) => entry.cabin), "Todas");
  fillResendSelect(resendAirlineSelect, entries.map((entry) => entry.airline), "Todas");
  fillResendSelect(
    resendProgramSelect,
    entries.flatMap((entry) => [...new Set(entry.programs.map((program) => program.name).filter(Boolean))]),
    "Todos",
  );
  resendFilters.hidden = false;
}

function drawResendStatusBar(countByKind) {
  resendStatusBar.replaceChildren(
    ...RESEND_STATUSES.filter((status) => status.kind !== "unreadable" || countByKind[status.kind] > 0).map((status) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `resend-status-toggle resend-status-${status.kind}`;
      button.title = status.title;
      button.setAttribute("aria-pressed", String(resendShownStatuses.has(status.kind)));
      const label = document.createElement("span");
      label.textContent = status.label;
      const count = document.createElement("span");
      count.className = "resend-status-count";
      count.textContent = String(countByKind[status.kind] || 0);
      button.append(label, count);
      button.addEventListener("click", () => {
        if (resendShownStatuses.has(status.kind)) resendShownStatuses.delete(status.kind);
        else resendShownStatuses.add(status.kind);
        drawResend();
      });
      return button;
    }),
  );
}

function drawResend() {
  resendList.replaceChildren();
  if (!resendData) return;
  const cabin = resendCabinSelect.value;
  const airline = resendAirlineSelect.value;
  const program = resendProgramSelect.value;
  const query = resendSearchInput.value.trim().toUpperCase();
  const matches = (entry) =>
    (!cabin || entry.cabin === cabin) &&
    (!airline || entry.airline === airline) &&
    (!program || entry.programs.some((item) => item.name === program)) &&
    (!query || entry.origin.includes(query) || entry.destination.includes(query));
  const staleMatching = resendData.stale.filter(matches);
  const neverMatching = resendData.neverSent.filter(matches);

  const countByKind = {};
  for (const entry of [...staleMatching, ...neverMatching]) countByKind[entry.dates.kind] = (countByKind[entry.dates.kind] || 0) + 1;
  drawResendStatusBar(countByKind);

  const shown = (entry) => resendShownStatuses.has(entry.dates.kind);
  const sorter = resendSorter(resendSortSelect.value);
  const stale = staleMatching.filter(shown).sort(sorter);
  const never = neverMatching.filter(shown).sort(sorter);
  const hidden = staleMatching.length + neverMatching.length - stale.length - never.length;

  resendSmilesEntries = stale.filter((entry) => smilesQueueArgs(entry));
  const withoutSmiles = stale.length - resendSmilesEntries.length;
  const smilesRoutes = mergedSmilesArgs(resendSmilesEntries).length;
  resendQueueSmilesButton.disabled = smilesRoutes === 0;
  resendQueueSmilesButton.textContent = smilesRoutes > 0 ? `Pôr ${plural(smilesRoutes, "trecho", "trechos")} na fila da Smiles` : "Pôr na fila da Smiles";
  resendQueueHint.textContent =
    `Busca guiada pelo Seats Aero, com o valor da Smiles do último alerta como teto; execução ${queueWhenText(queueRunAfter() ?? new Date())} (horário da aba Fila).` +
    (withoutSmiles > 0 ? ` ${plural(withoutSmiles, "trecho exibido fora da fila", "trechos exibidos fora da fila")}: sem valor da Smiles no último alerta ou cabine não vendida pela Smiles.` : "");

  setFacts(resendSummary, [
    plural(stale.length, `trecho sem envio há mais de ${resendData.days} dias`, `trechos sem envio há mais de ${resendData.days} dias`),
    !cabin && !airline && !program && !query && `${resendData.sentRecently} enviados nesse período`,
    plural(never.length, "sem envio registrado", "sem envio registrado"),
    hidden > 0 && plural(hidden, "escondido pela situação", "escondidos pela situação"),
    resendData.logStartsAt && `histórico de envios desde ${new Date(resendData.logStartsAt).toLocaleDateString("pt-BR")}`,
  ]);
  resendSummary.hidden = false;

  for (const [title, belongs] of RESEND_GROUPS) {
    const entries = stale.filter(belongs);
    if (entries.length > 0) resendList.appendChild(resendSection(title, entries));
  }
  if (stale.length === 0) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent =
      staleMatching.length === 0
        ? `Nenhum trecho com envio registrado está há mais de ${resendData.days} dias sem sair, com esses filtros.`
        : "Nenhum trecho nas situações marcadas. Ative outra situação acima.";
    resendList.appendChild(empty);
  }
  if (never.length > 0) {
    // Folded: hundreds of rows, and some may have gone out before the log began.
    const details = document.createElement("details");
    details.className = "resend-never";
    const summary = document.createElement("summary");
    summary.textContent = `Sem envio registrado (${never.length})`;
    details.append(
      summary,
      resendSection("Sem envio registrado", never, "o histórico do portal pode não ter envios antigos"),
    );
    resendList.appendChild(details);
  }
}

resendQueueSmilesButton.addEventListener("click", async () => {
  const entries = resendSmilesEntries;
  const when = queueWhenText(queueRunAfter() ?? new Date());
  if (!window.confirm(`Pôr ${plural(mergedSmilesArgs(entries).length, "busca guiada", "buscas guiadas")} da Smiles na fila, para rodar ${when}?`)) return;
  resendQueueSmilesButton.disabled = true;
  try {
    showNotice(resendNotice, queuedSmilesText(await queueSmilesFromAlerts(entries)));
  } catch (err) {
    showNotice(resendNotice, err.message);
  } finally {
    resendQueueSmilesButton.disabled = false;
  }
});

async function renderResend() {
  const request = ++resendRequest;
  clearNotice(resendNotice);
  resendLoading.hidden = false;
  try {
    // Routes no tab searches get "Buscar no Seats Aero" when its airline map is known.
    await loadSeatsAeroOptions().catch((err) => console.warn("Programas do Seats Aero não carregaram:", err));
    const response = await apiFetch(`/api/portal/resend?days=${encodeURIComponent(resendDaysSelect.value)}`);
    const body = await response.json().catch(() => null);
    if (request !== resendRequest) return;
    if (!response.ok || !body) throw new Error(body?.error || `O servidor respondeu ${response.status} ao ler o portal.`);
    resendData = body;
    fillResendFilters();
    drawResend();
  } catch (err) {
    if (request !== resendRequest) return;
    resendData = null;
    resendFilters.hidden = true;
    resendSummary.hidden = true;
    resendList.replaceChildren();
    showNotice(resendNotice, err.message);
  } finally {
    if (request === resendRequest) resendLoading.hidden = true;
  }
}

resendForm.addEventListener("submit", (event) => {
  event.preventDefault();
  renderResend();
});
resendDaysSelect.addEventListener("change", renderResend);
for (const control of [resendCabinSelect, resendAirlineSelect, resendProgramSelect, resendSortSelect]) control.addEventListener("change", drawResend);
resendSearchInput.addEventListener("input", drawResend);

// Runs last: every source's functions and form elements must already exist.
const tabFromUrl = location.hash.slice(1);
if (Object.hasOwn(panels, tabFromUrl)) activateTab(tabFromUrl);
if (tabFromUrl === "seatspy") updateSeatspyHints();
restoreSearches();
// The feed labels cards by who searched, and yours from another device should say "você".
whoAmI.finally(openFeed);
