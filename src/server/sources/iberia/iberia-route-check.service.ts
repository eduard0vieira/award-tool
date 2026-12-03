import { Inject, Injectable } from "@nestjs/common";
import type { SessionPool } from "../../../core/session-pool.ts";
import { detailDays, type IberiaSession } from "../../../scrapers/iberia/iberia.scraper.ts";
import { IberiaRouteCheckDto } from "./iberia-route-check.dto.ts";
import { summarizeRouteCheck, type RouteCheckDay } from "./iberia-route-check.ts";
import { IBERIA_POOL } from "./iberia.source.ts";

// Waits for the Iberia session like a search does, so it never runs beside one.
@Injectable()
export class IberiaRouteCheck {
  constructor(@Inject(IBERIA_POOL) private readonly pool: SessionPool<IberiaSession>) {}

  async check(request: IberiaRouteCheckDto): Promise<{ days: RouteCheckDay[] }> {
    const { session, index } = await this.pool.acquire();
    try {
      const params = { origin: request.origin, destination: request.destination, passengers: 1 };
      const log = (message: string) => console.log(`[iberia conferência] ${message}`);
      const { flights, failedDays } = await detailDays(session.page, params, request.dates, log);
      return { days: summarizeRouteCheck(request.dates, flights, failedDays, request.carriers, request.cabin) };
    } finally {
      this.pool.release(index);
    }
  }
}
