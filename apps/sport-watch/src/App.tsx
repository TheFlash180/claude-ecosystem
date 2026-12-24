import { lazy, Suspense, useCallback, useEffect, useRef, useState, CSSProperties, type ReactNode } from "react";
import { AlertTriangle, Bell } from "lucide-react";
import { staleSources, staleMessage, useNow, useRetry, type Source } from "@ecosystem/shared";
import { savedAtLabel } from "./lib/eventsCache";
import { DEFAULT_CATEGORIES, matchTitle, S, toCatMap, type Category, type CatMap, type SportEvent, type SportKey } from "./lib/config";
import { cachedEvents, fetchEvents, type RegistryData } from "./lib/events";
import { arrange, awaitedSeason } from "./lib/list";
import { clock } from "./lib/time";
import { leadLabel } from "./lib/reminders";
import { loadIdSet, saveIdSet } from "./lib/storage";
import { useBells } from "./lib/useBells";
import { CALENDAR_FEED_URL, downloadEventIcs } from "./lib/ics";
import { HeroCard } from "./components/HeroCard";
import { EventRow } from "./components/EventRow";
import { RemindersModal } from "./components/RemindersModal";

// Owners only — keep admin code out of the normal bundle.
const AdminPage = lazy(() => import("./components/AdminPage"));

const ALERTED_KEY = "sa-sport-watch:alerted";
const PAST_LIMIT = 5; // played events shown before "Show all"
/** Coming back sooner than this has nothing new to read. */
const REREAD_MS = 60_000;

/** Amber, not red: a stale feed is a "check this" not a breakage. Matches the
 *  conditional-note colour on the cards. */
const WARN = "#C08A3E";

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
    if (!notified.has(ev.id) || !ev.date || ev.timeTBC || alerted.has(ev.id)) continue;
    const diff = ev.date.getTime() - Date.now();
    if (diff > 0 && diff <= 3600000) {
      const mins = Math.max(1, Math.round(diff / 60000));
      await fireNotification(
        matchTitle({ ...ev, homeFlag: "", awayFlag: "" }),
        `Starts in ${mins} min · ${clock(ev.date)}${ev.venue ? ` · ${ev.venue}` : ""}`,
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

function Heading({ children }: { children: ReactNode }) {
  return <h2 style={{ fontFamily: S.body, fontSize: 14, fontWeight: 600, color: S.sub, margin: "20px 0 8px" }}>{children}</h2>;
}

/** Amber lines: something to know, not a breakage. */
function Warning({ children }: { children: ReactNode }) {
  return (
    <div role="status" style={{
      display: "flex", gap: 9, alignItems: "flex-start",
      background: `${WARN}12`, border: `1px solid ${WARN}44`,
      borderRadius: 12, padding: "11px 12px", marginBottom: 12,
      fontFamily: S.body, fontSize: 13, color: S.sub, lineHeight: 1.5,
    }}>
      <AlertTriangle size={15} strokeWidth={2.2} color={WARN} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>{children}</span>
    </div>
  );
}

const strong = { color: S.text };
const footLink = { color: S.sub, display: "inline-block", padding: "8px 0" };

export default function App() {
  const route = useHashRoute();
  const [filter, setFilter] = useState<"all" | SportKey>("all");
  const [events, setEvents] = useState<SportEvent[]>([]);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [cats, setCats] = useState<CatMap>(() => toCatMap(DEFAULT_CATEGORIES));
  const [loading, setLoading] = useState(true);
  const [showReminders, setShowReminders] = useState(false);
  const [showAllPast, setShowAllPast] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  // null while the first load runs; then whether the newest read worked, with
  // when the list on screen was loaded if it did not.
  const [fresh, setFresh] = useState<boolean | null>(null);
  const [cachedAt, setCachedAt] = useState<string | undefined>();

  const showing = useRef(false);
  const show = useCallback((data: RegistryData) => {
    showing.current = true;
    setEvents(data.events);
    setCategories(data.categories);
    setCats(data.cats);
    setSources(data.sources);
    setFresh(data.fromDb);
    setCachedAt(data.cachedAt);
    setLoading(false);
  }, []);

  const reading = useRef(false);
  const readAgain = useRef(false);
  const readAt = useRef(0);
  /** `changed`: something was just edited, so a read under way may predate it. */
  const loadEvents = useCallback(async (changed = false) => {
    if (reading.current) { readAgain.current ||= changed; return; }
    reading.current = true;
    readAt.current = Date.now();
    // A slow answer is still waited for, with the last list up meanwhile.
    const slow = setTimeout(() => {
      const cached = cachedEvents();
      if (!showing.current && cached.cachedAt) show(cached);
    }, 5000);
    const data = await fetchEvents();
    clearTimeout(slow);
    reading.current = false;
    if (data.fromDb || !showing.current) show(data);
    // The list on screen is still the last good one; now it says so.
    else { setFresh(false); setCachedAt(data.cachedAt); }
    if (readAgain.current) { readAgain.current = false; void loadEvents(); }
  }, [show]);
  useRetry(fresh === false, () => void loadEvents());

  useEffect(() => { void loadEvents(); }, [loadEvents]);

  // Left open, it used to go on showing the fixtures it had read on opening.
  const now = useNow(30_000, cameBack => {
    if (cameBack && Date.now() - readAt.current > REREAD_MS) void loadEvents();
  });

  const { bells, leadOf, failed: bellsFailed, toggle, setLead, allowed } = useBells(events, cats, fresh === true);

  // In-app pre-start alerts, checked now and every minute.
  useEffect(() => {
    if (events.length === 0) return;
    void checkReminders(events, bells);
    const t = setInterval(() => void checkReminders(events, bells), 60000);
    return () => clearInterval(t);
  }, [events, bells]);

  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const showToast = (msg: string, ms = 2500) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  };

  const toggleBell = async (ev: SportEvent) => {
    const { on, result } = await toggle(ev.id);
    if (on && !allowed()) showToast("Allow notifications to get this reminder", 4000);
    else if (result === "failed") {
      showToast(on
        ? "Not set yet: no answer from the server. It keeps trying."
        : "Not removed yet: no answer from the server. It keeps trying.", 5000);
    } else if (!on) showToast("Reminder removed");
    else if (ev.timeTBC) showToast("Reminder set. It waits for the start time.", 4000);
    else showToast(`Reminder set, ${leadLabel(leadOf(ev.id))}`);
  };

  const changeLead = async (ev: SportEvent, minutes: number) => {
    const result = await setLead(ev.id, minutes);
    if (result === "failed") showToast("Not changed yet: no answer from the server. It keeps trying.", 5000);
    else if (result === "set") showToast(`Reminder moved to ${leadLabel(minutes)}`);
  };

  const handleCalendar = (ev: SportEvent) => {
    if (downloadEventIcs(ev, cats)) showToast("Open the file to save it to your calendar");
  };

  const stale = staleSources(sources, now);
  // Not while the F1 feed itself is failing: then "not out yet" is a guess.
  const season = fresh && !stale.some(s => s.key.startsWith("f1")) ? awaitedSeason(events, cats, now) : null;

  // Only sports with something on the page get a button.
  const all = arrange(events, cats, now);
  const on = new Set([
    ...(all.next ? [all.next] : []), ...all.months.flatMap(m => m.events), ...all.undated, ...all.played,
  ].map(e => e.sport));
  if (season) on.add("f1");
  const filterCats = categories.filter(c => on.has(c.key));
  const picked = on.has(filter) ? filter : "all";
  const page = picked === "all" ? all : arrange(events.filter(e => e.sport === picked), cats, now);
  const awaited = picked === "all" || picked === "f1" ? season : null;

  const belled = events.filter(e => bells.has(e.id));
  const row = (e: SportEvent) => (
    <EventRow key={e.id} event={e} cats={cats} now={now} notified={bells.has(e.id)}
      onToggle={ev => void toggleBell(ev)} onCalendar={handleCalendar} />
  );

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
    <div role="status" style={{
      position: "fixed", top: "calc(14px + env(safe-area-inset-top))", left: "50%",
      transform: "translateX(-50%)", zIndex: 999,
      background: "#141E15", border: "1px solid #3AA864",
      color: S.text, padding: "11px 20px", borderRadius: 24,
      fontSize: 13.5, fontWeight: 500,
      boxShadow: "0 4px 24px rgba(0,0,0,0.6)",
      width: "max-content", maxWidth: "calc(100vw - 32px)", textAlign: "center", pointerEvents: "none",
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
            onChanged={() => void loadEvents(true)} onToast={showToast} />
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
          events={belled}
          cats={cats}
          canPush={allowed()}
          leadFor={leadOf}
          onLeadChange={(ev, minutes) => void changeLead(ev, minutes)}
          onRemove={id => { const ev = events.find(e => e.id === id); if (ev) void toggleBell(ev); }}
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
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 36 }}>
          <h1 style={{ fontFamily: S.display, fontSize: 22, fontWeight: 700, color: S.text, letterSpacing: "-0.01em", margin: 0 }}>
            Ultimate Sport Watch
          </h1>
          {belled.length > 0 && (
            <button
              onClick={() => setShowReminders(true)}
              aria-label={`Show ${belled.length} reminder${belled.length > 1 ? "s" : ""}`}
              style={{
                background: "#061B0E", border: "1px solid #3AA86450",
                borderRadius: 20, padding: "9px 14px", cursor: "pointer", flexShrink: 0,
                fontFamily: S.body, fontSize: 13, color: "#3AA864", fontWeight: 600,
                display: "inline-flex", alignItems: "center", gap: 5,
              }}>
              <Bell size={14} strokeWidth={2.2} /> {belled.length}
            </button>
          )}
        </div>

        {/* From the categories table; one sport on its own needs no choice. */}
        {filterCats.length > 1 && (
          <div style={{ display: "flex", gap: 7, marginTop: 12, overflowX: "auto", paddingBottom: 2 }}>
            {[{ key: "all", label: "All", icon: "", color: S.text, bg: "#141E15" }, ...filterCats].map(f => {
              const chosen = picked === f.key;
              return (
                <button key={f.key} onClick={() => setFilter(f.key)} aria-pressed={chosen} style={{
                  padding: "9px 15px", borderRadius: 20,
                  whiteSpace: "nowrap", cursor: "pointer",
                  fontFamily: S.body, fontSize: 13, fontWeight: 500,
                  border: `1px solid ${chosen ? f.color : S.border}`,
                  background: chosen ? f.bg : "transparent",
                  color: chosen ? f.color : S.sub,
                }}>
                  {f.icon ? `${f.icon} ${f.label}` : f.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Body */}
      <div style={{ padding: "14px 14px 48px" }}>
        {/* Fixtures are auto-synced, so a feed that has stopped answering has
            to say so — silence is indistinguishable from "nothing changed",
            and the times on these cards would quietly go stale. */}
        {stale.length > 0 && (
          <Warning>
            <strong style={strong}>{staleMessage(stale)}</strong>{" "}
            Kick-off times may have moved since these were last checked.
          </Warning>
        )}
        {fresh === false && (
          <Warning>
            <strong style={strong}>Couldn't reach the fixture list.</strong>{" "}
            {cachedAt
              ? `Showing what this phone loaded on ${savedAtLabel(cachedAt)}; times may have moved since.`
              : "It keeps trying by itself."}
          </Warning>
        )}
        {fresh && bellsFailed && (
          <Warning>
            <strong style={strong}>Your reminders haven't all reached the server.</strong>{" "}
            It keeps trying while this is open.
          </Warning>
        )}

        {loading ? (
          <div style={{ color: S.sub, fontSize: 13, textAlign: "center", padding: 40 }}>
            Loading fixtures…
          </div>
        ) : (
          <>
            {page.next
              ? <HeroCard event={page.next} cats={cats} now={now} notified={bells.has(page.next.id)}
                  onToggle={ev => void toggleBell(ev)} onCalendar={handleCalendar} />
              // Not for a list that could not be read.
              : !awaited && page.undated.length === 0 && (fresh || events.length > 0) && (
                <div style={{
                  borderRadius: 16, background: S.surface, padding: "20px 18px", color: S.sub, fontSize: 13,
                }}>
                  No upcoming events on the calendar.
                </div>
              )}

            {page.months.map(m => <section key={m.title}><Heading>{m.title}</Heading>{m.events.map(row)}</section>)}
            {page.undated.length > 0 && <section><Heading>No date yet</Heading>{page.undated.map(row)}</section>}

            {awaited && (
              <div style={{
                border: `1px dashed ${S.border}`, borderRadius: 12, padding: "12px 14px", marginTop: 14,
                fontSize: 13, color: S.sub, lineHeight: 1.5,
              }}>
                🏎️ The {awaited} F1 calendar isn't out yet. The races appear here by themselves once it is.
              </div>
            )}

            {page.played.length > 0 && (
              <section>
                <Heading>Played in the last month</Heading>
                {(showAllPast ? page.played : page.played.slice(0, PAST_LIMIT)).map(row)}
                {page.played.length > PAST_LIMIT && (
                  <button
                    onClick={() => setShowAllPast(v => !v)}
                    style={{
                      width: "100%", padding: "12px 0", marginTop: 2,
                      background: "transparent", border: `1px dashed ${S.border}`,
                      borderRadius: 10, cursor: "pointer",
                      fontFamily: S.body, fontSize: 13, color: S.sub,
                    }}>
                    {showAllPast ? "Show fewer" : `Show all ${page.played.length}`}
                  </button>
                )}
              </section>
            )}
          </>
        )}

        {/* Installed PWAs have no address bar, so the owner page needs a link. */}
        <div style={{
          marginTop: 26, paddingTop: 12, borderTop: `1px solid ${S.border}`,
          fontSize: 12.5, color: S.muted, lineHeight: 1.6,
        }}>
          <div>Times are South African. Springbok and F1 fixtures update themselves every morning.</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0 20px", marginTop: 4 }}>
            <a href={CALENDAR_FEED_URL} style={footLink}>All fixtures in my calendar</a>
            <a href="#/admin" style={footLink}>Owner page</a>
          </div>
        </div>
      </div>
    </div>
  );
}
