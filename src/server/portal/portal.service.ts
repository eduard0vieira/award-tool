import { Inject, Injectable } from "@nestjs/common";
import { portalAirlines, portalRoute, sourceProgram } from "../../outputs/alerts.ts";
import { alertRequestFrom } from "../alerts/alert-request.ts";
import { CreateAlertDto } from "../alerts/create-alert.dto.ts";
import type { Actor } from "../auth/actor.ts";
import { PrismaService } from "../db/prisma.service.ts";
import { partnerPrograms, type PartnerProgram } from "./partner-programs.ts";
import { connectionsOf, routeKey, sameConnections } from "./portal-rows.ts";
import { PORTAL_STORE, PortalError, PortalNotConfiguredError, type PortalGroup, type PortalStore } from "./portal-store.ts";
import { buildResendList, type ResendList } from "./resend-list.ts";

export type SentRecord = {
  matchedRoutes: number;
  lastSentUpdated: boolean;
  // The alert's program values written over the matched routes' lists.
  programsUpdated: boolean;
  warning?: string;
};

export type PortalResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "not_configured"; reason: string }
  | { kind: "error"; reason: string; http?: number };

// The portal's own split (routeGroup in its App.jsx): each group is a different WhatsApp group.
function groupOf(cabin: string): PortalGroup {
  return cabin === "Executiva" || cabin === "Primeira Classe" ? "especiais" : "economicas";
}

function who(actor: Actor | undefined): string {
  if (actor?.kind === "user") return actor.username;
  return actor?.kind === "machine" ? "credencial do bot" : "login desligado";
}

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
      const [routes, log, recipes, botSearches] = await Promise.all([
        this.store.readRoutes(),
        this.store.readSentLog(),
        this.store.readRecipes(),
        this.prisma.search.findMany({
          where: { status: { in: ["done", "partial"] } },
          select: { origin: true, destination: true, createdAt: true },
        }),
      ]);
      return buildResendList(routes, log, botSearches, new Date(), days, recipes);
    });
  }

  partnerPrograms(
    search: { source: string; operators: string[]; origin: string; destination: string; cabin: string },
  ): Promise<PortalResult<{ airline: string; programs: PartnerProgram[] }[]>> {
    const airlines = portalAirlines(search.source, search.operators);
    return this.attempt(async () => {
      if (airlines.length === 0) return [];
      const routes = await this.store.readRoutes();
      const searched = sourceProgram(search.source);
      return airlines.map((airline) => ({
        airline,
        programs: partnerPrograms(routes, { ...search, airline, searchedProgram: searched }).filter((program) => program.name !== searched),
      }));
    });
  }

  markSent(request: CreateAlertDto, actor: Actor | undefined): Promise<PortalResult<SentRecord>> {
    return this.attempt(async () => {
      const route = portalRoute(alertRequestFrom(request));
      const key = routeKey({ origin: route.origemSigla, destination: route.destinoSigla, airline: route.companhia, cabin: route.classe });
      const connections = connectionsOf(route.conexaoVia ?? "");
      const sameRoute = (await this.store.readRoutes()).filter((candidate) => routeKey(candidate) === key);
      const matches = sameRoute.filter((candidate) => sameConnections(candidate.connections, connections));
      const sentAt = new Date().toISOString();
      await this.store.recordSent({
        routeId: matches[0]?.id ?? null,
        snapshot: {
          origemSigla: route.origemSigla,
          destinoSigla: route.destinoSigla,
          companhia: route.companhia,
          classe: route.classe,
          programas: route.programas,
          ...(route.conexaoVia && { conexaoVia: route.conexaoVia }),
        },
        outboundText: route.datasIdaText,
        returnText: route.datasVoltaText,
        group: groupOf(route.classe),
        note: `Marcado como enviado no bot por ${who(actor)}`,
      });
      if (matches.length === 0) {
        const describe = (codes: string[]) => (codes.length > 0 ? `via ${codes.join(", ")}` : "voo direto");
        return {
          matchedRoutes: 0,
          lastSentUpdated: false,
          programsUpdated: false,
          ...(sameRoute.length > 0 && {
            warning:
              `Registrado só no histórico do portal: lá este trecho está como ${[...new Set(sameRoute.map((candidate) => describe(candidate.connections)))].join(" e ")}, ` +
              `e o alerta saiu como ${describe(connections)}. Escreva a conexão igual à do portal para contar em Reenvios.`,
          }),
        };
      }
      const ids = matches.map((match) => match.id);
      const warnings: string[] = [];
      // The send is already in the log, which is what the resend list reads; only
      // the portal's own Pendentes tab depends on this column.
      let lastSentUpdated = true;
      try {
        await this.store.touchLastSent(ids, sentAt);
      } catch (err) {
        lastSentUpdated = false;
        const reason = err instanceof Error ? err.message : String(err);
        console.error(`[portal] envio gravado, mas last_sent_at não foi atualizado: ${reason}`);
        warnings.push(`a data de último envio do trecho no portal não foi atualizada: ${reason}`);
      }
      const values = route.programas.filter((program) => program.miles !== "");
      let programsUpdated = false;
      if (values.length > 0) {
        try {
          await this.store.updatePrograms(ids, values);
          programsUpdated = true;
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          console.error(`[portal] envio gravado, mas os programas do trecho não foram atualizados: ${reason}`);
          warnings.push(`os valores dos programas no portal não foram atualizados: ${reason}`);
        }
      }
      return {
        matchedRoutes: matches.length,
        lastSentUpdated,
        programsUpdated,
        ...(warnings.length > 0 && { warning: `O envio foi registrado, mas ${warnings.join("; e ")}` }),
      };
    });
  }
}
