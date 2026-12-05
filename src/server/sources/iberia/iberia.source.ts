import { Inject, Injectable } from "@nestjs/common";
import path from "node:path";
import { SPREADSHEETS_DIR } from "../../../core/paths.ts";
import { SessionPool } from "../../../core/session-pool.ts";
import { createSearchSheet, writeFlightsCsv, type FlightRow } from "../../../outputs/spreadsheet.ts";
import {
  buildIberiaReport,
  detailDays,
  filterFlights,
  iberiaBookingLink,
  searchIberiaYear,
  type FlightFilters,
  type IberiaResult,
  type IberiaSearchParams,
  type IberiaSession,
} from "../../../scrapers/iberia/iberia.scraper.ts";
import { JobRunner } from "../../jobs/job-runner.service.ts";
import { JobStore } from "../../jobs/job-store.service.ts";
import type { SearchSource } from "../../search/search-source.ts";
import { recordSearch } from "../record-search.ts";
import { IberiaSearchDto } from "./iberia-search.dto.ts";

export const IBERIA_POOL = Symbol("IBERIA_POOL");

export function pickDatesToDetail(dates: string[], aviosByDate: Map<string, number>, howMany: number): string[] {
  if (howMany === 0) return [];
  const cheapestFirst = [...dates].sort((a, b) => (aviosByDate.get(a) ?? 0) - (aviosByDate.get(b) ?? 0));
  return howMany === -1 ? cheapestFirst : cheapestFirst.slice(0, howMany);
}

// A date that failed or was never reached has no flights either, so narrowing
// would present it as "no matching flight" instead of "not looked at".
// Measured on 2026-12-05: the grid priced GRU→MAD and MAD→FCO but came back
// empty for GRU→FCO and GRU→BCN, while the site's day search for GRU→FCO had
// British Airways via London with seats. Empty here is "not covered", not "none".
export const GRID_NOT_COVERED =
  "Iberia: calendário sem prêmio nesse trecho. O calendário só cobre voos diretos da Iberia; trechos com conexão " +
  "(ex.: GRU→FCO via Londres) saem vazios mesmo com assento. Confira o trecho no site da Iberia.";

type GridSection = ReturnType<typeof buildIberiaReport> & { label: string; emptyReason?: string };

export function gridSection(result: Exclude<IberiaResult, { kind: "error" }>, ceiling: number | null, route: IberiaSearchParams): GridSection {
  if (result.kind === "no_availability") {
    return { label: "Avios", min: null, max: null, days: [], text: GRID_NOT_COVERED, emptyReason: GRID_NOT_COVERED };
  }
  return { label: "Avios", ...buildIberiaReport(result.days, ceiling, route) };
}

export function narrowingBlocker(detail: { failedDates: number; stopped: boolean }): string | null {
  if (detail.stopped) return "detalhamento interrompido antes de todas as datas";
  if (detail.failedDates > 0) return `${detail.failedDates} data(s) sem detalhamento`;
  return null;
}

// No cabin selector: the Avios grid returns one value per day, the cheapest,
// without saying which cabin it belongs to (docs/recon/iberia.md, 10 and 13).
@Injectable()
export class IberiaSource implements SearchSource<IberiaSearchDto> {
  readonly id = "iberia";
  readonly requestDto = IberiaSearchDto;

  identity(request: IberiaSearchDto) {
    return {
      origin: request.origin,
      destination: request.destination,
      ceiling: request.ceiling ?? null,
      passengers: request.passengers ?? null,
      detailDays: request.detailDays ?? null,
      maxStops: request.maxStops ?? null,
      cabins: [...(request.cabins ?? [])].sort(),
    };
  }

  constructor(
    @Inject(IBERIA_POOL) private readonly pool: SessionPool<IberiaSession>,
    private readonly runner: JobRunner,
    private readonly jobs: JobStore,
  ) {}

  start(jobId: string, request: IberiaSearchDto) {
    const { origin, destination } = request;
    const route = { origin, destination, passengers: request.passengers ?? 1 };
    const ceiling = request.ceiling ?? null;
    const daysToDetail = request.detailDays ?? 0;
    const filters: FlightFilters = {
      maxStops: request.maxStops ?? null,
      cabins: request.cabins && request.cabins.length > 0 ? request.cabins : null,
    };

    return this.runner.run(this.pool, jobId, async ({ page }) => {
      const job = this.jobs.callbacks(jobId);
      const result = await searchIberiaYear(page, route, job.log, job.progress, job.notice, job.shouldStop);

      // An error never goes down as an empty report: the user must know the search did not happen.
      if (result.kind === "error") throw new Error(result.reason);

      const days = result.kind === "no_availability" ? [] : result.days;
      let section = gridSection(result, ceiling, route);
      const partialNotice = result.kind === "partial" ? `Cobertura parcial: ${result.reason.replace(/\.$/, "")}.` : undefined;

      // The per-flight sheet says which flight and airline operate each day; the
      // grid only gives date and price. Failing here never drops the date result.
      let spreadsheetUrl: string | null = null;
      let localFile: string | null = null;
      const spreadsheetNotices: string[] = [];
      const aviosByDate = new Map(days.map((day) => [day.date, day.avios]));
      const chosenDates = pickDatesToDetail(
        section.days.map((day) => day.date),
        aviosByDate,
        daysToDetail,
      );
      if (chosenDates.length > 0) {
        const detailAll = daysToDetail === -1;
        if (section.days.length > chosenDates.length) {
          spreadsheetNotices.push(
            `Planilha de voos com os ${chosenDates.length} dia(s) mais baratos; ` +
              `${section.days.length - chosenDates.length} dia(s) sem detalhamento.`,
          );
        }

        const { flights, failedDays } = await detailDays(
          page,
          route,
          chosenDates,
          job.log,
          (fraction) => job.progress(0.7 + 0.3 * fraction),
          job.shouldStop,
          job.notice,
        );
        const firstFailure = failedDays[0];
        if (firstFailure) {
          spreadsheetNotices.push(
            `${failedDays.length} dia(s) sem detalhamento. ` +
              `Primeira falha (${firstFailure.date}): ${firstFailure.error}`,
          );
        }

        const filtered = filterFlights(flights, filters);
        // Each itinerary comes once per combination of leg cabins; the notice counts itineraries.
        const itineraries = (list: typeof flights) => new Set(list.map((flight) => `${flight.date}#${flight.itinerary}`)).size;
        const excluded = itineraries(flights) - itineraries(filtered);
        if (excluded > 0) {
          spreadsheetNotices.push(`${excluded} voo(s) excluídos pelos filtros.`);
        }

        // With every date detailed the filter can also narrow the date list. With
        // partial detail that would hide good dates that were simply not looked at.
        const hasFilter = Boolean(filters.cabins?.length) || filters.maxStops != null;
        const blocker = narrowingBlocker({ failedDates: failedDays.length, stopped: job.shouldStop() });
        if (detailAll && hasFilter && blocker) {
          spreadsheetNotices.push(
            `Lista de datas não filtrada pelo detalhamento (${blocker}). Datas sem detalhamento mantidas na lista.`,
          );
        } else if (detailAll && hasFilter) {
          const datesWithFlight = new Set(filtered.map((flight) => flight.date));
          const before = section.days.length;
          section = {
            label: section.label,
            ...buildIberiaReport(
              days.filter((day) => datesWithFlight.has(day.date)),
              ceiling,
              route,
            ),
          };
          spreadsheetNotices.push(
            `Datas filtradas pelo detalhamento: ${section.days.length} de ${before} com voo dentro dos filtros.`,
          );
        }

        const rows: FlightRow[] = filtered.map((flight) => ({
          departure_date: flight.date,
          arrival_date: flight.arrivalDate,
          departure_station: flight.origin,
          departure_time: flight.departureTime,
          arrival_station: flight.destination,
          connections: flight.stops,
          connecting_airports: flight.connectingAirports,
          points: "", // Iberia has no per-flight price; the day's goes in day_avios.
          duration: flight.durationMinutes,
          cabin_category: flight.cabins,
          operation_carriers: flight.airlines,
          program: "IBERIA",
          source_fare: flight.fare,
          available_seats: flight.seats ?? "",
          aircraft: flight.aircraft,
          tax: "",
          class_of_service: flight.serviceClasses,
          url: iberiaBookingLink(route, flight.date),
          day_avios: aviosByDate.get(flight.date) ?? "",
        }));

        if (rows.length > 0) {
          const stamp = new Date().toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 16);
          const fileName = `iberia-${origin}-${destination}-${stamp.replace(/[: ]/g, "-")}.csv`;
          try {
            writeFlightsCsv(rows, path.join(SPREADSHEETS_DIR, fileName));
            // The local file always exists while Google may be down or unconfigured;
            // without sending it to the screen a saved sheet looked like it was never made.
            localFile = `spreadsheets/${fileName}`;
          } catch (err) {
            spreadsheetNotices.push(
              `Falha ao gravar o CSV de voos: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          spreadsheetUrl = await createSearchSheet({ title: `Iberia ${origin}-${destination} ${stamp}`, rows }, job.log);
        } else {
          spreadsheetNotices.push("Nenhum voo após os filtros. Planilha de voos não gerada.");
        }
      }

      // The Iberia calendar ignores `preferredCabin` (measured: six variations
      // return identical responses). Without this, "Executiva" next to 18.000
      // Avios becomes a wrong promise to the client.
      const cabinNotice = filters.cabins?.length
        ? `Atenção: o valor de cada data é o menor do dia em qualquer cabine; o calendário da Iberia não separa preço por cabine. ` +
          `O filtro de ${filters.cabins.join("/")} vale apenas para a planilha de voos.`
        : undefined;
      const notices = [cabinNotice, ...spreadsheetNotices].filter((notice): notice is string => Boolean(notice));

      recordSearch(jobId, {
        source: "IBERIA",
        origin,
        destination,
        legs: [{ label: `${origin} → ${destination}`, sections: [section] }],
        ceilings: { Avios: ceiling == null ? null : Math.round(ceiling / 10) / 100 },
      });
      this.jobs.complete(jobId, {
        section,
        partialNotice,
        notices,
        spreadsheetUrl,
        localFile,
      });
    });
  }
}
