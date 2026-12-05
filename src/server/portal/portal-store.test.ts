import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { SupabasePortalStore } from "./portal-store.ts";

const realRoutes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8"));
const realSent = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-sent-alerts.json"), "utf8"));

// A stand-in for the portal's Supabase: answers like PostgREST does, including
// RLS hiding every row from a request without a valid user token.
class FakeSupabase {
  routes: unknown[] = realRoutes;
  sent: unknown[] = realSent;
  logins = 0;
  rejectNextToken = false;
  loginStatus = 200;
  dropNext = 0;
  dropped: string[] = [];
  requests: { method: string; url: string; body: string }[] = [];
  private token = "";
  private server = http.createServer((req, res) => this.handle(req, res));

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop() {
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (this.dropNext > 0) {
      this.dropNext--;
      this.dropped.push(`${req.method} ${req.url}`);
      req.socket.destroy();
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      this.requests.push({ method: req.method!, url: req.url!, body });
      const json = (status: number, value: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(value));
      };
      if (req.url!.startsWith("/auth/v1/token")) {
        this.logins++;
        if (this.loginStatus !== 200) return json(this.loginStatus, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        this.token = `token-${this.logins}`;
        return json(200, { access_token: this.token, expires_in: 3600, user: { id: "user-1" } });
      }
      const authorized = req.headers.authorization === `Bearer ${this.token}` && !this.rejectNextToken;
      if (this.rejectNextToken) {
        this.rejectNextToken = false;
        return json(401, { code: "PGRST301", message: "JWT expired" });
      }
      const table = req.url!.startsWith("/rest/v1/routes") ? this.routes : req.url!.startsWith("/rest/v1/alertas_enviados") ? this.sent : null;
      if (table && req.method === "GET") {
        const rows = authorized ? table : [];
        const [from, to] = String(req.headers.range).split("-").map(Number);
        const page = rows.slice(from, to! + 1);
        return json(200, page, { "content-range": `${page.length ? `${from}-${from! + page.length - 1}` : "*"}/${rows.length}` });
      }
      if (req.url!.startsWith("/rest/v1/alertas_enviados") && req.method === "POST") return json(201, [{ id: "sent-1" }]);
      if (req.url!.startsWith("/rest/v1/routes") && req.method === "PATCH") return json(204, null);
      json(404, { message: "not found" });
    });
  }
}

describe("portal store", () => {
  const fake = new FakeSupabase();
  let url: string;
  const store = () => new SupabasePortalStore({ url, key: "sb_publishable_test", email: "bot@example.com", password: "test" });

  before(async () => (url = await fake.start()));
  after(() => fake.stop());
  beforeEach(() => {
    fake.routes = realRoutes;
    fake.sent = realSent;
    fake.requests = [];
    fake.loginStatus = 200;
    fake.dropNext = 0;
    fake.dropped = [];
  });

  test("reads every route across pages", async () => {
    fake.routes = Array.from({ length: 1200 }, (_, i) => ({ ...realRoutes[1], id: `route-${i}` }));
    const routes = await store().readRoutes();
    assert.equal(routes.length, 1200);
    assert.equal(fake.requests.filter((request) => request.url.startsWith("/rest/v1/routes")).length, 3);
  });

  test("zero routes is an error, never an empty portal", async () => {
    fake.routes = [];
    await assert.rejects(store().readRoutes(), /0 trechos/);
  });

  test("orders pages by a unique key so a shared timestamp cannot repeat a row", async () => {
    await store().readRoutes();
    assert.match(fake.requests.find((request) => request.url.startsWith("/rest/v1/routes"))!.url, /order=created_at\.asc,id\.asc/);
  });

  test("zero sends is an error, never a log where nothing was sent", async () => {
    assert.ok((await store().readSentLog()).length > 0);
    fake.sent = [];
    await assert.rejects(store().readSentLog(), /0 envios/);
  });

  test("a dropped connection on a read gets one more try", async () => {
    const portal = store();
    await portal.readRoutes();
    fake.dropNext = 1;
    assert.ok((await portal.readRoutes()).length > 0);
    assert.equal(fake.dropped.length, 1);
  });

  test("a dropped connection on a write is not retried and says to check the portal", async () => {
    const portal = store();
    await portal.readRoutes();
    fake.requests = [];
    fake.dropNext = 1;
    await assert.rejects(
      portal.recordSent({ routeId: "route-1", snapshot: {}, outboundText: "Dez 2026: 07 (7)", returnText: "", group: "especiais", note: "teste" }),
      /sem conexão \(POST alertas_enviados, .+\)\. Confira no portal/,
    );
    assert.equal(fake.requests.length, 0);
  });

  test("a refused login says so", async () => {
    fake.loginStatus = 400;
    await assert.rejects(store().readRoutes(), /falha no login \(HTTP 400: Invalid login credentials\)/);
  });

  test("a token the portal stops accepting gets one fresh login", async () => {
    const portal = store();
    await portal.readRoutes();
    const logins = fake.logins;
    fake.rejectNextToken = true;
    assert.equal((await portal.readRoutes()).length, realRoutes.length);
    assert.equal(fake.logins, logins + 1);
  });

  test("records a send as the logged-in user and only moves last_sent_at forward", async () => {
    const portal = store();
    const { id } = await portal.recordSent({
      routeId: "route-1",
      snapshot: { origemSigla: "GRU" },
      outboundText: "Dez 2026: 07 (7)",
      returnText: "",
      group: "especiais",
      note: "Marcado como enviado no bot por thiago",
    });
    assert.equal(id, "sent-1");
    const insert = fake.requests.find((request) => request.method === "POST" && request.url.startsWith("/rest/v1/alertas_enviados"))!;
    assert.equal(JSON.parse(insert.body).enviado_por, "user-1");

    await portal.touchLastSent(["route-1", "route-2"], "2026-12-01T12:00:00.000Z");
    const patch = fake.requests.find((request) => request.method === "PATCH")!;
    assert.equal(
      decodeURIComponent(patch.url),
      '/rest/v1/routes?id=in.(route-1,route-2)&or=(last_sent_at.is.null,last_sent_at.lt."2026-12-01T12:00:00.000Z")',
    );
    assert.deepEqual(JSON.parse(patch.body), { last_sent_at: "2026-12-01T12:00:00.000Z" });
  });
});
