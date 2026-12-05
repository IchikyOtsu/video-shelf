export type Rule = {
  days: number[];
  from: string;
  to: string;
  start: string;
  end: string;
  allow: boolean;
};
export type Focus = {
  enabled: boolean;
  zone: string;
  defaultAllow: boolean;
  cooldown: number;
  rules: Rule[];
};
export type FocusState = {
  pauseUntil?: number;
  active: Focus;
  pending: Focus | null;
  appliesAt: number | null;
};
export type Delivery = {
  zone: string;
  scheduled: boolean;
  times: string[];
  hold: boolean;
};
export const defaultFocus: Focus = {
  enabled: false,
  zone: "UTC",
  defaultAllow: true,
  cooldown: 60,
  rules: [],
};
export const defaultDelivery: Delivery = {
  zone: "UTC",
  scheduled: false,
  times: Array(7).fill("19:00"),
  hold: false,
};
export const days = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
function validDate(value: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(value + "T12:00:00Z");
  return (
    date.getUTCFullYear() >= 1 &&
    date.getUTCFullYear() <= 9998 &&
    Number.isFinite(+date) &&
    date.toISOString().startsWith(value)
  );
}
export function validZone(value: string) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value) ||
    value.length > 80
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
export function validFocus(f: Focus) {
  return (
    f &&
    typeof f.enabled === "boolean" &&
    typeof f.defaultAllow === "boolean" &&
    validZone(f.zone) &&
    Number.isInteger(f.cooldown) &&
    f.cooldown >= 5 &&
    f.cooldown <= 10080 &&
    Array.isArray(f.rules) &&
    f.rules.length <= 100 &&
    f.rules.every(
      (r) =>
        r &&
        typeof r.allow === "boolean" &&
        typeof r.start === "string" &&
        typeof r.end === "string" &&
        clock.test(r.start) &&
        clock.test(r.end) &&
        Array.isArray(r.days) &&
        r.days.length > 0 &&
        r.days.length <= 7 &&
        r.days.every((d) => Number.isInteger(d) && d >= 0 && d < 7) &&
        ((r.from === "" && r.to === "") ||
          (validDate(r.from) && validDate(r.to) && r.from <= r.to)),
    )
  );
}
export function validDelivery(d: Delivery) {
  return (
    d &&
    validZone(d.zone) &&
    typeof d.scheduled === "boolean" &&
    typeof d.hold === "boolean" &&
    Array.isArray(d.times) &&
    d.times.length === 7 &&
    d.times.every(
      (t) => typeof t === "string" && (t === "" || clock.test(t)),
    ) &&
    (!d.scheduled || d.times.some(Boolean))
  );
}
export function effective(s: FocusState, now: number) {
  return s.pending && s.appliesAt !== null && now >= s.appliesAt
    ? s.pending
    : s.active;
}
const formats = new Map<string, Intl.DateTimeFormat>();
export function localClock(zone: string, now: number) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formats.set(zone, format);
  }
  const [date, time] = format.format(now).split(" ");
  return { date, time };
}
export function shiftDay(date: string, n: number) {
  return new Date(Date.parse(date + "T12:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function allowedLocal(f: Focus, date: string, time: string) {
  if (!f.enabled) return true;
  const weekday = (new Date(date + "T12:00Z").getUTCDay() + 6) % 7;
  let priority = -1,
    allowed = f.defaultAllow;
  for (const r of f.rules) {
    const overnight = r.end < r.start;
    const yesterday = overnight && time < r.end;
    if (
      r.start !== r.end &&
      !(overnight
        ? yesterday || time >= r.start
        : time >= r.start && time < r.end)
    )
      continue;
    if (!r.days.includes(yesterday ? (weekday + 6) % 7 : weekday)) continue;
    const day = yesterday ? shiftDay(date, -1) : date;
    if (r.from && (day < r.from || day > r.to)) continue;
    // Date exceptions outrank weekly windows. Blocks win ties.
    const rank = (r.from ? 2 : 0) + (r.allow ? 0 : 1);
    if (rank > priority) {
      priority = rank;
      allowed = r.allow;
    }
  }
  return allowed;
}
export function blocked(s: FocusState, now: number) {
  if (s.pauseUntil && now < s.pauseUntil) return true;
  const f = effective(s, now);
  if (!f.enabled) return false;
  const { date, time } = localClock(f.zone, now);
  return !allowedLocal(f, date, time);
}
// Within a date-range segment the weekly pattern repeats. Test its first week
// and every clock boundary to detect even a one-minute relaxation.
export function needsCooldown(a: Focus, b: Focus, now: number) {
  if (!a.enabled) return false;
  if (!b.enabled || a.zone !== b.zone || b.cooldown < a.cooldown) return true;
  const rules = [...a.rules, ...b.rules];
  const today = localClock(a.zone, now).date;
  const boundaries = new Set([today]);
  for (const r of rules) {
    if (r.from)
      for (const day of [
        r.from,
        shiftDay(r.from, 1),
        shiftDay(r.to, 1),
        shiftDay(r.to, 2),
      ]) {
        if (day >= today) boundaries.add(day);
      }
  }
  for (const boundary of boundaries)
    for (let n = 0; n < 7; n++) {
      const day = shiftDay(boundary, n);
      const old = openRanges(a, day);
      if (
        openRanges(b, day).some(
          (r) => !old.some((o) => o.start <= r.start && o.end >= r.end),
        )
      )
        return true;
    }
  return false;
}

export function openRanges(f: Focus, date: string) {
  if (!f.enabled) return [{ start: "00:00", end: "24:00" }];
  const weekday = (new Date(date + "T12:00Z").getUTCDay() + 6) % 7;
  const yesterday = shiftDay(date, -1);
  // Sweep starts and ends once, keeping the count of active rules at each priority.
  const events = new Map<string, number[]>([
    ["00:00", [0, 0, 0, 0]],
    ["24:00", [0, 0, 0, 0]],
  ]);
  for (const r of f.rules) {
    const rank = (r.from ? 2 : 0) + (r.allow ? 0 : 1);
    function range(day: string, d: number, start: string, end: string) {
      if (
        start >= end ||
        !r.days.includes(d) ||
        (r.from && (day < r.from || day > r.to))
      )
        return;
      for (const [edge, delta] of [
        [start, 1],
        [end, -1],
      ] as const) {
        const counts = events.get(edge) ?? [0, 0, 0, 0];
        counts[rank] += delta;
        events.set(edge, counts);
      }
    }
    if (r.start === r.end) range(date, weekday, "00:00", "24:00");
    else if (r.start < r.end) range(date, weekday, r.start, r.end);
    else {
      range(date, weekday, r.start, "24:00");
      range(yesterday, (weekday + 6) % 7, "00:00", r.end);
    }
  }
  const times = [...events.keys()].sort(),
    counts = [0, 0, 0, 0];
  const result: { start: string; end: string }[] = [];
  for (let i = 0; i + 1 < times.length; i++) {
    events.get(times[i])!.forEach((delta, rank) => {
      counts[rank] += delta;
    });
    const rank = counts.map((c) => c > 0).lastIndexOf(true);
    if (!(rank < 0 ? f.defaultAllow : rank % 2 === 0)) continue;
    const previous = result.at(-1);
    if (previous?.end === times[i]) previous.end = times[i + 1];
    else result.push({ start: times[i], end: times[i + 1] });
  }
  return result;
}

// Scan real instants so repeated and skipped local times follow the same
// decision as the guard. Jump over repeated weeks between dated exceptions.
export function nextOpening(s: FocusState, now: number): number | null {
  let t = Math.min(
    now - (now % 60000) + 60000,
    s.appliesAt && s.appliesAt > now ? s.appliesAt : Infinity,
  );
  if (s.pauseUntil && s.pauseUntil > now) t = s.pauseUntil;
  const changes = new Set<number>([t]);
  for (const f of [s.active, s.pending])
    if (f)
      for (const r of f.rules) {
        for (const date of [r.from, r.to])
          if (date) {
            const near = Date.parse(date + "T00:00Z") - 86400000;
            if (near > now) changes.add(near);
          }
      }
  if (s.appliesAt && s.appliesAt > now) changes.add(s.appliesAt);
  for (const start of [...changes].sort((a, b) => a - b)) {
    t = Math.max(t, start);
    const end = start + 16 * 86400000;
    while (t < end) {
      if (!blocked(s, t)) return t;
      const f = effective(s, t);
      const { time } = localClock(f.zone, t);
      const minute = (v: string) =>
        Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
      const m = minute(time);
      let step = Math.min(60 - (m % 60), 1440 - m);
      for (const r of f.rules)
        for (const edge of [r.start, r.end]) {
          const delta = minute(edge) - m;
          if (delta > 0) step = Math.min(step, delta);
        }
      const next = t - (t % 60000) + step * 60000;
      t = s.appliesAt && s.appliesAt > t ? Math.min(next, s.appliesAt) : next;
    }
  }
  return null;
}
