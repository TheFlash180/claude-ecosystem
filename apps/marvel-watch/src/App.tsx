import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, CSSProperties } from "react";
import { AlertTriangle, Bell, Clapperboard, Settings, Tv, type LucideIcon } from "lucide-react";
import { LoadNotice, staleSources, staleMessage, useLoad, type Source } from "@ecosystem/shared";
import { M, type MediaType, type Title } from "./lib/config";
import { fetchSources, fetchTitles, groupTitles, remindersList } from "./lib/titles";
import { listReminders, registerPush, setReminders } from "./lib/push";
import { listWatched, setWatched } from "./lib/watched";
import { HeroCard } from "./components/HeroCard";
import { TitleCard } from "./components/TitleCard";
import { LeadPicker } from "./components/LeadPicker";
import { RemindersModal } from "./components/RemindersModal";
import { ConfirmWatched } from "./components/ConfirmWatched";

const AdminPage = lazy(() => import("./components/AdminPage"));

const EMPTY_LEADS = new Set<number>();
const NO_TITLES: Title[] = [];
const NO_SOURCES: Source[] = [];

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
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "20px 0 12px" }}>
      <span style={{
        fontFamily: M.display, fontSize: 19, letterSpacing: "0.06em",
        color: M.gold,
      }}>
        {text}
      </span>
      <div style={{ flex: 1, height: 1, background: `linear-gradient(90deg, ${M.border}, transparent)` }} />
    </div>
  );
}

export default function App() {
  const route = useHashRoute();
  const slate = useLoad("marvel-watch:slate", async () => {
    const [rows, health] = await Promise.all([fetchTitles(), fetchSources()]);
    return rows && { titles: rows, sources: health };
  });
  const titles = slate.data?.titles ?? NO_TITLES;
  const sources = slate.data?.sources ?? NO_SOURCES;
  // What this phone has ticked off. A failed read keeps the last known set;
  // an empty one would flash every hidden title back onto the page.
  const seen = useLoad("marvel-watch:watched", async () => {
    const ids = await listWatched();
    return ids && [...ids];
  });
  const watched = useMemo(() => new Set(seen.data ?? []), [seen.data]);
  const [filter, setFilter] = useState<"all" | MediaType>("all");
  const [reminders, setRemindersMap] = useState<Map<string, Set<number>>>(new Map());
  const [picker, setPicker] = useState<Title | null>(null);
  const [showReminders, setShowReminders] = useState(false);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const [confirming, setConfirming] = useState<Title | null>(null);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** An undoable toast stays up more than twice as long: 2.6s is fine for
   *  "saved", but not for noticing a mistake, reading it and reaching the
   *  button. A second toast cancels the first one's timer rather than letting
   *  it close the new one early. */
  const showToast = (msg: string, undo?: () => void) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, undo });
    toastTimer.current = setTimeout(() => setToast(null), undo ? 6000 : 2600);
  };

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // Sync times in a saved copy are old by definition; only fresh ones count.
  const stale = useMemo(
    () => (slate.state === "ok" ? staleSources(sources) : []), [slate.state, sources],
  );

  const refreshReminders = useCallback(async () => {
    const map = await listReminders();
    if (map) setRemindersMap(map);
  }, []);

  useEffect(() => { void refreshReminders(); }, [refreshReminders]);

  const openPicker = async (t: Title) => {
    // Ask for permission up front so the save actually lands.
    try {
      if ("Notification" in window && Notification.permission !== "granted") {
        await Notification.requestPermission();
      }
    } catch { /* unsupported */ }
    await registerPush();
    setPicker(t);
  };

  const savePicker = async (t: Title, leads: number[]) => {
    setPicker(null);
    const ok = await setReminders(t, leads);
    if (!ok) {
      showToast("Couldn't save — allow notifications and try again.");
      return;
    }
    await refreshReminders();
    showToast(leads.length === 0
      ? "Reminders removed"
      : `Set — we'll nudge you ${leads.length} time${leads.length > 1 ? "s" : ""} before release`);
  };

  const confirmWatched = async (t: Title) => {
    setConfirming(null);
    const ok = await seen.write(() => setWatched(t.id, true));
    if (!ok) {
      showToast("Couldn't save — check your connection and try again.");
      return;
    }
    seen.edit(ids => [...ids, t.id]);
    void seen.reload();
    showToast(`Marked watched — ${t.title}`, () => void undoWatched(t));
  };

  const undoWatched = async (t: Title) => {
    const ok = await seen.write(() => setWatched(t.id, false));
    if (!ok) {
      showToast("Couldn't undo — check your connection and try again.");
      return;
    }
    seen.edit(ids => ids.filter(id => id !== t.id));
    void seen.reload();
    showToast(`Back on the list — ${t.title}`);
  };

  const removeReminders = async (t: Title) => {
    const ok = await setReminders(t, []);
    if (!ok) {
      showToast("Couldn't remove — allow notifications and try again.");
      return;
    }
    await refreshReminders();
    showToast("Reminders removed");
  };

  const visible = titles.filter(t => filter === "all" || t.mediaType === filter);
  const groups = groupTitles(visible, undefined, undefined, watched);
  const comingUp = groups.upcoming.filter(t => t.id !== groups.nextUp?.id);
  // Built from every title, not the filtered view: the bell reflects what this
  // device has set, not whichever pill happens to be selected.
  const reminderEntries = remindersList(titles, reminders);
  const bellCount = reminderEntries.length;

  const chrome = (
    <style>{`
      * { box-sizing: border-box; }
      body { margin: 0; background: ${M.bg}; }
      button:focus-visible { outline: 2px solid ${M.gold}; outline-offset: 2px; }
      ::-webkit-scrollbar { height: 0; }
    `}</style>
  );

  const toastEl = toast && (
    <div style={{
      position: "fixed", top: "calc(14px + env(safe-area-inset-top))", left: "50%",
      transform: "translateX(-50%)", zIndex: 999,
      background: "#231015", border: `1px solid ${M.crimson}`,
      color: M.text, padding: "11px 20px", borderRadius: 24,
      fontSize: 13.5, fontWeight: 500, fontFamily: M.body,
      boxShadow: "0 4px 24px rgba(0,0,0,0.6)",
      maxWidth: "min(92vw, 420px)", lineHeight: 1.4,
      display: "flex", alignItems: "center", gap: 12,
      // Only clickable when there is something to click; otherwise it must not
      // swallow taps on the card underneath it.
      pointerEvents: toast.undo ? "auto" : "none",
    } as CSSProperties}>
      {/* One line, ellipsised: a long film title used to wrap the toast to
          three lines and cover the header and the filter pills. */}
      <span style={{
        minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
      }}>{toast.msg}</span>
      {toast.undo && (
        <button
          onClick={() => { setToast(null); toast.undo!(); }}
          style={{
            flexShrink: 0, background: "transparent", border: "none",
            color: M.gold, fontFamily: M.body, fontSize: 13.5, fontWeight: 800,
            cursor: "pointer", padding: "2px 2px", textDecoration: "underline",
          }}>
          Undo
        </button>
      )}
    </div>
  );

  if (route.startsWith("#/admin")) {
    return (
      <div style={{ background: M.bg, minHeight: "100vh", fontFamily: M.body }}>
        {chrome}
        {toastEl}
        <Suspense fallback={<div style={{ color: M.sub, padding: 40, textAlign: "center" }}>Opening owner page…</div>}>
          <div style={{ padding: "14px 14px 0", color: M.sub }}>
            <LoadNotice load={slate} what="the releases" color={M.gold} />
          </div>
          <AdminPage titles={titles} onChanged={() => void slate.reload()} onToast={showToast} />
        </Suspense>
      </div>
    );
  }

  return (
    <div style={{ background: M.bg, minHeight: "100vh", fontFamily: M.body, maxWidth: 520, margin: "0 auto" }}>
      {chrome}
      {toastEl}

      {showReminders && (
        <RemindersModal
          entries={reminderEntries}
          // One sheet at a time: the picker replaces this list rather than
          // stacking on top of it.
          onEdit={t => { setShowReminders(false); void openPicker(t); }}
          onRemove={t => void removeReminders(t)}
          onClose={() => setShowReminders(false)}
        />
      )}

      {picker && (
        <LeadPicker
          title={picker}
          current={reminders.get(picker.id) ?? EMPTY_LEADS}
          onSave={(t, leads) => void savePicker(t, leads)}
          onClose={() => setPicker(null)}
        />
      )}

      {confirming && (
        <ConfirmWatched
          title={confirming}
          onConfirm={t => void confirmWatched(t)}
          onClose={() => setConfirming(null)}
        />
      )}

      {/* Header */}
      <div style={{
        padding: "calc(18px + env(safe-area-inset-top)) 16px 12px",
        borderBottom: `1px solid ${M.border}`,
        position: "sticky", top: 0, zIndex: 10,
        background: `${M.bg}F0`,
        backdropFilter: "blur(9px)",
        WebkitBackdropFilter: "blur(9px)",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{
              fontFamily: M.display, fontSize: 27, lineHeight: 1,
              letterSpacing: "0.04em",
              background: `linear-gradient(100deg, ${M.crimson} 0%, ${M.gold} 120%)`,
              WebkitBackgroundClip: "text", backgroundClip: "text",
              color: "transparent",
            }}>
              MARVEL WATCH
            </div>
            <div style={{ fontSize: 11.5, color: M.muted, marginTop: 3 }}>
              Movies · Series · every upcoming release
            </div>
          </div>

          <div style={{ display: "flex", gap: 7, alignItems: "center", flexShrink: 0 }}>
            {bellCount > 0 && (
              <button
                onClick={() => setShowReminders(true)}
                aria-label={`Show ${bellCount} title${bellCount > 1 ? "s" : ""} with reminders`}
                title="Your reminders"
                style={{
                  background: `${M.gold}18`, border: `1px solid ${M.gold}55`,
                  borderRadius: 20, padding: "7px 13px", cursor: "pointer",
                  fontFamily: M.body, fontSize: 13, color: M.gold, fontWeight: 700,
                  display: "inline-flex", alignItems: "center", gap: 5,
                }}>
                <Bell size={14} strokeWidth={2.2} /> {bellCount}
              </button>
            )}
            <button
              onClick={() => { window.location.hash = "#/admin"; }}
              aria-label="Owner page"
              title="Owner page"
              style={{
                background: "transparent", border: `1px solid ${M.border}`,
                borderRadius: 20, padding: "7px 11px", cursor: "pointer",
                lineHeight: 1, color: M.muted,
                display: "inline-flex", alignItems: "center",
              }}>
              <Settings size={15} strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Filter pills */}
        <div style={{ display: "flex", gap: 7, marginTop: 12 }}>
          {([
            { key: "all" as const, label: "All", Icon: null as LucideIcon | null },
            { key: "movie" as const, label: "Movies", Icon: Clapperboard as LucideIcon | null },
            { key: "show" as const, label: "Series", Icon: Tv as LucideIcon | null },
          ]).map(f => {
            const on = filter === f.key;
            return (
              <button key={f.key} onClick={() => setFilter(f.key)} style={{
                padding: "8px 16px", borderRadius: 20, cursor: "pointer",
                fontFamily: M.body, fontSize: 13, fontWeight: 600,
                border: `1px solid ${on ? M.crimson : M.border}`,
                background: on ? `${M.crimson}1A` : "transparent",
                color: on ? M.crimson : M.sub,
                transition: "all 0.1s",
                display: "inline-flex", alignItems: "center", gap: 6,
              }}>
                {f.Icon && <f.Icon size={14} strokeWidth={2.2} />}{f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: "16px 14px 48px" }}>
        {/* The slate is auto-synced, so a sync that has stopped has to say so:
            "no new announcements" and "nobody has looked in a fortnight" are
            the same empty screen otherwise. */}
        {stale.length > 0 && (
          <div style={{
            display: "flex", gap: 9, alignItems: "flex-start",
            background: `${M.gold}12`, border: `1px solid ${M.gold}44`,
            borderRadius: 12, padding: "11px 12px", marginBottom: 14,
            fontFamily: M.body, fontSize: 12, color: M.sub, lineHeight: 1.5,
          }}>
            <AlertTriangle size={15} strokeWidth={2.2} color={M.gold}
                           style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              <strong style={{ color: M.text }}>{staleMessage(stale)}</strong>{" "}
              Release dates may have moved since these were last checked.
            </span>
          </div>
        )}

        <LoadNotice
          load={slate} what="the releases" color={M.gold}
          missing="dates may have moved since" style={{ color: M.sub }}
        />
        {!slate.data ? slate.state !== "failed" && (
          <div style={{ color: M.sub, fontSize: 13, textAlign: "center", padding: 40 }}>
            Assembling…
          </div>
        ) : (
          <>
            <HeroCard
              title={groups.nextUp}
              belled={(groups.nextUp && (reminders.get(groups.nextUp.id)?.size ?? 0) > 0) || false}
              onBell={t => void openPicker(t)}
            />

            {/* Out Now sits directly under the hero, not at the bottom: what
                you can actually watch tonight is more use than a release two
                years out, and the list stays short because anything ticked
                off leaves it. */}
            {groups.outNow.length > 0 && (
              <>
                <SectionLabel text="OUT NOW" />
                {groups.outNow.map(t => (
                  <TitleCard key={t.id} title={t}
                    leads={reminders.get(t.id) ?? EMPTY_LEADS}
                    onBell={tt => void openPicker(tt)}
                    onWatched={tt => setConfirming(tt)} />
                ))}
              </>
            )}

            {comingUp.length > 0 && (
              <>
                <SectionLabel text="COMING UP" />
                {comingUp.map(t => (
                  <TitleCard key={t.id} title={t}
                    leads={reminders.get(t.id) ?? EMPTY_LEADS}
                    onBell={tt => void openPicker(tt)} />
                ))}
              </>
            )}

            {groups.horizon.length > 0 && (
              <>
                <SectionLabel text="ON THE HORIZON" />
                {groups.horizon.map(t => (
                  <TitleCard key={t.id} title={t}
                    leads={reminders.get(t.id) ?? EMPTY_LEADS}
                    onBell={tt => void openPicker(tt)} />
                ))}
              </>
            )}

          </>
        )}

        {/* Footer */}
        <div style={{
          marginTop: 26, paddingTop: 14, borderTop: `1px solid ${M.border}`,
          fontFamily: M.body, fontSize: 11, color: M.muted, lineHeight: 1.8,
        }}>
          Releases refresh daily from TMDB; anything missing can be added on
          the <a href="#/admin" style={{ color: M.sub }}>owner page</a>.
          Newly announced titles push to your phone automatically.
          <br />
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </div>
      </div>
    </div>
  );
}
