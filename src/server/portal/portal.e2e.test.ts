import "reflect-metadata";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { AppModule } from "../app.module.ts";
import { hashPassword } from "../auth/passwords.ts";
import { configureApp } from "../configure-app.ts";
import { PrismaService } from "../db/prisma.service.ts";
import { createTestDatabase } from "../db/test-database.ts";
import { readPortalRecipe, readPortalRoute, readSentLogRow, type PortalProgramValue } from "./portal-rows.ts";
import { PORTAL_STORE, UnconfiguredPortalStore, type NewSentAlert, type PortalStore } from "./portal-store.ts";

class MemoryPortalStore implements PortalStore {
  routes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8")).map(readPortalRoute);
  log = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-sent-alerts.json"), "utf8")).map(readSentLogRow);
  recipes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-recipes.json"), "utf8")).map(readPortalRecipe);
  recorded: NewSentAlert[] = [];
  touched: string[][] = [];
  readRoutes = async () => this.routes;
  readSentLog = async () => this.log;
  readRecipes = async () => this.recipes;
  recordSent = async (alert: NewSentAlert) => {
    this.recorded.push(alert);
    return { id: `sent-${this.recorded.length}` };
  };
  touchLastSent = async (routeIds: string[]) => {
    this.touched.push(routeIds);
  };
  programUpdates: { routeIds: string[]; programs: PortalProgramValue[] }[] = [];
  updatePrograms = async (routeIds: string[], programs: PortalProgramValue[]) => {
    this.programUpdates.push({ routeIds, programs });
  };
}

async function boot(store: PortalStore) {
  const database = createTestDatabase();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(database.prisma)
    .overrideProvider(PORTAL_STORE)
    .useValue(store)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app, { machineCredentials: null }, crypto.randomBytes(32));
  await app.listen(0);
  const url = await app.getUrl();
  await database.prisma.user.create({ data: { username: "thiago", passwordHash: await hashPassword("vamoscomclasse") } });
  const login = await fetch(`${url}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user: "thiago", pass: "vamoscomclasse" }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const call = (route: string, init: RequestInit = {}) =>
    fetch(`${url}${route}`, { ...init, headers: { "Content-Type": "application/json", cookie, ...init.headers } });
  return {
    call,
    close: async () => {
      await app.close();
      await database.cleanup();
    },
  };
}

describe("portal endpoints", () => {
  const store = new MemoryPortalStore();
  let server: Awaited<ReturnType<typeof boot>>;
  before(async () => (server = await boot(store)));
  after(() => server.close());

  test("lists the routes not sent in the asked number of days", async () => {
    const response = await server.call("/api/portal/resend?days=7");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.days, 7);
    assert.ok(body.stale.some((entry: { origin: string }) => entry.origin === "FCO"));
    assert.equal(body.neverSent.length, 1);
  });

  test("lists the programs that book the airline, with the route's portal value", async () => {
    const response = await server.call("/api/portal/programs?source=aa&origin=GIG&destination=DFW&cabin=Executiva");
    assert.equal(response.status, 200);
    const { airlines } = await response.json();
    assert.equal(airlines[0].airline, "American Airlines");
    const programs = airlines[0].programs;
    assert.equal(programs[0].thisRoute.reversed, false);
    assert.ok(programs.some((program: { name: string; inPartnerMap: boolean }) => program.name === "Etihad Guest" && program.inPartnerMap));
  });

  test("names one airline per operator when the source says who flies", async () => {
    const response = await server.call("/api/portal/programs?source=SMILES&operators=AA,LA&origin=GRU&destination=SCL&cabin=Executiva");
    const { airlines } = await response.json();
    assert.deepEqual(airlines.map((entry: { airline: string }) => entry.airline), ["American Airlines", "LATAM"]);
  });

  test("refuses a programs query without a valid route", async () => {
    const response = await server.call("/api/portal/programs?source=aa&origin=GI&destination=DFW&cabin=Executiva");
    assert.equal(response.status, 400);
  });

  test("refuses a number of days out of range", async () => {
    const response = await server.call("/api/portal/resend?days=0");
    assert.equal(response.status, 400);
  });

  test("logs a bot alert against the portal route with the same airline and cabin", async () => {
    const response = await server.call("/api/portal/sent", {
      method: "POST",
      body: JSON.stringify({ source: "LATAM", origin: "GRU", destination: "SCL", cabinClass: "Executiva", outboundText: "Dez 2026: 07 (7)" }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { matchedRoutes: 3, lastSentUpdated: true, programsUpdated: false });
    const sent = store.recorded.at(-1)!;
    assert.equal(sent.routeId, "27d331e9-6942-4982-b027-c0fc87778b98");
    assert.equal(sent.group, "especiais");
    assert.equal(sent.note, "Marcado como enviado no bot por thiago");
    assert.equal(store.touched.at(-1)!.length, 3);
  });

  test("writes the alert's program values over every copy of the route", async () => {
    const response = await server.call("/api/portal/sent", {
      method: "POST",
      body: JSON.stringify({
        source: "LATAM",
        origin: "GRU",
        destination: "SCL",
        cabinClass: "Executiva",
        minK: 35.36,
        outboundText: "Dez 2026: 07 (7)",
        programs: [{ name: "Iberia Club", miles: 34000, unit: "Avios" }],
      }),
    });
    assert.equal((await response.json()).programsUpdated, true);
    const update = store.programUpdates.at(-1)!;
    assert.equal(update.routeIds.length, 3);
    assert.deepEqual(update.programs.map((program) => [program.name, program.miles]), [
      ["LATAM Pass", "35360"],
      ["Iberia Club", "34000"],
    ]);
  });

  test("does not log an alert with a connection against the direct route", async () => {
    const response = await server.call("/api/portal/sent", {
      method: "POST",
      body: JSON.stringify({ source: "LATAM", origin: "GRU", destination: "SCL", cabinClass: "Executiva", outboundText: "Dez 2026: 07 (7)", connections: ["LIM"] }),
    });
    const body = await response.json();
    assert.equal(body.matchedRoutes, 0);
    assert.match(body.warning, /lá este trecho está como voo direto, e o alerta saiu como via LIM/);
    assert.equal(store.recorded.at(-1)!.routeId, null);
  });

  test("logs an alert with no portal route without a route id", async () => {
    const response = await server.call("/api/portal/sent", {
      method: "POST",
      body: JSON.stringify({ source: "aa", origin: "REC", destination: "MIA", cabinClass: "Econômica", outboundText: "Jan 2027: 10 (2)" }),
    });
    assert.deepEqual(await response.json(), { matchedRoutes: 0, lastSentUpdated: false, programsUpdated: false });
    assert.equal(store.recorded.at(-1)!.routeId, null);
    assert.equal(store.recorded.at(-1)!.group, "economicas");
  });
});

describe("portal endpoints without the portal keys", () => {
  let server: Awaited<ReturnType<typeof boot>>;
  before(async () => (server = await boot(new UnconfiguredPortalStore(["PORTAL_PASSWORD"]))));
  after(() => server.close());

  test("answers 503 naming the missing key instead of an empty list", async () => {
    const response = await server.call("/api/portal/resend");
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /PORTAL_PASSWORD/);
  });
});
