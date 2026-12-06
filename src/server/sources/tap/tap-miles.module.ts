import { Module } from "@nestjs/common";
import { closeChromeSession, isSessionAlive, openChromeSession, type ChromeSession } from "../../../core/chrome-session.ts";
import { config } from "../../config.ts";
import { JobsModule } from "../../jobs/jobs.module.ts";
import { sessionPoolProvider } from "../session-pool.provider.ts";
import { TAP_MILES_POOL, TapMilesSource } from "./tap-miles.source.ts";

@Module({
  imports: [JobsModule],
  providers: [
    sessionPoolProvider<ChromeSession>(TAP_MILES_POOL, {
      label: "tap-miles",
      size: config.concurrency.tapMiles,
      createSession: (headless) => openChromeSession(headless, "TAP Miles&Go"),
      isAlive: isSessionAlive,
      closeSession: closeChromeSession,
    }),
    TapMilesSource,
  ],
  exports: [TapMilesSource],
})
export class TapMilesModule {}
