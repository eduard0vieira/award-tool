import { Inject, Injectable } from "@nestjs/common";
import { SessionPool } from "../../../core/session-pool.ts";
import { AA_CABIN_LABELS, buildAaReport, countAaSeats, searchAaYear, type AaSession } from "../../../scrapers/aa/aa.scraper.ts";
import { JobRunner } from "../../jobs/job-runner.service.ts";
import { JobStore } from "../../jobs/job-store.service.ts";
import type { SearchSource } from "../../search/search-source.ts";
import { recordSearch } from "../record-search.ts";
import { AaSearchDto } from "./aa-search.dto.ts";

export const AA_POOL = Symbol("AA_POOL");

// One cabin and one direction per job: the front asks for the return as a second job.
@Injectable()
export class AaSource implements SearchSource<AaSearchDto> {
  readonly id = "aa";
  readonly requestDto = AaSearchDto;

  identity(request: AaSearchDto) {
    return {
      origin: request.origin,
      destination: request.destination,
      cabin: request.cabin,
      maxStops: request.maxStops ?? null,
      ceiling: request.ceiling ?? null,
      passengers: request.passengers ?? null,
      countSeats: request.countSeats ?? false,
    };
  }

  constructor(
    @Inject(AA_POOL) private readonly pool: SessionPool<AaSession>,
    private readonly runner: JobRunner,
    private readonly jobs: JobStore,
  ) {}

  start(jobId: string, request: AaSearchDto) {
    const { origin, destination, cabin } = request;
    const ceiling = request.ceiling ?? null;
    const passengers = request.passengers ?? 1;

    return this.runner.run(this.pool, jobId, async ({ page }) => {
      const job = this.jobs.callbacks(jobId);
      const params = { origin, destination, cabin, maxStops: request.maxStops ?? null, passengers };
      const { days, failedMonths } = await searchAaYear(page, params, job.log, job.progress, job.notice, job.shouldStop);

      const notices: string[] = [];
      // Without the first failure's reason the user would only see "partial" and
      // have to open the server terminal to tell a block from a bad route.
      const firstFailure = failedMonths[0];
      if (firstFailure) {
        notices.push(
          `Cobertura parcial: ${failedMonths.length} mês(es) não consultados ` +
            `(primeira falha em ${firstFailure.month}: ${firstFailure.error.replace(/\.$/, "")}).`,
        );
      }

      // Only over the days the ceiling keeps: counting the others spends calls on dates that never show.
      let seats: Map<string, number> | undefined;
      if (request.countSeats) {
        const shown = days.filter((day) => ceiling == null || day.miles <= ceiling);
        job.notice("Contagem de assentos: nova busca com mais passageiros…");
        const count = await countAaSeats(page, params, shown, job.log, job.shouldStop);
        job.notice("");
        seats = count.seats;
        const firstCountFailure = count.failedMonths[0];
        if (firstCountFailure) {
          notices.push(
            `Contagem de assentos com falha em ${count.failedMonths.length} mês(es); nesses meses o número é o mínimo garantido ` +
              `(primeira falha em ${firstCountFailure.month}: ${firstCountFailure.error.replace(/\.$/, "")}).`,
          );
        }
        if (count.stopped) notices.push("Contagem de assentos cancelada; os números mostrados são o mínimo garantido.");
      }

      const section = {
        label: AA_CABIN_LABELS[cabin],
        ...buildAaReport(days, ceiling, { origin, destination, passengers, cabin }, seats),
      };
      const partialNotice = notices.length > 0 ? notices.join(" ") : undefined;

      recordSearch(jobId, {
        source: "AA",
        origin,
        destination,
        legs: [{ label: `${origin} → ${destination}`, sections: [section] }],
        ceilings: { [section.label]: ceiling },
      });
      this.jobs.complete(jobId, { section, partialNotice });
    });
  }
}
