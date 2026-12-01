export type SeatsAeroProgram = { id: string; name: string; unit: string };

// Every source the Partner API answers for, probed one by one on 2026-12-01
// (docs/CONTEXT.md, "Seats Aero: recon"). `/search` takes an unknown source as
// "no availability" without any error, so nothing outside this list is sent.
// Names as the alert portal spells them (KNOWN_PROGRAMS), so the alert matches.
export const SEATS_AERO_PROGRAMS: SeatsAeroProgram[] = [
  { id: "aeroplan", name: "Air Canada Aeroplan", unit: "milhas" },
  { id: "aeromexico", name: "Aeromexico Rewards", unit: "pontos" },
  { id: "alaska", name: "Alaska Atmos Rewards", unit: "milhas" },
  { id: "american", name: "American Airlines AAdvantage", unit: "milhas" },
  { id: "azul", name: "Azul Fidelidade", unit: "pontos" },
  { id: "british", name: "British Airways Club", unit: "Avios" },
  { id: "delta", name: "Delta SkyMiles", unit: "milhas" },
  { id: "emirates", name: "Emirates Skywards", unit: "milhas" },
  { id: "ethiopian", name: "Ethiopian ShebaMiles", unit: "milhas" },
  { id: "etihad", name: "Etihad Guest", unit: "milhas" },
  { id: "eurobonus", name: "SAS EuroBonus", unit: "pontos" },
  { id: "finnair", name: "Finnair Plus", unit: "Avios" },
  { id: "flyingblue", name: "Air France-KLM Flying Blue", unit: "milhas" },
  { id: "iberia", name: "Iberia Club", unit: "Avios" },
  { id: "jal", name: "JAL Mileage Bank", unit: "milhas" },
  { id: "jetblue", name: "JetBlue TrueBlue", unit: "pontos" },
  { id: "latam", name: "LATAM Pass", unit: "milhas" },
  { id: "lifemiles", name: "Avianca LifeMiles", unit: "milhas" },
  { id: "lufthansa", name: "Lufthansa Miles & More", unit: "milhas" },
  { id: "qantas", name: "Qantas Frequent Flyer", unit: "pontos" },
  { id: "qatar", name: "Qatar Privilege Club", unit: "Avios" },
  { id: "saudia", name: "Saudia AlFursan", unit: "milhas" },
  { id: "singapore", name: "Singapore KrisFlyer", unit: "milhas" },
  { id: "smiles", name: "Smiles", unit: "milhas" },
  { id: "turkish", name: "Turkish Miles&Smiles", unit: "milhas" },
  { id: "united", name: "United MileagePlus", unit: "milhas" },
  { id: "velocity", name: "Virgin Australia Velocity", unit: "pontos" },
  { id: "virginatlantic", name: "Virgin Atlantic Flying Club", unit: "milhas" },
];

export const SEATS_AERO_PROGRAM_IDS = SEATS_AERO_PROGRAMS.map((program) => program.id);

export function seatsAeroProgram(id: string): SeatsAeroProgram {
  const program = SEATS_AERO_PROGRAMS.find((candidate) => candidate.id === id);
  if (!program) throw new Error(`Programa do Seats Aero desconhecido: "${id}".`);
  return program;
}

export type SeatsAeroCarrier = { name: string; codes: string[]; programs: string[] };

const STAR = ["united", "aeroplan", "lifemiles"];
const ONEWORLD = ["british", "alaska", "finnair", "qatar"];
const SKYTEAM = ["flyingblue", "aeromexico", "delta"];

// Which programs find seats on each operating airline: the alert portal's
// CARRIER_TO_SOURCES (seats-aero-search, set airline by airline by Rony on
// 2026-10-20), plus the airline's own program where the API serves it and the
// portal's list did not know it yet (azul, iberia, jal, latam, saudia,
// singapore, turkish). Names as the portal spells the airline.
export const SEATS_AERO_CARRIERS: SeatsAeroCarrier[] = [
  { name: "Lufthansa", codes: ["LH"], programs: STAR },
  { name: "Swiss", codes: ["LX"], programs: STAR },
  { name: "Austrian", codes: ["OS"], programs: STAR },
  { name: "TAP Air Portugal", codes: ["TP"], programs: STAR },
  { name: "Aegean", codes: ["A3"], programs: STAR },
  { name: "ANA", codes: ["NH"], programs: STAR },
  { name: "Air China", codes: ["CA"], programs: STAR },
  { name: "Asiana Airlines", codes: ["OZ"], programs: STAR },
  { name: "Singapore Airlines", codes: ["SQ"], programs: [...STAR, "singapore"] },
  { name: "Turkish Airlines", codes: ["TK"], programs: [...STAR, "turkish"] },
  { name: "United Airlines", codes: ["UA"], programs: STAR },
  { name: "Air Canada", codes: ["AC"], programs: STAR },
  { name: "Avianca", codes: ["AV"], programs: STAR },
  { name: "Copa Airlines", codes: ["CM"], programs: STAR },
  { name: "Ethiopian Airlines", codes: ["ET"], programs: STAR },
  { name: "South African Airways", codes: ["SA"], programs: STAR },
  { name: "ITA Airways", codes: ["AZ"], programs: STAR },
  { name: "EgyptAir", codes: ["MS"], programs: STAR },
  { name: "Thai Airways", codes: ["TG"], programs: STAR },
  { name: "British Airways", codes: ["BA"], programs: ONEWORLD },
  { name: "Iberia", codes: ["IB"], programs: [...ONEWORLD, "iberia"] },
  { name: "Finnair", codes: ["AY"], programs: ONEWORLD },
  { name: "Qatar Airways", codes: ["QR"], programs: ONEWORLD },
  { name: "Japan Airlines", codes: ["JL"], programs: [...ONEWORLD, "jal"] },
  { name: "Cathay Pacific", codes: ["CX"], programs: ONEWORLD },
  // The portal leaves Qatar out for Qantas: it does not issue Qantas well.
  { name: "Qantas", codes: ["QF"], programs: ["british", "alaska", "finnair"] },
  { name: "Royal Jordanian", codes: ["RJ"], programs: ONEWORLD },
  { name: "Royal Air Maroc", codes: ["AT"], programs: ONEWORLD },
  { name: "Delta Air Lines", codes: ["DL"], programs: SKYTEAM },
  { name: "Aeroméxico", codes: ["AM"], programs: SKYTEAM },
  { name: "Korean Air", codes: ["KE"], programs: SKYTEAM },
  { name: "China Eastern", codes: ["MU"], programs: SKYTEAM },
  { name: "Saudia", codes: ["SV"], programs: [...SKYTEAM, "saudia"] },
  { name: "American Airlines", codes: ["AA"], programs: ["alaska", "etihad", "smiles"] },
  { name: "Air France", codes: ["AF"], programs: ["flyingblue", "smiles"] },
  { name: "KLM", codes: ["KL"], programs: ["flyingblue", "smiles"] },
  { name: "LATAM", codes: ["LA", "JJ", "4C", "4M", "LP", "XL"], programs: ["virginatlantic", "latam"] },
  { name: "Emirates", codes: ["EK"], programs: ["aeroplan", "smiles"] },
  { name: "Etihad Airways", codes: ["EY"], programs: ["american", "aeroplan"] },
  { name: "Virgin Atlantic", codes: ["VS"], programs: ["virginatlantic", "flyingblue", "delta"] },
  { name: "Air Tahiti Nui", codes: ["TN"], programs: ["american", "alaska"] },
  { name: "JetBlue", codes: ["B6"], programs: ["jetblue", "emirates"] },
  { name: "GOL", codes: ["G3"], programs: ["smiles", "flyingblue"] },
  { name: "Azul", codes: ["AD"], programs: ["azul", "united", "aeroplan"] },
  { name: "Air Europa", codes: ["UX"], programs: ["flyingblue"] },
];

export function carrierNameByCode(code: string): string | null {
  return SEATS_AERO_CARRIERS.find((carrier) => carrier.codes.includes(code))?.name ?? null;
}
