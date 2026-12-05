import { isDeepStrictEqual } from "node:util";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { schedules } from "@/db/schema";
import { cookieName, readSession } from "@/lib/auth";
import { accountSchedule } from "@/lib/account-schedule";
import {
  effective,
  needsCooldown,
  validFocus,
  validDelivery,
} from "@/lib/focus";

const session = async () =>
  readSession((await cookies()).get(cookieName)?.value);
const unauthorized = () =>
  NextResponse.json({ error: "Connexion requise." }, { status: 401 });
export async function GET() {
  const user = await session();
  if (!user || !db) return unauthorized();
  return NextResponse.json(await accountSchedule(user.id), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
export async function POST(request: Request) {
  const user = await session();
  if (!user || !db) return unauthorized();
  const body = await request.json().catch(() => null);
  const current = await accountSchedule(user.id);
  if (!body || !validFocus(body.focus) || !validDelivery(body.delivery)) {
    return NextResponse.json(
      { error: "Vérifie les jours, les horaires et les fuseaux." },
      { status: 400 },
    );
  }
  const conflict = () =>
    NextResponse.json(
      {
        error: "Les réglages ont changé ailleurs. Recharge avant de modifier.",
      },
      { status: 409 },
    );
  if (body.revision !== current.revision) return conflict();
  const now = current.serverNow;
  const active = effective(current.focus, now);
  const existing =
    current.focus.appliesAt && current.focus.appliesAt > now
      ? current.focus.pending
      : null;
  const updated =
    existing && isDeepStrictEqual(body.focus, existing)
      ? current.focus
      : needsCooldown(active, body.focus, now)
        ? {
            active,
            pending: body.focus,
            appliesAt: now + active.cooldown * 60000,
          }
        : { active: body.focus, pending: null, appliesAt: null };
  const focus =
    body.pauseHour === true
      ? {
          ...current.focus,
          pauseUntil: Math.max(current.focus.pauseUntil ?? 0, now + 3600000),
        }
      : { ...updated, pauseUntil: current.focus.pauseUntil };
  const values = {
    focus,
    delivery: body.pauseHour ? current.delivery : body.delivery,
    revision: current.revision + 1,
  };
  const rows = await db
    .insert(schedules)
    .values({ userId: user.id, ...values })
    .onConflictDoUpdate({
      target: schedules.userId,
      set: values,
      setWhere: eq(schedules.revision, current.revision),
    })
    .returning({ revision: schedules.revision });
  if (!rows.length) return conflict();
  return NextResponse.json({ ...values, serverNow: Date.now() });
}
