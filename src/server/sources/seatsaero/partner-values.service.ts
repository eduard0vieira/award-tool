import { Injectable } from "@nestjs/common";
import { SEATS_AERO_CARRIERS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import { buildSeatsAeroReport } from "../../../scrapers/seatsaero/seatsaero-report.ts";
import { searchSeatsAero, SeatsAeroError } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { config } from "../../config.ts";
import { PartnerValuesDto } from "./partner-values.dto.ts";
import { DEFAULT_MAX_AGE_HOURS, saoPauloDay, SEARCH_DAYS } from "./seatsaero.source.ts";

export type PartnerValue = { program: string; name: string; minK: number | null; maxK: number | null; days: number };

// The lowest value each partner program shows on the airline's own direct
// flights, for the card to put in the alert. One query for every program, so it
// spends one search of the daily quota per direction.
@Injectable()
export class SeatsAeroPartnerValues {
  async read(request: PartnerValuesDto): Promise<{ values: PartnerValue[]; quotaRemaining: number | null }> {
    if (!config.seatsAeroKey) {
      throw new SeatsAeroError("A chave do Seats Aero não está configurada neste servidor. Falta SEATS_AERO_API_KEY no .env.");
    }
    const carrierCodes = SEATS_AERO_CARRIERS.find((carrier) => carrier.name === request.carrier)!.codes;
    const search = await searchSeatsAero(
      { controller: new AbortController() },
      config.seatsAeroKey,
      {
        origin: request.origin,
        destination: request.destination,
        cabin: request.cabin,
        programs: request.programs,
        startDate: saoPauloDay(0),
        endDate: saoPauloDay(SEARCH_DAYS),
      },
      (message) => console.log(`[seatsaero parceiros] ${message}`),
    );
    const { sections } = buildSeatsAeroReport(search.days, {
      programs: request.programs,
      ceiling: null,
      maxAgeHours: DEFAULT_MAX_AGE_HOURS,
      carrierCodes,
      colorClass: "",
      now: new Date(),
    });
    return {
      values: sections.map((section) => ({ program: section.program, name: section.label, minK: section.min, maxK: section.max, days: section.days.length })),
      quotaRemaining: search.quotaRemaining,
    };
  }
}
