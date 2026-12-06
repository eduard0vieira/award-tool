function readIdleMinutes(): number {
  const raw = process.env.IDLE_MINUTES;
  if (raw === undefined || raw.trim() === "") return 10;
  const minutes = Number(raw);
  // "dez" would become NaN and the idle timer would fire immediately: every
  // search would pay the session reopen with nothing in the log saying why.
  if (!Number.isFinite(minutes) || minutes < 0) {
    throw new Error(`IDLE_MINUTES inválido: "${raw}". Use minutos (ex.: 10) ou 0 para desligar.`);
  }
  return minutes;
}

export type Credentials = { user: string; pass: string };

function readCredentials(): Credentials | null {
  const user = process.env.BOT_AUTH_USER;
  const pass = process.env.BOT_AUTH_PASS;
  return user && pass ? { user, pass } : null;
}

export type PortalAccess = { url: string; key: string; email: string; password: string } | { missing: string[] };

function readPortalAccess(): PortalAccess {
  const values = {
    PORTAL_SUPABASE_URL: process.env.PORTAL_SUPABASE_URL?.trim() ?? "",
    PORTAL_SUPABASE_KEY: process.env.PORTAL_SUPABASE_KEY?.trim() ?? "",
    PORTAL_EMAIL: process.env.PORTAL_EMAIL?.trim() ?? "",
    PORTAL_PASSWORD: process.env.PORTAL_PASSWORD ?? "",
  };
  const missing = Object.entries(values).filter(([, value]) => value === "").map(([name]) => name);
  if (missing.length > 0) return { missing };
  return { url: values.PORTAL_SUPABASE_URL, key: values.PORTAL_SUPABASE_KEY, email: values.PORTAL_EMAIL, password: values.PORTAL_PASSWORD };
}

export const config = {
  portal: readPortalAccess(),
  port: process.env.PORT ? parseInt(process.env.PORT, 10) : 5555,
  // Machine credentials (alert renderer, supervisor). People log in with the
  // users in the database.
  credentials: readCredentials(),
  loginDisabled: process.env.LOGIN_DISABLED === "true",
  // A finished identical search this recent is offered instead of a new one.
  searchReuseHours: Number(process.env.SEARCH_REUSE_HOURS) || 6,
  searchResultRetentionDays: Number(process.env.SEARCH_RESULT_RETENTION_DAYS) || 30,
  // Sessions idle this long are closed to give the RAM back (a SeatSpy session
  // costs ~450 MB); reopening costs ~6s once per burst of searches.
  idleMinutes: readIdleMinutes(),
  // An unanswered question holds a browser slot, so it gives up and stops the search.
  answerTimeoutMs: Number(process.env.ANSWER_TIMEOUT_MS) || 15 * 60_000,
  latamPairs: Number(process.env.LATAM_PAIRS) || 5,
  concurrency: {
    awardtool: Number(process.env.AWARDTOOL_CONCURRENCY) || 3,
    seatspy: Number(process.env.SEATSPY_CONCURRENCY) || 3,
    // AA, LATAM and Smiles share the user's real Chrome and Akamai watches the IP.
    aa: Number(process.env.AA_CONCURRENCY) || 2,
    latam: Number(process.env.LATAM_CONCURRENCY) || 2,
    smiles: Number(process.env.SMILES_CONCURRENCY) || 2,
    // Iberia's login drops within minutes and the site has already cut a burst once.
    iberia: Number(process.env.IBERIA_CONCURRENCY) || 1,
    // One Miles&Go account: two sweeps at once would double its calls.
    tapMiles: Number(process.env.TAP_MILES_CONCURRENCY) || 1,
    // One member session: two sweeps at once would double the calls on the same account.
    qatar: Number(process.env.QATAR_CONCURRENCY) || 1,
    google: Number(process.env.GOOGLE_FLIGHTS_CONCURRENCY) || 1,
    seatsaero: Number(process.env.SEATSAERO_CONCURRENCY) || 2,
  },
  seatsAeroKey: process.env.SEATS_AERO_API_KEY?.trim() || null,
};
