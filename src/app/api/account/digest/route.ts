import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { cookieName, readSession } from "@/lib/auth";
import { parseDigestPreference } from "@/lib/digest-preference";

export async function POST(request: Request) {
  const session = await readSession((await cookies()).get(cookieName)?.value);
  if (!session || !db) return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  let enabled: boolean;
  try { enabled = parseDigestPreference(await request.json()); }
  catch { return NextResponse.json({ error: "Préférence invalide." }, { status: 400 }); }
  try {
    await db.execute(sql`with preference as (
      insert into digest_preferences(user_id, enabled) values (${session.id}::uuid, ${enabled})
      on conflict (user_id) do update set enabled = excluded.enabled returning user_id, enabled
    ) update cron_digests set status = 'suppressed', due_at = null where user_id in
      (select user_id from preference where not enabled) and status in ('pending','failed')`);
    return NextResponse.json({ enabled });
  } catch { return NextResponse.json({ error: "Impossible d’enregistrer la préférence. Réessaie." }, { status: 503 }); }
}
