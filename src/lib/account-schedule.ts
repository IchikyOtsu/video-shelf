import { eq } from "drizzle-orm";
import { db } from "@/db";
import { schedules } from "@/db/schema";
import { defaultFocus, defaultDelivery, type FocusState } from "./focus";

export async function accountSchedule(userId: string) {
  const [row] = await db!
    .select()
    .from(schedules)
    .where(eq(schedules.userId, userId));
  const focus: FocusState = row?.focus ?? {
    active: defaultFocus,
    pending: null,
    appliesAt: null,
  };
  return {
    focus,
    delivery: row?.delivery ?? defaultDelivery,
    revision: row?.revision ?? 0,
    serverNow: Date.now(),
  };
}
