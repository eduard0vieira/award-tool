import { Module } from "@nestjs/common";
import { config } from "../config.ts";
import { PortalController } from "./portal.controller.ts";
import { PORTAL_STORE, SupabasePortalStore, UnconfiguredPortalStore } from "./portal-store.ts";
import { PortalService } from "./portal.service.ts";

@Module({
  controllers: [PortalController],
  providers: [
    PortalService,
    {
      provide: PORTAL_STORE,
      useFactory: () => ("missing" in config.portal ? new UnconfiguredPortalStore(config.portal.missing) : new SupabasePortalStore(config.portal)),
    },
  ],
})
export class PortalModule {}
