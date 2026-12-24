import { catOf, flagName, S, type CatMap, type SportEvent } from "../lib/config";
import { isLiveNow } from "../lib/list";
import { canRemind } from "../lib/reminders";
import { clock, countdown, longDate, NO_TIME } from "../lib/time";
import { BellButton } from "./BellButton";
import { CalendarButton, Channel, Note } from "./details";

/** The next match, or the one that is on. */
export function HeroCard({ event, cats, now, notified, onToggle, onCalendar }: {
  event: SportEvent;
  cats: CatMap;
  now: number;
  notified: boolean;
  onToggle: (ev: SportEvent) => void;
  onCalendar: (ev: SportEvent) => void;
}) {
  const cat = catOf(cats, event.sport);
  const live = isLiveNow(event, cats, now);
  const left = live ? null : countdown(event, now);
  const name = event.away ? `${event.home} vs ${event.away}` : event.home;

  return (
    <div style={{
      borderRadius: 16,
      background: `linear-gradient(140deg, ${cat.bg} 0%, #090D0A 65%)`,
      border: `1px solid ${cat.color}40`,
      padding: "17px 16px 15px 18px", marginBottom: 6, fontFamily: S.body,
    }}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, color: cat.color, lineHeight: 1.4 }}>
            {live ? "On now" : "Next up"} · {event.competition}
          </div>
          <div style={{
            fontFamily: S.display, fontSize: 22, fontWeight: 700,
            color: S.text, lineHeight: 1.25, margin: "4px 0 6px",
          }}>
            {flagName(event.homeFlag, event.home)}
            {event.away ? ` vs ${flagName(event.awayFlag, event.away)}` : ""}
          </div>
          <div style={{ fontSize: 13, color: S.sub, lineHeight: 1.55 }}>
            {longDate(event.date!)} · {event.timeTBC ? NO_TIME : clock(event.date!)}
            {event.venue && <><br />{event.venue}</>}
            {event.channel && <><br /><Channel event={event} /></>}
          </div>
        </div>
        {canRemind(event, now) && (
          <BellButton name={name} on={notified} color={cat.color} onToggle={() => onToggle(event)} />
        )}
      </div>
      <Note event={event} />

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "6px 10px", marginTop: 10, minHeight: 40 }}>
        {live ? (
          <span style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: S.display, fontSize: 23, fontWeight: 700, color: cat.color }}>
            <span style={{
              width: 10, height: 10, borderRadius: "50%", background: cat.color,
              animation: "sw-pulse 1.4s ease-in-out infinite",
            }} />
            On now
          </span>
        ) : left && (
          <span style={{ fontSize: 14, color: S.sub, fontWeight: 500, whiteSpace: "nowrap" }}>
            <span style={{ fontFamily: S.display, fontSize: 28, fontWeight: 700, color: S.text, marginRight: 6 }}>{left.big}</span>
            {left.small}
          </span>
        )}
        {!live && <CalendarButton onClick={() => onCalendar(event)} />}
      </div>
    </div>
  );
}
