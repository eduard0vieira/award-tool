import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../db/prisma.service.ts";
import { PORTAL_STORE, PortalError, PortalNotConfiguredError, type PortalStore } from "./portal-store.ts";
import { buildResendList, type ResendList } from "./resend-list.ts";

export type PortalResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "not_configured"; reason: string }
  | { kind: "error"; reason: string; http?: number };

@Injectable()
export class PortalService {
  constructor(
    @Inject(PORTAL_STORE) private readonly store: PortalStore,
    private readonly prisma: PrismaService,
  ) {}

  private async attempt<T>(work: () => Promise<T>): Promise<PortalResult<T>> {
    try {
      return { kind: "ok", value: await work() };
    } catch (err) {
      if (err instanceof PortalNotConfiguredError) return { kind: "not_configured", reason: err.message };
      const reason = err instanceof Error ? err.message : String(err);
      console.error(`[portal] ${reason}`);
      return { kind: "error", reason, ...(err instanceof PortalError && err.http ? { http: err.http } : {}) };
    }
  }

  resendList(days: number): Promise<PortalResult<ResendList>> {
    return this.attempt(async () => {
      const [routes, log, botSearches] = await Promise.all([
        this.store.readRoutes(),
        this.store.readSentLog(),
        this.prisma.search.findMany({
          where: { status: { in: ["done", "partial"] } },
          select: { origin: true, destination: true, createdAt: true },
        }),
      ]);
      return buildResendList(routes, log, botSearches, new Date(), days);
    });
  }
}
