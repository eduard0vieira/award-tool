import { Module } from "@nestjs/common";
import type { SeatsAeroSession } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { config } from "../../config.ts";
import { JobsModule } from "../../jobs/jobs.module.ts";
import { sessionPoolProvider } from "../session-pool.provider.ts";
import { SeatsAeroPartnerValues } from "./partner-values.service.ts";
import { SeatsAeroController } from "./seatsaero.controller.ts";
import { SEATSAERO_POOL, SeatsAeroSource } from "./seatsaero.source.ts";

// An official API needs no browser: a "session" is only the AbortController
// that stopping a search fires, so the pool keeps the concurrency limit and
// the immediate stop every other source has.
@Module({
  imports: [JobsModule],
  controllers: [SeatsAeroController],
  providers: [
    sessionPoolProvider<SeatsAeroSession>(SEATSAERO_POOL, {
      label: "seatsaero",
      size: config.concurrency.seatsaero,
      createSession: async () => ({ controller: new AbortController() }),
      isAlive: (session) => !session.controller.signal.aborted,
      closeSession: async (session) => session.controller.abort(),
    }),
    SeatsAeroSource,
    SeatsAeroPartnerValues,
  ],
  exports: [SeatsAeroSource],
})
export class SeatsAeroModule {}
