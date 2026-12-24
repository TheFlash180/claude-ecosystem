import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, CSSProperties } from "react";
import { AlertTriangle, Bell, CalendarDays, Settings } from "lucide-react";
import { staleSources, staleMessage, useRetry, type Source } from "@ecosystem/shared";
import { savedAtLabel } from "./lib/eventsCache";
import { catOf, DEFAULT_CATEGORIES, matchTitle, S, toCatMap, type Category, type CatMap, type SportEvent, type SportKey } from "./lib/config";
import { cachedEvents, fetchEvents, sortEvents, type RegistryData } from "./lib/events";
import { fmtTime, getCountdown, isPast, isLive } from "./lib/time";
import { pruneToExisting } from "./lib/reminders";
import { loadIdSet, saveIdSet, loadLeads, saveLead } from "./lib/storage";
import {
  DEFAULT_LEAD_MINUTES,
  registerPush,
  removeReminder,
  setReminder,
  syncAllReminders,
} from "./lib/push";
import { CALENDAR_FEED_URL, downloadEventIcs } from "./lib/ics";
import { HeroCard } from "./components/HeroCard";
import { EventCard } from "./components/EventCard";
import { RemindersModal } from "./components/RemindersModal";

// Owners only — keep admin code out of the normal bundle.
const AdminPage = lazy(() => import("./components/AdminPage"));

const STORAGE_KEY = "sa-sport-watch:notified";
const ALERTED_KEY = "sa-sport-watch:alerted";
const PAST_LIMIT = 5; // played events shown before "Show all"

const loadNotified = () => loadIdSet(STORAGE_KEY);

/** Amber, not red: a stale feed is a "check this" not a breakage. Matches the
 *  conditional-note colour on the cards. */
const WARN = "#C08A3E";
const saveNotified = (s: Set<string>) => saveIdSet(STORAGE_KEY, s);

// Android Chrome PWAs must show notifications through the service worker —
// `new Notification()` throws there. Try SW first, then the constructor.
async function fireNotification(title: string, body: string): Promise<boolean> {
  if (!("Notification" in window) || Notification.permission !== "granted") return false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      // badge must be the transparent white-glyph PNG — see public/push-sw.js.
      await reg.showNotification(title, { body, icon: "pwa-192.png", badge: "badge-96.png" });
      return true;
    }
  } catch { /* fall through */ }
  try {
    new Notification(title, { body });
    return true;
  } catch {
    return false;
  }
}

// Fire a one-time in-app alert for any belled event starting within the next
// hour. (Fallback for the foreground app — real pushes with per-reminder lead
// times are handled server-side by the send-sport-reminders edge function.)
async function checkReminders(events: SportEvent[], notified: Set<string>) {
  const alerted = loadIdSet(ALERTED_KEY);
  let changed = false;
  for (const ev of events) {
    if (!notified.has(ev.id) || !ev.date || alerted.has(ev.id)) continue;
    const diff = ev.date.getTime() - Date.now();
    if (diff > 0 && diff <= 3600000) {
      const mins = Math.max(1, Math.round(diff / 60000));
      await fireNotification(
        matchTitle({ ...ev, homeFlag: "", awayFlag: "" }),
        `Starts in ${mins} min · ${fmtTime(ev.date)}${ev.venue ? ` · ${ev.venue}` : ""}`,
      );
      alerted.add(ev.id);
      changed = true;
    }
  }
  if (changed) saveIdSet(ALERTED_KEY, alerted);
}

function useHashRoute(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

function SectionLabel({ text }: { text: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "16px 0 10px" }}>
      <div style={{ flex: 1, height: 1, background: S.border }} />
      <span style={{
        fontFamily: S.body, fontSize: 10, fontWeight: 700,
        letterSpacing: "0.18em", textTransform: "uppercase", color: S.muted,
      }}>
        {text}
      </span>
      <div style={{ flex: 1, height: 1, background: S.border }} />
    </div>
  );
}

export default function App() {
  const route = useHashRoute();
  const [filter, setFilter] = useState<"all" | SportKey>("all");
  const [events, setEvents] = useState<SportEvent[]>([]);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [cats, setCats] = useState<CatMap>(() => toCatMap(DEFAULT_CATEGORIES));
  const [loading, setLoading] = useState(true);
  const [notified, setNotified] = useState<Set<string>>(loadNotified);
  const [leads, setLeads] = useState<Record<string, number>>(loadLeads);
  const [showReminders, setShowReminders] = useState(false);
  const [showAllPast, setShowAllPast] = useState(false);
  const [, tick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  // null while the first load runs; then fresh (true) or the cached/empty
  // fallback (false), with when the cached list was loaded.
  const [fresh, setFresh] = useState<boolean | null>(null);
  const [cachedAt, setCachedAt] = useState<string | undefined>();
  const pushReady = useRef(false);

  const leadFor = useCallback(
    (id: string) => leads[id] ?? DEFAULT_LEAD_MINUTES,
    [leads],
  );

  const stale = useMemo(() => staleSources(sources), [sources]);

  const showing = useRef(false);
  const show = useCallback((data: RegistryData) => {
    showing.current = true;
    setEvents(sortEvents(data.events));
    setCategories(data.categories);
    setCats(data.cats);
    setSources(data.sources);
    setFresh(data.fromDb);
    setCachedAt(data.cachedAt);
    setLoading(false);
  }, []);

  const loadEvents = useCallback(async () => {
    // A slow answer is still waited for, with the last list up meanwhile.
    const slow = setTimeout(() => {
      const cached = cachedEvents();
      if (!showing.current && cached.cachedAt) show(cached);
    }, 5000);
    const data = await fetchEvents();
    clearTimeout(slow);
    // A retry that fails says nothing new.
    setFresh(was => (was === true && !data.fromDb ? was : data.fromDb));
    if (data.fromDb || !showing.current) show(data);
  }, [show]);
  useRetry(fresh === false, () => void loadEvents());

  useEffect(() => { void loadEvents(); }, [loadEvents]);

  // Once real events are in: prune bells whose event no longer exists OR has
  // already finished (the header count must reflect only upcoming reminders,
  // and a played fixture's bell should clear itself), then bring the server's
  // push reminders in line with this device.
  //
  // Only against a fresh load. Pruning is decided from absence, and a list
  // that failed to load is absent everywhere: the old bundled fallback had
  // different ids, so one failed read (a weak signal can fail one request and
  // not the next) cleared every bell and then deleted them from the server. A
  // cached list can be just as wrong the other way, missing a fixture added
  // since, so it does not prune either.
  useEffect(() => {
    if (events.length === 0 || !fresh) return;
    const done = (e: SportEvent) =>
      !e.dateTBC && isPast(e.date) && !isLive(e.date, catOf(cats, e.sport).liveMinutes * 60000);
    const valid = new Set(events.filter(e => !done(e)).map(e => e.id));
    setNotified(prev => {
      const pruned = pruneToExisting(prev, valid);
      if (pruned.size !== prev.size) saveNotified(pruned);
      (async () => {
        // Only auto-register when permission is already granted: calling
        // pushManager.subscribe() without a user gesture gets auto-denied
        // by Chrome, which permanently blocks the bell from ever prompting.
        const granted = 'Notification' in window && Notification.permission === 'granted';
        if (granted && !pushReady.current) pushReady.current = await registerPush();
        if (pushReady.current) await syncAllReminders(events, pruned, leadFor);
      })();
      return pruned;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, fresh]);

  // Re-render every second for the countdown.
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // In-app pre-start alerts, checked now and every minute.
  useEffect(() => {
    if (events.length === 0) return;
    void checkReminders(events, notified);
    const t = setInterval(() => void checkReminders(events, notified), 60000);
    return () => clearInterval(t);
  }, [events, notified]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const toggleNotify = async (id: string) => {
    const wasOn = notified.has(id);
    const ev = events.find(e => e.id === id);

    if (!wasOn) {
      let granted = false;
      try {
        if ("Notification" in window) {
          if (Notification.permission !== "granted") {
            await Notification.requestPermission();
          }
          granted = Notification.permission === "granted";
        }
      } catch { /* notifications unsupported */ }

      if (granted && !pushReady.current) {
        pushReady.current = await registerPush();
      }
      if (pushReady.current && ev) {
        void setReminder(ev, leadFor(id));
      }
      showToast(granted
        ? "Reminder set — you'll get a push before it starts"
        : "Saved — allow notifications for push alerts");
    } else {
      void removeReminder(id);
      showToast("Reminder removed");
    }

    setNotified(prev => {
      const next = new Set(prev);
      if (wasOn) next.delete(id);
      else next.add(id);
      saveNotified(next);
      return next;
    });
  };

  const changeLead = (ev: SportEvent, minutes: number) => {
    saveLead(ev.id, minutes);
    setLeads(prev => ({ ...prev, [ev.id]: minutes }));
    void setReminder(ev, minutes);
    showToast(`Push moves to ${minutes >= 1440 ? "1 day" : minutes >= 60 ? `${minutes / 60}h` : `${minutes} min`} before`);
  };

  const handleCalendar = (ev: SportEvent) => {
    if (downloadEventIcs(ev, cats)) showToast("Added — open the file to save it to your calendar");
  };

  // Keep the "played" list tidy: only fixtures that finished within the last
  // month. Older ones (incl. past F1 rounds the daily sync keeps re-adding for
  // the season) just drop off the UI rather than cluttering "Show all".
  const PLAYED_WINDOW_MS = 31 * 86400000;
  const playedCutoff = Date.now() - PLAYED_WINDOW_MS;

  const liveMsOf = (e: SportEvent) => catOf(cats, e.sport).liveMinutes * 60000;
  const visible  = events.filter(e => filter === "all" || e.sport === filter);
  const past     = visible.filter(e =>
    e.date && isPast(e.date) && !isLive(e.date, liveMsOf(e)) && !e.dateTBC
    && e.date.getTime() >= playedCutoff);
  const recentPast = [...past].reverse(); // newest first
  const upcoming = visible.filter(e => !isPast(e.date) || isLive(e.date, liveMsOf(e)) || e.dateTBC);
  const nextUp   = upcoming.find(e => e.date && !e.dateTBC);
  const cd       = nextUp ? getCountdown(nextUp.date) : null;
  const bellCount = notified.size;
  const belledEvents = useMemo(
    () => events.filter(e => notified.has(e.id)),
    [events, notified],
  );

  // Filter pills come from the (dynamic) category list; only categories that
  // actually have events get a pill.
  const usedKeys = useMemo(() => new Set(events.map(e => e.sport)), [events]);
  const filterCats = categories.filter(c => usedKeys.has(c.key));

  const chrome = (
    <style>{`
      * { box-sizing: border-box; }
      body { margin: 0; background: ${S.bg}; }
      button:focus-visible { outline: 2px solid #3AA864; outline-offset: 2px; }
      ::-webkit-scrollbar { height: 0; }
      @keyframes sw-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
    `}</style>
  );

  const toastEl = toast && (
    <div style={{
      position: "fixed", top: "calc(14px + env(safe-area-inset-top))", left: "50%",
      transform: "translateX(-50%)", zIndex: 999,
      background: "#141E15", border: "1px solid #3AA864",
      color: S.text, padding: "11px 20px", borderRadius: 24,
      fontSize: 13.5, fontWeight: 500,
      boxShadow: "0 4px 24px rgba(0,0,0,0.6)",
      whiteSpace: "nowrap", pointerEvents: "none",
    } as CSSProperties}>
      {toast}
    </div>
  );

  if (route.startsWith("#/admin")) {
    return (
      <div style={{ background: S.bg, minHeight: "100vh", fontFamily: S.body }}>
        {chrome}
        {toastEl}
        <Suspense fallback={<div style={{ color: S.sub, padding: 40, textAlign: "center" }}>Opening owner page…</div>}>
          <AdminPage events={events} categories={categories} cats={cats}
            onChanged={() => void loadEvents()} onToast={showToast} />
        </Suspense>
      </div>
    );
  }

  return (
    <div style={{ background: S.bg, minHeight: "100vh", fontFamily: S.body, maxWidth: 480, margin: "0 auto" }}>
      {chrome}
      {toastEl}

      {/* Reminders popup */}
      {showReminders && (
        <RemindersModal
          events={belledEvents}
          cats={cats}
          leadFor={leadFor}
          onLeadChange={changeLead}
          onRemove={id => void toggleNotify(id)}
          onClose={() => setShowReminders(false)}
        />
      )}

      {/* Sticky header */}
      <div style={{
        padding: "calc(18px + env(safe-area-inset-top)) 16px 12px",
        borderBottom: `1px solid ${S.border}`,
        position: "sticky", top: 0, zIndex: 10,
        background: `${S.bg}F2`,
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{
              fontFamily: S.display, fontSize: 22, fontWeight: 700,
              color: S.text, letterSpacing: "-0.01em",
            }}>
              Ultimate Sport Watch
            </div>
            <div style={{ fontSize: 11.5, color: S.muted, marginTop: 2 }}>
              {filterCats.map(c => c.label).join(" · ") || "2026"}
            </div>
          </div>

          <div style={{ display: "flex", gap: 7, alignItems: "center", flexShrink: 0 }}>
            {bellCount > 0 && (
              <button
                onClick={() => setShowReminders(true)}
                aria-label={`Show ${bellCount} reminder${bellCount > 1 ? "s" : ""}`}
                style={{
                  background: "#061B0E", border: "1px solid #3AA86450",
                  borderRadius: 20, padding: "7px 13px", cursor: "pointer",
                  fontFamily: S.body, fontSize: 13, color: "#3AA864",
                  fontWeight: 600,
                  display: "inline-flex", alignItems: "center", gap: 5,
                }}>
                <Bell size={14} strokeWidth={2.2} /> {bellCount}
              </button>
            )}
            {/* Installed PWAs have no address bar — this is the way in. */}
            <button
              onClick={() => { window.location.hash = "#/admin"; }}
              aria-label="Owner page"
              title="Owner page"
              style={{
                background: "transparent", border: `1px solid ${S.border}`,
                borderRadius: 20, padding: "7px 11px", cursor: "pointer",
                lineHeight: 1, color: S.muted,
                display: "inline-flex", alignItems: "center",
              }}>
              <Settings size={15} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Filter pills — dynamic, from the categories table */}
        <div style={{ display: "flex", gap: 7, marginTop: 12, overflowX: "auto", paddingBottom: 2 }}>
          {[{ key: "all" as const, label: "All", icon: "", color: null as string | null, bg: null as string | null },
            ...filterCats.map(c => ({ key: c.key as SportKey, label: c.label, icon: c.icon, color: c.color as string | null, bg: c.bg as string | null }))]
            .map(f => {
              const on = filter === f.key;
              return (
                <button key={f.key} onClick={() => setFilter(f.key)} style={{
                  padding: "8px 15px", borderRadius: 20,
                  whiteSpace: "nowrap", cursor: "pointer",
                  fontFamily: S.body, fontSize: 13, fontWeight: 500,
                  border: `1px solid ${on ? (f.color || S.text) : S.border}`,
                  background: on ? (f.bg || "#141E15") : "transparent",
                  color: on ? (f.color || S.text) : S.sub,
                  transition: "all 0.1s",
                }}>
                  {f.icon ? `${f.icon} ${f.label}` : f.label}
                </button>
              );
            })}
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: "14px 14px 48px" }}>
        {/* Fixtures are auto-synced, so a feed that has stopped answering has
            to say so — silence is indistinguishable from "nothing changed",
            and the times on these cards would quietly go stale. */}
        {stale.length > 0 && (
          <div style={{
            display: "flex", gap: 9, alignItems: "flex-start",
            background: `${WARN}12`, border: `1px solid ${WARN}44`,
            borderRadius: 12, padding: "11px 12px", marginBottom: 12,
            fontFamily: S.body, fontSize: 12, color: S.sub, lineHeight: 1.5,
          }}>
            <AlertTriangle size={15} strokeWidth={2.2} color={WARN}
                           style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong style={{ color: S.text }}>{staleMessage(stale)}</strong>{" "}
              Kick-off times may have moved since these were last checked.
            </span>
          </div>
        )}

        {fresh === false && (
          <div style={{
            display: "flex", gap: 9, alignItems: "flex-start",
            background: `${WARN}12`, border: `1px solid ${WARN}44`,
            borderRadius: 12, padding: "11px 12px", marginBottom: 12,
            fontFamily: S.body, fontSize: 12, color: S.sub, lineHeight: 1.5,
          }}>
            <AlertTriangle size={15} strokeWidth={2.2} color={WARN}
                           style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong style={{ color: S.text }}>Couldn't reach the fixture list.</strong>{" "}
              {cachedAt
                ? `Showing what this phone loaded on ${savedAtLabel(cachedAt)}; times may have moved since.`
                : "It keeps trying by itself."}
            </span>
          </div>
        )}

        {loading ? (
          <div style={{ color: S.sub, fontSize: 13, textAlign: "center", padding: 40 }}>
            Loading fixtures…
          </div>
        ) : (
          <>
            {/* Hero countdown. "No upcoming events" is not for a list that
                could not be read. */}
            {(fresh || events.length > 0) && <HeroCard event={nextUp} cats={cats} countdown={cd} />}

            {/* Upcoming events */}
            {upcoming.length > 0 && (
              <>
                <SectionLabel text="Upcoming" />
                {upcoming.map(e => (
                  <EventCard key={e.id} event={e} cats={cats}
                    notified={notified.has(e.id)}
                    onToggle={id => void toggleNotify(id)}
                    onCalendar={handleCalendar} />
                ))}
              </>
            )}

            {/* Past events — newest first, capped at 5 unless expanded */}
            {recentPast.length > 0 && (
              <>
                <SectionLabel text={showAllPast ? "Played" : "Recently played"} />
                {(showAllPast ? recentPast : recentPast.slice(0, PAST_LIMIT)).map(e => (
                  <EventCard key={e.id} event={e} cats={cats}
                    notified={notified.has(e.id)}
                    onToggle={id => void toggleNotify(id)}
                    onCalendar={handleCalendar} />
                ))}
                {recentPast.length > PAST_LIMIT && (
                  <button
                    onClick={() => setShowAllPast(v => !v)}
                    style={{
                      width: "100%", padding: "11px 0", marginTop: 2,
                      background: "transparent", border: `1px dashed ${S.border}`,
                      borderRadius: 10, cursor: "pointer",
                      fontFamily: S.body, fontSize: 12.5, color: S.sub,
                    }}>
                    {showAllPast
                      ? "Show fewer"
                      : `Show all ${recentPast.length} played`}
                  </button>
                )}
              </>
            )}
          </>
        )}

        {/* Footer */}
        <div style={{
          marginTop: 26, paddingTop: 14, borderTop: `1px solid ${S.border}`,
          fontFamily: S.body, fontSize: 11, color: S.muted, lineHeight: 1.8,
        }}>
          Times in SAST. Springbok and F1 fixtures & results refresh daily from
          the official calendars; everything else is editable on the{" "}
          <a href="#/admin" style={{ color: S.sub }}>owner page</a>.
          <br />
          <CalendarDays size={12} strokeWidth={2} style={{ verticalAlign: "-2px", marginRight: 4 }} />
          <a href={CALENDAR_FEED_URL} style={{ color: S.sub }}>
            Subscribe to the calendar feed
          </a>{" "}
          to see every fixture in your own calendar app.
        </div>
      </div>
    </div>
  );
}
