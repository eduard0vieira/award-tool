import { Inject, Injectable } from "@nestjs/common";
import { SessionPool } from "../../../core/session-pool.ts";
import { SEATS_AERO_CARRIERS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import { buildSeatsAeroReport, type SeatsAeroExcluded } from "../../../scrapers/seatsaero/seatsaero-report.ts";
import { searchSeatsAero, SeatsAeroError, type SeatsAeroCabin, type SeatsAeroSession } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { config } from "../../config.ts";
import { JobRunner } from "../../jobs/job-runner.service.ts";
import { JobStore } from "../../jobs/job-store.service.ts";
import type { SearchSource } from "../../search/search-source.ts";
import { recordSearch } from "../record-search.ts";
import { SeatsAeroSearchDto } from "./seatsaero-search.dto.ts";

export const SEATSAERO_POOL = Symbol("SEATSAERO_POOL");

export const DEFAULT_MAX_AGE_HOURS = 48;
export const SEARCH_DAYS = 365;
const LOW_QUOTA = 100;

const CABIN_LABELS: Record<SeatsAeroCabin, { label: string; colorClass: string }> = {
  economy: { label: "Econômica", colorClass: "cabin-economy" },
  premium: { label: "Premium Economy", colorClass: "cabin-premium" },
  business: { label: "Executiva", colorClass: "cabin-business" },
  first: { label: "Primeira Classe", colorClass: "cabin-first" },
};

export function saoPauloDay(offsetDays: number): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date);
}

function exclusionNotices(excluded: SeatsAeroExcluded, maxAgeHours: number, carrier: string | undefined): string[] {
  const notices: string[] = [];
  const days = (count: number) => (count === 1 ? "1 data saiu" : `${count} datas saíram`);
  if (excluded.stale > 0) notices.push(`${days(excluded.stale)} por ter dado do Seats Aero com mais de ${maxAgeHours}h.`);
  if (excluded.otherCarrier > 0) notices.push(`${days(excluded.otherCarrier)} por ser voo de outra companhia, não ${carrier}.`);
  if (excluded.overCeiling > 0) notices.push(`${days(excluded.overCeiling)} por passar do teto.`);
  return notices;
}

// One direction per job, like Qatar: the front asks for the return as a second
// job, so the queue, the history pairs and the live feed treat it like the rest.
@Injectable()
export class SeatsAeroSource implements SearchSource<SeatsAeroSearchDto> {
  readonly id = "seatsaero";
  readonly requestDto = SeatsAeroSearchDto;

  identity(request: SeatsAeroSearchDto) {
    return {
      origin: request.origin,
      destination: request.destination,
      cabin: request.cabin,
      programs: [...request.programs].sort(),
      carrier: request.carrier ?? null,
      ceiling: request.ceiling ?? null,
      maxAgeHours: request.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS,
    };
  }

  constructor(
    @Inject(SEATSAERO_POOL) private readonly pool: SessionPool<SeatsAeroSession>,
    private readonly runner: JobRunner,
    private readonly jobs: JobStore,
  ) {}

  start(jobId: string, request: SeatsAeroSearchDto) {
    const { origin, destination, cabin, programs, carrier } = request;
    const ceiling = request.ceiling ?? null;
    const maxAgeHours = request.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS;
    const carrierCodes = carrier ? SEATS_AERO_CARRIERS.find((known) => known.name === carrier)!.codes : null;
    const cabinInfo = CABIN_LABELS[cabin];

    return this.runner.run(this.pool, jobId, async (session) => {
      const job = this.jobs.callbacks(jobId);
      if (!config.seatsAeroKey) {
        throw new SeatsAeroError("A chave do Seats Aero não está configurada neste servidor. Falta SEATS_AERO_API_KEY no .env.");
      }
      const search = await searchSeatsAero(
        session,
        config.seatsAeroKey,
        { origin, destination, cabin, programs, startDate: saoPauloDay(0), endDate: saoPauloDay(SEARCH_DAYS) },
        job.log,
      );
      job.progress(1);

      const { sections, excluded } = buildSeatsAeroReport(search.days, {
        programs,
        ceiling,
        maxAgeHours,
        carrierCodes,
        colorClass: cabinInfo.colorClass,
        now: new Date(),
      });
      const notices = exclusionNotices(excluded, maxAgeHours, carrier);
      if (search.quotaRemaining !== null && search.quotaRemaining < LOW_QUOTA) {
        notices.push(`Restam ${search.quotaRemaining} buscas na cota de hoje do Seats Aero (dividida com o portal).`);
      }

      recordSearch(jobId, {
        source: "SEATSAERO",
        origin,
        destination,
        legs: [{ label: `${origin} → ${destination}`, sections }],
        ceilings: { [cabinInfo.label]: ceiling },
      });
      this.jobs.complete(jobId, { report: { sections }, notices, quotaRemaining: search.quotaRemaining });
    });
  }
}
