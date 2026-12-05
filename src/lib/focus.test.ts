import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allowedLocal,
  blocked,
  defaultFocus,
  needsCooldown,
  nextOpening,
  openRanges,
  validFocus,
  type Rule,
} from "./focus";
const rule: Rule = {
  days: [0, 1, 2, 3, 4],
  start: "19:00",
  end: "22:00",
  allow: true,
  from: "",
  to: "",
};
const active = {
  ...defaultFocus,
  enabled: true,
  defaultAllow: false,
  zone: "Europe/Brussels",
  rules: [rule],
};
const state = { active, pending: null, appliesAt: null };
const at = Date.parse("2026-12-07T18:00Z");
test("weekdays are local, windows close on the minute, with no usage measurement", () => {
  assert.equal(blocked(state, at - 1), true);
  assert.equal(blocked(state, at), false);
  assert.equal(blocked(state, at + 3 * 3600000), true);
  assert.equal(nextOpening(state, Date.parse("2026-12-04T22:00Z")), at);
});
test("overnight start-day ownership and dated exceptions match the preview", () => {
  const f = {
    ...active,
    rules: [
      { ...rule, start: "22:00", end: "02:00", days: [4] },
      {
        ...rule,
        days: [5],
        from: "2026-12-05",
        to: "2026-12-05",
        start: "00:30",
        end: "01:00",
        allow: false,
      },
    ],
  };
  assert.deepEqual(openRanges(f, "2026-12-05"), [
    { start: "00:00", end: "00:30" },
    { start: "01:00", end: "02:00" },
  ]);
  assert.equal(allowedLocal(f, "2026-12-05", "00:45"), false);
  assert.equal(allowedLocal(f, "2026-12-05", "01:59"), true);
});
test("cooldown protects deletion, shorter delays, timezone changes and future one-minute exceptions", () => {
  assert.equal(needsCooldown(active, defaultFocus, at), true);
  assert.equal(needsCooldown(active, { ...active, cooldown: 5 }, at), true);
  assert.equal(needsCooldown(active, { ...active, zone: "UTC" }, at), true);
  assert.equal(
    needsCooldown(
      active,
      {
        ...active,
        rules: [
          ...active.rules,
          {
            ...rule,
            days: [0, 1, 2, 3, 4, 5, 6],
            from: "2030-01-01",
            to: "2030-01-02",
            start: "01:00",
            end: "01:01",
          },
        ],
      },
      at,
    ),
    true,
  );
  assert.equal(
    needsCooldown(
      active,
      { ...active, rules: [{ ...rule, start: "20:00" }] },
      at,
    ),
    false,
  );
  assert.equal(validFocus({ ...active, cooldown: 0 }), false);
  const waiting = { active, pending: defaultFocus, appliesAt: at + 86400000 };
  assert.equal(blocked(waiting, waiting.appliesAt - 4 * 3600000), true);
  assert.equal(blocked(waiting, waiting.appliesAt), false);
});
test("the repeated DST hour is evaluated twice and a one-off pause lasts one real hour", () => {
  const f = {
    ...active,
    rules: [{ ...rule, days: [6], start: "02:30", end: "02:45" }],
  };
  for (const t of ["2026-10-25T00:35Z", "2026-10-25T01:35Z"])
    assert.equal(blocked({ ...state, active: f }, Date.parse(t)), false);
  const s = { ...state, active: defaultFocus, pauseUntil: at + 3600000 };
  assert.equal(blocked(s, at), true);
  assert.equal(nextOpening(s, at), s.pauseUntil);
  assert.equal(blocked(s, s.pauseUntil), false);
});
