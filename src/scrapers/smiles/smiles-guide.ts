import type { OnLog } from "../../core/common.ts";
import { fetchSeatsAeroRows, readSeatsAeroRow, type SeatsAeroDay, type SeatsAeroSession } from "../seatsaero/seatsaero.scraper.ts";
import type { SmilesCabin, SmilesCeilings, SmilesRoute } from "./smiles.scraper.ts";

// Seats Aero shows Smiles' price without the club discount: 3 to 6% above the
// club fare in 18 of 20 days checked side by side on 2026-12-05. The margin keeps
// a day just over the ceiling there, which the live Smiles detail then decides.
export const GUIDE_MARGIN = 1.1;

const CABINS: SmilesCabin[] = ["economy", "premium", "business"];

export class SmilesGuideError extends Error {}

export type SmilesGuide = {
  dates: string[];
  // Distinct days Seats Aero had Smiles availability on, in the cabins with a ceiling.
  seen: number;
  oldestUpdate: string | null;
  calls: number;
  quotaRemaining: number | null;
};

export function pickGuidedDates(daysByCabin: Partial<Record<SmilesCabin, SeatsAeroDay[]>>, ceilings: SmilesCeilings): Omit<SmilesGuide, "calls" | "quotaRemaining"> {
  const picked = new Set<string>();
  const seen = new Set<string>();
  let oldestUpdate: string | null = null;
  for (const cabin of CABINS) {
    const ceiling = ceilings[cabin];
    if (ceiling == null) continue;
    for (const day of daysByCabin[cabin] ?? []) {
      seen.add(day.date);
      // Available with no price is unknown, not expensive.
      if (day.miles !== null && day.miles > ceiling * GUIDE_MARGIN) continue;
      picked.add(day.date);
      if (oldestUpdate === null || day.updatedAt < oldestUpdate) oldestUpdate = day.updatedAt;
    }
  }
  return { dates: [...picked].sort(), seen: seen.size, oldestUpdate };
}

export async function seatsAeroGuide(
  session: SeatsAeroSession,
  apiKey: string,
  route: SmilesRoute,
  ceilings: SmilesCeilings,
  period: { start: string; end: string },
  onLog: OnLog,
): Promise<SmilesGuide> {
  const cabins = CABINS.filter((cabin) => ceilings[cabin] != null);
  if (cabins.length === 0) throw new SmilesGuideError("A busca guiada precisa de pelo menos um teto: é ele que escolhe os dias.");

  // One query for every cabin, without the cabin filter: it hides days only the raw fields mark available.
  const { rows, calls, quotaRemaining } = await fetchSeatsAeroRows(
    session,
    apiKey,
    { origin: route.origin, destination: route.destination, programs: ["smiles"], startDate: period.start, endDate: period.end, connections: true },
    onLog,
  );
  const daysByCabin: Partial<Record<SmilesCabin, SeatsAeroDay[]>> = {};
  for (const cabin of cabins) {
    daysByCabin[cabin] = rows.map((row) => readSeatsAeroRow(row, cabin, true)).filter((day): day is SeatsAeroDay => day !== null);
  }

  const guide = pickGuidedDates(daysByCabin, ceilings);
  // No row at all is a route Seats Aero does not follow on Smiles (GIG-NRT,
  // GRU-TPA, GRU-BOS on 2026-12-05), never proof of no availability.
  if (guide.seen === 0) {
    throw new SmilesGuideError(
      `O Seats Aero não tem dado da Smiles em ${route.origin} → ${route.destination} nessas cabines, então não há o que guiar. Use a busca completa.`,
    );
  }
  onLog(`Seats Aero: a Smiles tinha vaga em ${guide.seen} dia(s); ${guide.dates.length} dentro do teto vão ser conferidos na Smiles.`);
  return { ...guide, calls, quotaRemaining };
}
