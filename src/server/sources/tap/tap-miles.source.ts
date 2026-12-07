import { Inject, Injectable } from "@nestjs/common";
import type { ChromeSession } from "../../../core/chrome-session.ts";
import { SessionPool } from "../../../core/session-pool.ts";
import { buildTapMilesReport, sweepTapMiles, type NoAvailabilityCode, type TapMilesSweep } from "../../../scrapers/tap/tap-miles.ts";
import { buildTapUpgradeSection, tapUpgradeCost } from "../../../scrapers/tap/tap-upgrade.ts";
import { DEFAULT_BUSINESS_CEILING_K, DEFAULT_ECONOMY_CEILING_K } from "../../../scrapers/tap/tap.scraper.ts";
import { JobRunner } from "../../jobs/job-runner.service.ts";
import { JobStore } from "../../jobs/job-store.service.ts";
import type { SearchSource } from "../../search/search-source.ts";
import { recordSearch } from "../record-search.ts";
import { TapMilesSearchDto } from "./tap-miles-search.dto.ts";

export const TAP_MILES_POOL = Symbol("TAP_MILES_POOL");
export const DEFAULT_TAP_MILES_DAYS = 20;

function addDays(date: string, days: number): string {
  const cursor = new Date(`${date}T12:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function sweepDates(today: string, from: string | undefined, days: number): string[] {
  const tomorrow = addDays(today, 1);
  const first = from ?? tomorrow;
  if (first < tomorrow) throw new Error(`TAP: a data inicial ${first} já passou; escolha a partir de ${tomorrow}.`);
  return Array.from({ length: days }, (_, index) => addDays(first, index));
}

export function partialNoticeOf(sweep: TapMilesSweep): string | undefined {
  if (sweep.failedDays.length === 0 && !sweep.stopped) return undefined;
  const parts: string[] = [];
  if (sweep.refused) parts.push(`TAP recusou as consultas (${sweep.refused})`);
  if (sweep.failedDays.length > 0) {
    const first = sweep.failedDays[0]!;
    parts.push(`${sweep.failedDays.length} dia(s) não consultados, a partir de ${first.date} (${first.error})`);
  }
  if (sweep.stopped) parts.push("busca interrompida antes do fim");
  return `Cobertura parcial: ${parts.join("; ")}.`;
}

const NO_AVAILABILITY_LABELS: Record<NoAvailabilityCode, string> = {
  "931": "fora da malha",
  "977": "sem assento",
  "866": "sem tarifa em milhas",
};

export function noAvailabilitySummary(sweep: TapMilesSweep): string | undefined {
  const counts = new Map<NoAvailabilityCode, number>();
  for (const day of sweep.days.values()) {
    if (day.kind === "no_availability") counts.set(day.code, (counts.get(day.code) ?? 0) + 1);
  }
  if (counts.size === 0) return undefined;
  const parts = [...counts].map(([code, count]) => `${count} ${NO_AVAILABILITY_LABELS[code]} (${code})`);
  return `Dias sem disponibilidade: ${parts.join(", ")}.`;
}

function todayInSaoPaulo() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

@Injectable()
export class TapMilesSource implements SearchSource<TapMilesSearchDto> {
  readonly id = "tap-miles";
  readonly requestDto = TapMilesSearchDto;

  identity(request: TapMilesSearchDto) {
    return {
      origin: request.origin,
      destination: request.destination,
      business: request.ceilings?.business ?? null,
      economy: request.ceilings?.economy ?? null,
      maxStops: request.maxStops ?? null,
      from: request.from ?? null,
      days: request.days ?? DEFAULT_TAP_MILES_DAYS,
    };
  }

  constructor(
    @Inject(TAP_MILES_POOL) private readonly pool: SessionPool<ChromeSession>,
    private readonly runner: JobRunner,
    private readonly jobs: JobStore,
  ) {}

  start(jobId: string, request: TapMilesSearchDto) {
    const { origin, destination } = request;
    const route = { origin, destination };
    const appliedCeilings = {
      businessK: request.ceilings?.business ?? DEFAULT_BUSINESS_CEILING_K,
      economyK: request.ceilings?.economy ?? DEFAULT_ECONOMY_CEILING_K,
    };
    const filters = { maxStops: request.maxStops ?? null };
    const days = request.days ?? DEFAULT_TAP_MILES_DAYS;

    return this.runner.run(this.pool, jobId, async ({ page }) => {
      const job = this.jobs.callbacks(jobId);
      const dates = sweepDates(todayInSaoPaulo(), request.from, days);
      job.log(`TAP Miles&Go: ${dates.length} dia(s) de ${origin}-${destination}, de ${dates[0]} a ${dates.at(-1)}.`);
      const sweep = await sweepTapMiles(page, route, dates, job.log, job.progress, job.shouldStop);
      if (sweep.days.size === 0 && sweep.failedDays.length > 0) {
        throw new Error(`TAP: nenhum dia consultado. ${sweep.failedDays[0]!.error}`);
      }

      const summary = noAvailabilitySummary(sweep);
      if (summary) job.log(summary);

      const report = buildTapMilesReport(sweep.days, appliedCeilings, filters, route);
      const notices: string[] = [];
      const mixed = [...sweep.days.values()].reduce((total, day) => total + (day.kind === "ok" ? day.mixedCabinOffers : 0), 0);
      if (mixed > 0) notices.push(`${mixed} oferta(s) com Executiva em só parte do trajeto não contadas como Executiva.`);
      job.log(`${report.business.days.length} data(s) de Executiva e ${report.economy.days.length} de Econômica.`);

      recordSearch(jobId, {
        source: "tap-miles",
        origin,
        destination,
        legs: [
          {
            label: `${origin} → ${destination}`,
            sections: [
              { ...report.business, label: "Executiva" },
              { ...report.economy, label: "Econômica" },
            ],
          },
        ],
        ceilings: { Executiva: appliedCeilings.businessK, "Econômica": appliedCeilings.economyK },
      });
      const upgradeCost = tapUpgradeCost(origin, destination);
      const costK = upgradeCost?.costK ?? null;
      const upgrade = { costK, note: upgradeCost?.note ?? null, section: buildTapUpgradeSection(report.business.days, report.economy.days, costK) };
      this.jobs.complete(jobId, { report, appliedCeilings, notices, partialNotice: partialNoticeOf(sweep), upgrade });
    });
  }
}
