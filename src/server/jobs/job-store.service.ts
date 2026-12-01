import { ConflictException, Injectable, NotFoundException, type MessageEvent } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { concat, defer, from, map, Subject, type Observable } from "rxjs";
import { config } from "../config.ts";
import type { Job, JobCallbacks, JobEvent } from "./job.types.ts";

// Reported as an error with its own text because the front already knows how
// to close a card on error; the text makes clear nothing failed.
export const CANCELLED = "Busca cancelada.";

function ended(job: Job): boolean {
  return job.status === "done" || job.status === "error";
}

@Injectable()
export class JobStore {
  private readonly jobs = new Map<string, Job>();

  create(meta: { requestKey?: string; requestedBy?: string | null; source?: string } = {}): string {
    const jobId = randomUUID();
    this.jobs.set(jobId, { status: "queued", progress: 0, events: new Subject(), ...meta });
    return jobId;
  }

  // A job that is born finished, holding a result saved earlier. The usual
  // event stream replays it, so whoever opens it sees an ordinary "done".
  createFinished(result: Record<string, unknown>, notice: string): string {
    const jobId = randomUUID();
    const events = new Subject<JobEvent>();
    events.complete();
    this.jobs.set(jobId, { status: "done", progress: 1, notice, result: { ...result, type: "done" }, events });
    return jobId;
  }

  findActive(requestKey: string): { jobId: string; requestedBy: string | null } | null {
    for (const [jobId, job] of this.jobs) {
      if (job.requestKey === requestKey && !job.cancelled && (job.status === "queued" || job.status === "running")) {
        return { jobId, requestedBy: job.requestedBy ?? null };
      }
    }
    return null;
  }

  get(jobId: string): Job {
    const job = this.jobs.get(jobId);
    if (!job) throw new NotFoundException("Busca não existe mais.");
    return job;
  }

  callbacks(jobId: string): JobCallbacks {
    const job = this.get(jobId);
    return {
      log: (message) => console.log(`[${jobId}] ${message}`),
      progress: (fraction) => {
        job.progress = fraction;
        job.events.next({ type: "progress", fraction });
      },
      notice: (message) => {
        job.notice = message;
        job.events.next({ type: "notice", message });
      },
      window: (info) => {
        job.window = info;
        job.events.next({ type: "window", ...info });
      },
      ask: (message) => this.ask(jobId, job, message),
      shouldStop: () => job.cancelled === true,
    };
  }

  markRunning(jobId: string) {
    const job = this.get(jobId);
    job.status = "running";
    job.events.next({ type: "started" });
  }

  // Set before complete(): the history stores it when the "done" event arrives.
  keepFlights(jobId: string, flights: unknown) {
    this.get(jobId).flights = flights;
  }

  // A search stopped by the person already ended as cancelled; whatever its
  // work reports while winding down must not turn it into a result.
  complete(jobId: string, result: Record<string, unknown>) {
    const job = this.get(jobId);
    if (ended(job)) return;
    job.status = "done";
    job.endedAt = Date.now();
    job.result = { type: "done", ...result };
    job.events.next(job.result);
  }

  fail(jobId: string, message: string) {
    const job = this.get(jobId);
    if (ended(job)) return;
    job.status = "error";
    job.endedAt = Date.now();
    job.error = message;
    job.events.next({ type: "error", message });
  }

  close(jobId: string) {
    this.get(jobId).events.complete();
  }

  cancel(jobId: string) {
    const job = this.get(jobId);
    if (ended(job)) throw new ConflictException("Essa busca já terminou.");
    job.cancelled = true;
    // Waiting on an open question would hold a browser slot for nothing.
    job.answer?.(false);
    this.fail(jobId, CANCELLED);
    job.abort?.();
  }

  answer(jobId: string, questionId: string | undefined, proceed: boolean) {
    const job = this.get(jobId);
    if (!job.question || !job.answer) throw new ConflictException("Não há pergunta em aberto nessa busca.");
    // An answer from a stale tab or a double click must not land on a newer question.
    if (questionId && questionId !== job.question.id) throw new ConflictException("Essa pergunta já foi respondida.");
    job.answer(proceed);
  }

  // When a search of these sources last held a browser: "running" while one does,
  // else when the latest ended. Null when none ran since the server started.
  lastUse(sources: string[], ignore: Set<string>): "running" | number | null {
    let last: number | null = null;
    for (const [jobId, job] of this.jobs) {
      if (!job.source || !sources.includes(job.source) || ignore.has(jobId)) continue;
      if (job.status === "queued" || job.status === "running") return "running";
      if (job.endedAt !== undefined && (last === null || job.endedAt > last)) last = job.endedAt;
    }
    return last;
  }

  activeCount(): number {
    let active = 0;
    for (const job of this.jobs.values()) if (job.status === "queued" || job.status === "running") active++;
    return active;
  }

  state(jobId: string) {
    const job = this.get(jobId);
    return { status: job.status, progress: job.progress };
  }

  stream(jobId: string): Observable<MessageEvent> {
    const job = this.get(jobId);
    // Deferred so the snapshot and the live subscription happen in the same tick:
    // a job finishing in between would otherwise end the stream without "done".
    return defer(() => {
      const replay = from(this.replay(job));
      return job.status === "done" || job.status === "error" ? replay : concat(replay, job.events);
    }).pipe(map((data) => ({ data })));
  }

  private replay(job: Job): JobEvent[] {
    const events: JobEvent[] = [];
    if (job.status === "queued") events.push({ type: "queued" });
    if (job.status === "running") events.push({ type: "started" });
    events.push({ type: "progress", fraction: job.progress });
    if (job.window) events.push({ type: "window", ...job.window });
    if (job.notice) events.push({ type: "notice", message: job.notice });
    if (job.question) events.push({ type: "question", ...job.question });
    if (job.status === "done" && job.result) events.push(job.result);
    if (job.status === "error") events.push({ type: "error", message: job.error });
    return events;
  }

  private ask(jobId: string, job: Job, message: string): Promise<boolean> {
    const id = `${jobId}-${Date.now()}`;
    job.question = { id, message };
    job.events.next({ type: "question", id, message });

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (proceed: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        job.question = undefined;
        job.answer = undefined;
        job.events.next({ type: "answered", id, proceed });
        resolve(proceed);
      };
      const deadline = setTimeout(() => {
        console.log(`[${jobId}] ninguém respondeu em ${Math.round(config.answerTimeoutMs / 60000)} min. Parando a busca.`);
        settle(false);
      }, config.answerTimeoutMs);
      job.answer = settle;
    });
  }
}
