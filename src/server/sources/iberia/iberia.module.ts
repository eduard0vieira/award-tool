import { Module } from "@nestjs/common";
import { startIberiaSession, type IberiaSession } from "../../../scrapers/iberia/iberia.scraper.ts";
import { closeChromeSession, isSessionAlive } from "../../../core/chrome-session.ts";
import { config } from "../../config.ts";
import { JobsModule } from "../../jobs/jobs.module.ts";
import { sessionPoolProvider } from "../session-pool.provider.ts";
import { IberiaRouteCheckController } from "./iberia-route-check.controller.ts";
import { IberiaRouteCheck } from "./iberia-route-check.service.ts";
import { IBERIA_POOL, IberiaSource } from "./iberia.source.ts";

@Module({
  imports: [JobsModule],
  controllers: [IberiaRouteCheckController],
  providers: [
    sessionPoolProvider<IberiaSession>(IBERIA_POOL, {
      label: "iberia",
      size: config.concurrency.iberia,
      createSession: (headless) => startIberiaSession(headless),
      isAlive: isSessionAlive,
      closeSession: closeChromeSession,
    }),
    IberiaSource,
    IberiaRouteCheck,
  ],
  exports: [IberiaSource],
})
export class IberiaModule {}
