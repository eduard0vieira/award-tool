import { Inject, Injectable } from "@nestjs/common";
import { SessionPool } from "../../../core/session-pool.ts";
import { applySmilesClubPrices, type ClubCheckResult } from "../../../scrapers/seatsaero/seatsaero-club.ts";
import { SEATS_AERO_CARRIERS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import { buildSeatsAeroReport, type SeatsAeroExcluded } from "../../../scrapers/seatsaero/seatsaero-report.ts";
import { checkCarrierPrices, type CarrierCheckResult } from "../../../scrapers/seatsaero/seatsaero-trips.ts";
import { searchSeatsAero, SeatsAeroError, type SeatsAeroCabin, type SeatsAeroSession } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { config } from "../../config.ts";
import { JobRunner } from "../../jobs/job-runner.service.ts";
import { JobStore } from "../../jobs/job-store.service.ts";
import type { SearchSource } from "../../search/search-source.ts";
import { recordSearch } from "../record-search.ts";
import { withBookingLinks } from "./seatsaero-links.ts";
import { SeatsAeroSearchDto } from "./seatsaero-search.dto.ts";

export const SEATSAERO_POOL = Symbol("SEATSAERO_POOL");

export const DEFAULT_MAX_AGE_HOURS = 48;
export const SEARCH_DAYS = 365;
const LOW_QUOTA = 100;
// Each day mixing airlines costs one call of the daily quota shared with the portal.
const MAX_TRIP_CALLS = Number(process.env.SEATSAERO_MAX_TRIP_CALLS) || 30;
// Each Smiles day costs one call for its club price, from the same quota.
const MAX_CLUB_CALLS = Number(process.env.SEATSAERO_MAX_CLUB_CALLS) || 40;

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
  const days = (count: number) => (count === 1 ? "1 data excluída" : `${count} datas excluídas`);
  if (excluded.stale > 0) notices.push(`${days(excluded.stale)}: dado do Seats Aero com mais de ${maxAgeHours}h.`);
  if (excluded.otherCarrier > 0) notices.push(`${days(excluded.otherCarrier)}: voo de outra companhia, não ${carrier}.`);
  if (excluded.overCeiling > 0) notices.push(`${days(excluded.overCeiling)}: acima do teto.`);
  return notices;
}

function carrierCheckNotices(checked: CarrierCheckResult, carrier: string): string[] {
  const notices: string[] = [];
  const days = (count: number) => (count === 1 ? "1 data excluída" : `${count} datas excluídas`);
  if (checked.calls > 0) notices.push(`Com conexão: ${checked.calls} dia(s) com companhias misturadas conferidos no detalhe (${checked.calls} consultas da cota).`);
  if (checked.noCarrierTrip > 0) notices.push(`${days(checked.noCarrierTrip)}: detalhe sem itinerário só da ${carrier} nessa cabine.`);
  return notices;
}

function uncheckedNotice(checked: CarrierCheckResult | null, club: ClubCheckResult | null): string | undefined {
  const parts: string[] = [];
  if (checked && checked.unchecked > 0) {
    const why = checked.failure ? `falha no detalhe (${checked.failure})` : `limite de ${MAX_TRIP_CALLS} detalhes por trecho`;
    parts.push(`${checked.unchecked} data(s) com outras companhias não conferidas (${why})`);
  }
  if (club && club.unchecked > 0) {
    const why = club.failure ? `falha no detalhe (${club.failure})` : `limite de ${MAX_CLUB_CALLS} detalhes por trecho, os dias mais baratos primeiro`;
    parts.push(`${club.unchecked} data(s) da Smiles fora por falta do preço do Clube (${why})`);
  }
  return parts.length > 0 ? `Cobertura parcial: ${parts.join("; ")}.` : undefined;
}

function clubNotices(club: ClubCheckResult): string[] {
  const notices = [`Smiles: valor do Clube Smiles (com desconto), lido no detalhe de cada dia (${club.calls} consultas da cota).`];
  if (club.noTrip > 0) notices.push(`${club.noTrip === 1 ? "1 data excluída" : `${club.noTrip} datas excluídas`}: detalhe da Smiles sem itinerário recente que atenda à busca.`);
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
      connections: request.connections ?? false,
      ceiling: request.ceiling ?? null,
      maxAgeHours: request.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS,
      smilesPrice: request.programs.includes("smiles") ? "club" : null,
    };
  }

  constructor(
    @Inject(SEATSAERO_POOL) private readonly pool: SessionPool<SeatsAeroSession>,
    private readonly runner: JobRunner,
    private readonly jobs: JobStore,
  ) {}

  start(jobId: string, request: SeatsAeroSearchDto) {
    const { origin, destination, cabin, programs, carrier } = request;
    const connections = request.connections ?? false;
    const ceiling = request.ceiling ?? null;
    const maxAgeHours = request.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS;
    const carrierCodes = carrier ? SEATS_AERO_CARRIERS.find((known) => known.name === carrier)!.codes : null;
    const cabinInfo = CABIN_LABELS[cabin];

    return this.runner.run(this.pool, jobId, async (session) => {
      const job = this.jobs.callbacks(jobId);
      if (!config.seatsAeroKey) {
        throw new SeatsAeroError("Seats Aero: SEATS_AERO_API_KEY não configurada no .env.");
      }
      const search = await searchSeatsAero(
        session,
        config.seatsAeroKey,
        { origin, destination, cabin, programs, startDate: saoPauloDay(0), endDate: saoPauloDay(SEARCH_DAYS), connections },
        job.log,
      );
      const club = programs.includes("smiles")
        ? await applySmilesClubPrices(
            session,
            config.seatsAeroKey,
            search.days,
            { cabin, carrierCodes, connections, maxAgeHours, maxCalls: MAX_CLUB_CALLS, now: new Date() },
            job.log,
          )
        : null;
      const clubDays = club ? club.days.filter((day) => day.program === "smiles") : [];
      const otherDays = (club?.days ?? search.days).filter((day) => !club || day.program !== "smiles");
      const checked =
        connections && carrierCodes
          ? await checkCarrierPrices(
              session,
              config.seatsAeroKey,
              otherDays,
              { cabin, carrierCodes, ceiling, maxAgeHours, maxCalls: MAX_TRIP_CALLS, now: new Date() },
              job.log,
            )
          : null;
      job.progress(1);

      const report = buildSeatsAeroReport([...(checked?.days ?? otherDays), ...clubDays], {
        programs,
        ceiling,
        maxAgeHours,
        carrierCodes,
        colorClass: cabinInfo.colorClass,
        now: new Date(),
      });
      const { excluded } = report;
      const sections = withBookingLinks(report.sections, { origin, destination }, cabin);
      const notices = exclusionNotices(excluded, maxAgeHours, carrier);
      if (checked) notices.push(...carrierCheckNotices(checked, carrier!));
      if (club) notices.push(...clubNotices(club));
      const quotaRemaining = checked?.quotaRemaining ?? club?.quotaRemaining ?? search.quotaRemaining;
      if (quotaRemaining !== null && quotaRemaining < LOW_QUOTA) {
        notices.push(`Seats Aero: ${quotaRemaining} consultas restantes na cota diária (compartilhada com o portal).`);
      }

      recordSearch(jobId, {
        source: "SEATSAERO",
        origin,
        destination,
        legs: [{ label: `${origin} → ${destination}`, sections }],
        ceilings: { [cabinInfo.label]: ceiling },
      });
      const partialNotice = uncheckedNotice(checked, club);
      this.jobs.complete(jobId, { report: { sections }, partialNotice, notices, quotaRemaining });
    });
  }
}
