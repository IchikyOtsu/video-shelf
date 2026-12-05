"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AccountSettings } from "../components/account-settings";
import { request } from "@/lib/client";
import {
  blocked,
  days,
  defaultFocus,
  validZone,
  effective,
  localClock,
  nextOpening,
  openRanges,
  shiftDay,
  type Delivery,
  type Focus,
  type FocusState,
  type Rule,
} from "@/lib/focus";

type Snapshot = {
  focus: FocusState;
  delivery: Delivery;
  revision: number;
  serverNow: number;
};
function Zone({
  value,
  change,
}: {
  value: string;
  change: (v: string) => void;
}) {
  return (
    <label>
      Fuseau horaire{" "}
      <input
        required
        list="schedule-zones"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
function RuleEditor({
  rule,
  update,
  remove,
}: {
  rule: Rule;
  update: (r: Rule) => void;
  remove: () => void;
}) {
  const patch = (p: Partial<Rule>) => update({ ...rule, ...p });
  return (
    <fieldset>
      <legend>{rule.from ? "Exception datée" : "Créneau hebdomadaire"}</legend>
      <div className="schedule-row">
        <select
          aria-label="Accès du créneau"
          value={String(rule.allow)}
          onChange={(e) => patch({ allow: e.target.value === "true" })}
        >
          <option value="true">Ouvrir Shelf</option>
          <option value="false">Bloquer Shelf</option>
        </select>
        <label>
          De{" "}
          <input
            required
            type="time"
            value={rule.start}
            onChange={(e) => patch({ start: e.target.value })}
          />
        </label>
        <label>
          à{" "}
          <input
            required
            type="time"
            value={rule.end}
            onChange={(e) => patch({ end: e.target.value })}
          />
        </label>
      </div>
      <div className="schedule-row">
        {days.map((label, i) => (
          <label key={label}>
            <input
              type="checkbox"
              checked={rule.days.includes(i)}
              onChange={(e) =>
                patch({
                  days: e.target.checked
                    ? [...rule.days, i]
                    : rule.days.filter((d) => d !== i),
                })
              }
            />{" "}
            {label}
          </label>
        ))}
      </div>
      {rule.from && (
        <div className="schedule-row">
          <label>
            Du{" "}
            <input
              required
              type="date"
              value={rule.from}
              onChange={(e) => patch({ from: e.target.value || rule.from })}
            />
          </label>
          <label>
            au{" "}
            <input
              required
              type="date"
              min={rule.from}
              value={rule.to}
              onChange={(e) => patch({ to: e.target.value })}
            />
          </label>
        </div>
      )}
      <button className="outline-button" type="button" onClick={remove}>
        Retirer ce créneau
      </button>
    </fieldset>
  );
}
export default function FocusPage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [focus, setFocus] = useState<Focus>(defaultFocus);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [account, setAccount] = useState(false),
    [edit, setEdit] = useState(false);
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0),
    [preview, setPreview] = useState("");
  useEffect(() => {
    let live = true;
    request("/api/account/schedule")
      .then((s: Snapshot) => {
        if (!live) return;
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const f = s.focus.pending ?? s.focus.active;
        setFocus(s.revision ? f : { ...f, zone });
        setDelivery(s.revision ? s.delivery : { ...s.delivery, zone });
        setNow(s.serverNow);
        setSnapshot(s);
        setEdit(!blocked(s.focus, s.serverNow));
        setPreview(localClock(s.revision ? f.zone : zone, s.serverNow).date);
      })
      .catch((e) => {
        if (live) setMessage(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!snapshot) return;
    const received = performance.now();
    const tick = () =>
      setNow(snapshot.serverNow + performance.now() - received);
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [snapshot]);
  const locked = !!snapshot && blocked(snapshot.focus, now);
  const minute = Math.floor(now / 60000) * 60000;
  const opening = useMemo(
    () =>
      snapshot && locked
        ? nextOpening(snapshot.focus, Math.max(minute, snapshot.serverNow))
        : null,
    [snapshot, locked, minute],
  );
  const zone = snapshot ? effective(snapshot.focus, now).zone : "UTC";
  const display = (timestamp: number) =>
    new Date(timestamp).toLocaleString("fr-BE", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: zone,
    }) +
    " (" +
    zone +
    ")";
  const patch = (p: Partial<Focus>) => setFocus((f) => ({ ...f, ...p }));
  async function save(value: Focus, pauseHour = false) {
    if (!snapshot || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const s: Snapshot = await request("/api/account/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          focus: value,
          delivery,
          pauseHour,
          revision: snapshot.revision,
        }),
      });
      setSnapshot(s);
      setNow(s.serverNow);
      setFocus(s.focus.pending ?? s.focus.active);
      const channel = new BroadcastChannel("shelf-schedule");
      channel.postMessage("changed");
      channel.close();
      setMessage(
        s.focus.pending
          ? "Modification en attente. L’horaire actuel reste en vigueur pendant le délai."
          : "Horaires enregistrés.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function add(dated: boolean) {
    if (!validZone(focus.zone)) {
      setMessage("Choisis un fuseau horaire valide.");
      return;
    }
    const clock = localClock(focus.zone, now);
    const rule: Rule = {
      days: dated ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4],
      from: dated ? clock.date : "",
      to: dated ? clock.date : "",
      allow: !focus.defaultAllow,
      start: "19:00",
      end: "22:00",
    };
    patch({ rules: [...focus.rules, rule] });
  }
  if (!snapshot || !delivery)
    return (
      <main className="schedule-page">
        <p>{message || "Chargement des horaires…"}</p>
        {message && (
          <button onClick={() => location.reload()}>Réessayer</button>
        )}
      </main>
    );
  const pending =
    snapshot.focus.pending && (snapshot.focus.appliesAt ?? 0) > now;
  return (
    <main className="schedule-page">
      <header>
        <h1>{locked ? "Shelf est en pause" : "Horaires de Shelf"}</h1>
        {locked && (
          <p>
            {opening
              ? "Prochaine ouverture le " + display(opening)
              : "Aucune ouverture prévue dans cet horaire."}
          </p>
        )}
        <div className="schedule-row">
          {!locked && (
            <Link className="outline-button" href="/" prefetch={false}>
              Bibliothèque
            </Link>
          )}
          {locked && (
            <button className="outline-button" onClick={() => setEdit(!edit)}>
              {edit ? "Fermer les horaires" : "Modifier les horaires"}
            </button>
          )}
          <button className="outline-button" onClick={() => setAccount(true)}>
            Réglages du compte
          </button>
        </div>
      </header>
      {pending && (
        <p className="reader-notice">
          Modification prévue le {display(snapshot.focus.appliesAt!)}.{" "}
          <button disabled={busy} onClick={() => save(snapshot.focus.active)}>
            Annuler la demande
          </button>
        </p>
      )}
      {edit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(focus);
          }}
        >
          <fieldset disabled={busy}>
            <legend>Accès au site</legend>
            <label>
              <input
                type="checkbox"
                checked={focus.enabled}
                onChange={(e) => patch({ enabled: e.target.checked })}
              />{" "}
              Activer les horaires de concentration
            </label>
            <Zone value={focus.zone} change={(zone) => patch({ zone })} />
            <label>
              En dehors des créneaux{" "}
              <select
                value={String(focus.defaultAllow)}
                onChange={(e) =>
                  patch({ defaultAllow: e.target.value === "true" })
                }
              >
                <option value="true">Site accessible</option>
                <option value="false">Site bloqué</option>
              </select>
            </label>
            <label>
              Délai pour assouplir ou supprimer les horaires (minutes){" "}
              <input
                required
                type="number"
                min="5"
                max="10080"
                value={focus.cooldown}
                onChange={(e) =>
                  patch({ cooldown: e.target.valueAsNumber || 0 })
                }
              />
            </label>
            <p>
              Les exceptions datées priment sur la semaine. À priorité égale, le
              blocage l’emporte. Deux heures identiques couvrent la journée
              entière.
            </p>
            {focus.rules.map((rule, i) => (
              <RuleEditor
                key={i}
                rule={rule}
                update={(r) =>
                  patch({ rules: focus.rules.map((v, j) => (i === j ? r : v)) })
                }
                remove={() =>
                  patch({ rules: focus.rules.filter((_, j) => i !== j) })
                }
              />
            ))}
            <div className="schedule-row">
              <button type="button" onClick={() => add(false)}>
                Ajouter un créneau
              </button>
              <button type="button" onClick={() => add(true)}>
                Ajouter une exception
              </button>
              <button
                type="button"
                onClick={() =>
                  save(snapshot.focus.pending ?? snapshot.focus.active, true)
                }
              >
                Bloquer maintenant pour 1 h
              </button>
            </div>
            <details open>
              <summary>Aperçu des périodes accessibles</summary>
              <label>
                À partir du{" "}
                <input
                  type="date"
                  value={preview}
                  onChange={(e) => setPreview(e.target.value)}
                />
              </label>
              {preview && (
                <dl>
                  {days.map((_, i) => {
                    const date = shiftDay(preview, i);
                    const ranges = openRanges(focus, date);
                    return (
                      <div key={date}>
                        <dt>
                          {new Date(date + "T12:00Z").toLocaleDateString(
                            "fr-BE",
                            {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                              timeZone: "UTC",
                            },
                          )}
                        </dt>
                        <dd>
                          {ranges
                            .map((r) => r.start + "–" + r.end)
                            .join(", ") || "Bloqué toute la journée"}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </details>
            <button
              type="button"
              disabled={!snapshot.focus.active.enabled && !pending}
              onClick={() => save({ ...focus, enabled: false, rules: [] })}
            >
              Supprimer les horaires de concentration
            </button>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Livraison du digest</legend>
            <label>
              <input
                type="checkbox"
                checked={delivery.scheduled}
                onChange={(e) =>
                  setDelivery({ ...delivery, scheduled: e.target.checked })
                }
              />{" "}
              Choisir les jours et heures de livraison
            </label>
            {delivery.scheduled && (
              <>
                <Zone
                  value={delivery.zone}
                  change={(zone) => setDelivery({ ...delivery, zone })}
                />
                {days.map((day, i) => (
                  <div className="schedule-row" key={day}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!delivery.times[i]}
                        onChange={(e) =>
                          setDelivery({
                            ...delivery,
                            times: delivery.times.map((t, j) =>
                              j === i ? (e.target.checked ? "19:00" : "") : t,
                            ),
                          })
                        }
                      />{" "}
                      {day}
                    </label>
                    {delivery.times[i] && (
                      <input
                        aria-label={"Heure de livraison " + day}
                        type="time"
                        value={delivery.times[i]}
                        onChange={(e) =>
                          setDelivery({
                            ...delivery,
                            times: delivery.times.map((t, j) =>
                              i === j ? e.target.value : t,
                            ),
                          })
                        }
                      />
                    )}
                  </div>
                ))}
              </>
            )}
            <label>
              <input
                type="checkbox"
                checked={delivery.hold}
                onChange={(e) =>
                  setDelivery({ ...delivery, hold: e.target.checked })
                }
              />{" "}
              Retenir les emails pendant les pauses
            </label>
            <p>
              Le prochain lot est préparé à la synchronisation de 08:00 UTC. Les
              jours sans envoi sont regroupés au prochain créneau.
            </p>
          </fieldset>
          <button className="dark-button" disabled={busy}>
            Enregistrer les horaires
          </button>
        </form>
      )}
      <p role="status">{message}</p>
      <datalist id="schedule-zones">
        {["UTC", ...Intl.supportedValuesOf("timeZone")].map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      {account && (
        <AccountSettings
          onClose={() => setAccount(false)}
          onSignOut={() => location.replace("/signin")}
        />
      )}
    </main>
  );
}
