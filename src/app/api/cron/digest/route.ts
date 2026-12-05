import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  createCronDigestStore,
  type DigestQuery,
} from "@/lib/cron-digest-store";
import { deliverDigests } from "@/lib/daily-digest";
import { digestEmailConfig, sendDigestEmail } from "@/lib/mail";

export const maxDuration = 60;
export async function GET(request: Request) {
  const secret = process.env.DIGEST_CRON_SECRET || process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
    return new Response("Unauthorized", { status: 401 });
  const database = db;
  if (!database) return new Response("Database unavailable", { status: 503 });
  const deadlineMs = Date.now() + 55000;
  const query: DigestQuery = async <T extends Record<string, unknown>>(
    statement: SQL,
  ) => (await database.execute<T>(statement)).rows;
  const store = createCronDigestStore(query);
  const runs = await query<{ run_id: string }>(
    sql`select distinct run_id from cron_digests where due_at <= now() and status in ('pending','failed','sending') order by run_id`,
  );
  let sent = 0;
  for (const { run_id } of runs) {
    if (Date.now() + 15000 >= deadlineMs) break;
    const delivery = await deliverDigests(
      run_id,
      {
        ...store,
        pendingDigests: async (id) =>
          (await store.pendingDigests(id)).filter((d) => d.dueAt),
      },
      {
        deadlineMs,
        token: randomUUID,
        config: digestEmailConfig,
        send: sendDigestEmail,
      },
    );
    await query(sql`update cron_runs set phase = 'complete' where id = ${run_id} and phase = 'ready' and lease_token is null
      and not exists (select 1 from cron_digests where run_id = ${run_id} and status in ('pending','failed','sending'))`);
    sent += delivery.emailsSent;
    if (delivery.emailsSent)
      await new Promise((resolve) => setTimeout(resolve, 550));
  }
  return Response.json({ emailsSent: sent });
}
