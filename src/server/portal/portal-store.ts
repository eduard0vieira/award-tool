import {
  mergePortalPrograms,
  readPortalRecipe,
  readPortalRoute,
  readSentLogRow,
  type PortalProgramValue,
  type PortalRecipe,
  type PortalRoute,
  type SentLogRow,
} from "./portal-rows.ts";

export const PORTAL_STORE = Symbol("PORTAL_STORE");

export type PortalGroup = "especiais" | "economicas";

export type NewSentAlert = {
  routeId: string | null;
  snapshot: Record<string, unknown>;
  outboundText: string;
  returnText: string;
  group: PortalGroup;
  note: string;
};

export interface PortalStore {
  readRoutes(): Promise<PortalRoute[]>;
  readSentLog(): Promise<SentLogRow[]>;
  readRecipes(): Promise<PortalRecipe[]>;
  recordSent(alert: NewSentAlert): Promise<{ id: string }>;
  touchLastSent(routeIds: string[], sentAt: string): Promise<void>;
  updatePrograms(routeIds: string[], programs: PortalProgramValue[]): Promise<void>;
}

export class PortalError extends Error {
  constructor(
    message: string,
    readonly http?: number,
  ) {
    super(message);
  }
}

export class PortalNotConfiguredError extends Error {
  constructor(readonly missing: string[]) {
    super(`O acesso ao portal não está configurado neste servidor. Falta no .env: ${missing.join(", ")}.`);
  }
}

export type PortalConfig = { url: string; key: string; email: string; password: string };

export class UnconfiguredPortalStore implements PortalStore {
  constructor(private readonly missing: string[]) {}
  private fail(): never {
    throw new PortalNotConfiguredError(this.missing);
  }
  readRoutes = async () => this.fail();
  readSentLog = async () => this.fail();
  readRecipes = async () => this.fail();
  recordSent = async () => this.fail();
  touchLastSent = async () => this.fail();
  updatePrograms = async () => this.fail();
}

type Session = { accessToken: string; userId: string; expiresAt: number };

const PAGE_SIZE = 500;
const RETRY_DELAY_MS = 1000;

// Node's fetch says only "fetch failed"; the network code sits in the cause.
function connectionCause(err: TypeError): string {
  const cause = err.cause as { code?: string; message?: string } | undefined;
  return cause?.code ?? cause?.message ?? err.message;
}

// Talks to the portal's Supabase through its REST API with a person's portal
// login: the publishable key alone passes the request but RLS hides every row,
// so `routes` comes back 200 and empty instead of failing.
export class SupabasePortalStore implements PortalStore {
  private session: Session | null = null;
  private readonly base: string;

  constructor(private readonly config: PortalConfig) {
    this.base = config.url.replace(/\/$/, "");
  }

  // A dropped connection on a read gets one more try. A write does not: the first
  // one may have landed, and a second insert would record the send twice.
  private async send(url: string, init: RequestInit, label: string, retryable: boolean): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      if (retryable) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        try {
          return await fetch(url, init);
        } catch (retryErr) {
          if (!(retryErr instanceof TypeError)) throw retryErr;
          throw new PortalError(`Portal: sem conexão (${label}, ${connectionCause(retryErr)}) após 1 nova tentativa. Tente novamente em alguns minutos.`);
        }
      }
      throw new PortalError(`Portal: sem conexão (${label}, ${connectionCause(err)}). Confira no portal se a alteração foi gravada.`);
    }
  }

  private async login(): Promise<Session> {
    const response = await this.send(`${this.base}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: this.config.key, "content-type": "application/json" },
      body: JSON.stringify({ email: this.config.email, password: this.config.password }),
    }, "login", true);
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      const reason = body?.msg ?? body?.error_description ?? body?.error_code ?? "sem detalhe";
      throw new PortalError(`Portal: falha no login (HTTP ${response.status}: ${reason}). Confira PORTAL_EMAIL e PORTAL_PASSWORD no .env.`, response.status);
    }
    const accessToken = body?.access_token;
    const expiresIn = body?.expires_in;
    const userId = (body?.user as Record<string, unknown> | undefined)?.id;
    if (typeof accessToken !== "string" || typeof expiresIn !== "number" || typeof userId !== "string") {
      throw new PortalError("Portal: resposta de login sem access_token, expires_in ou user.id.");
    }
    return { accessToken, userId, expiresAt: Date.now() + (expiresIn - 60) * 1000 };
  }

  private async currentSession(): Promise<Session> {
    if (!this.session || Date.now() >= this.session.expiresAt) this.session = await this.login();
    return this.session;
  }

  // A token the portal stopped accepting gets one fresh login, then the error stands.
  private async request(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
    const session = await this.currentSession();
    const method = init.method ?? "GET";
    const response = await this.send(
      `${this.base}/rest/v1/${path}`,
      { ...init, headers: { apikey: this.config.key, authorization: `Bearer ${session.accessToken}`, ...init.headers } },
      `${method} ${path.split("?")[0]}`,
      method === "GET",
    );
    if (response.status === 401 && !retried) {
      this.session = null;
      return this.request(path, init, true);
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new PortalError(`Portal: ${init.method ?? "GET"} ${path.split("?")[0]} recusado (HTTP ${response.status}): ${detail.slice(0, 300)}`, response.status);
    }
    return response;
  }

  private async readAll(table: string, order: string): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    let total: number | null = null;
    while (total === null || rows.length < total) {
      // The id breaks ties: rows sharing a timestamp have no fixed order between
      // pages otherwise, and a page boundary there repeats one row and skips another.
      const response = await this.request(`${table}?select=*&order=${order},id.asc`, {
        headers: { prefer: "count=exact", range: `${rows.length}-${rows.length + PAGE_SIZE - 1}` },
      });
      const range = response.headers.get("content-range");
      const match = range?.match(/\/(\d+)$/);
      if (!match) throw new PortalError(`${table}: total de linhas ausente na resposta do portal (content-range "${range}").`);
      total = Number(match[1]);
      const page = (await response.json()) as unknown;
      if (!Array.isArray(page)) throw new PortalError(`${table}: resposta do portal não é uma lista.`);
      if (page.length === 0 && rows.length < total) {
        throw new PortalError(`${table}: página vazia depois de ${rows.length} de ${total} linhas.`);
      }
      rows.push(...(page as Record<string, unknown>[]));
    }
    return rows;
  }

  async readRoutes(): Promise<PortalRoute[]> {
    const rows = await this.readAll("routes", "created_at.asc");
    if (rows.length === 0) {
      throw new PortalError("Portal: 0 trechos retornados. Indica login sem permissão de leitura, não portal vazio.");
    }
    return rows.map(readPortalRoute);
  }

  async readSentLog(): Promise<SentLogRow[]> {
    const rows = await this.readAll("alertas_enviados", "enviado_em.asc");
    // An empty log would list every route as never sent, and RLS answers a read it
    // does not allow with exactly that.
    if (rows.length === 0) {
      throw new PortalError("Portal: 0 envios retornados. Indica login sem permissão de leitura, não histórico vazio.");
    }
    return rows.map(readSentLogRow);
  }

  async readRecipes(): Promise<PortalRecipe[]> {
    return (await this.readAll("prompts", "updated_at.asc")).map(readPortalRecipe);
  }

  async recordSent(alert: NewSentAlert): Promise<{ id: string }> {
    const session = await this.currentSession();
    const response = await this.request("alertas_enviados?select=id", {
      method: "POST",
      headers: { "content-type": "application/json", prefer: "return=representation" },
      body: JSON.stringify({
        route_id: alert.routeId,
        rota_snapshot: alert.snapshot,
        datas_ida_text: alert.outboundText,
        datas_volta_text: alert.returnText,
        grupo: alert.group,
        enviado_por: session.userId,
        notas: alert.note,
      }),
    });
    const body = (await response.json()) as unknown;
    const id = Array.isArray(body) ? (body[0] as Record<string, unknown> | undefined)?.id : undefined;
    if (typeof id !== "string") throw new PortalError("Portal: envio aceito sem o id da linha gravada.");
    return { id };
  }

  async touchLastSent(routeIds: string[], sentAt: string): Promise<void> {
    if (routeIds.length === 0) return;
    const ids = routeIds.map(encodeURIComponent).join(",");
    const newer = encodeURIComponent(`(last_sent_at.is.null,last_sent_at.lt."${sentAt}")`);
    await this.request(`routes?id=in.(${ids})&or=${newer}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", prefer: "return=minimal" },
      body: JSON.stringify({ last_sent_at: sentAt }),
    });
  }
  // Read just before writing, so a program someone added in the portal a minute ago survives.
  async updatePrograms(routeIds: string[], programs: PortalProgramValue[]): Promise<void> {
    for (const id of routeIds) {
      const path = `routes?id=eq.${encodeURIComponent(id)}`;
      const rows = (await (await this.request(`${path}&select=programas`)).json()) as unknown;
      if (!Array.isArray(rows) || rows.length !== 1) throw new PortalError(`Portal: trecho ${id} não encontrado para atualizar os programas.`);
      const merged = mergePortalPrograms((rows[0] as Record<string, unknown>).programas, programs, `Trecho ${id} do portal`);
      await this.request(path, {
        method: "PATCH",
        headers: { "content-type": "application/json", prefer: "return=minimal" },
        body: JSON.stringify({ programas: merged }),
      });
    }
  }

}
