import { useState, type ReactNode } from "react";
import { catOf, flagName, S, type CatMap, type SportEvent } from "../lib/config";
import { isFinished, isLiveNow, shortResult, town } from "../lib/list";
import { canRemind } from "../lib/reminders";
import { clock, dayInMonth, fmtDate, longDate, NO_TIME } from "../lib/time";
import { BellButton } from "./BellButton";
import { CalendarButton, Channel, Note } from "./details";

const TBC = <span style={{ color: "#C08A3E" }}>{NO_TIME}</span>;

/** One match on one line or two. Tapping it opens the rest. */
export function EventRow({ event, cats, now, notified, onToggle, onCalendar }: {
  event: SportEvent;
  cats: CatMap;
  now: number;
  notified: boolean;
  onToggle: (ev: SportEvent) => void;
  onCalendar: (ev: SportEvent) => void;
}) {
  const [open, setOpen] = useState(false);
  const cat = catOf(cats, event.sport);
  const past = isFinished(event, cats, now);
  const live = isLiveNow(event, cats, now);
  const dated = !!event.date && !event.dateTBC;

  const line: ReactNode[] = [];
  if (!dated) line.push("Date to be announced");
  else if (past) line.push(fmtDate(event.date!));
  else line.push(dayInMonth(event.date!, now), event.timeTBC ? TBC : clock(event.date!));
  if (live) line.push(<strong style={{ color: cat.color }}>On now</strong>);
  if (!past && town(event.venue)) line.push(town(event.venue));

  return (
    <div style={{
      background: S.surface, borderRadius: 12, marginBottom: 8, padding: "0 12px 0 14px",
      border: `1px solid ${live ? `${cat.color}60` : event.isSpecial && !past ? "#D4A03555" : "transparent"}`,
      fontFamily: S.body,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button onClick={() => setOpen(o => !o)} aria-expanded={open} style={{
          flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 12, minHeight: 64,
          background: "none", border: "none", padding: "10px 0", textAlign: "left", cursor: "pointer",
          fontFamily: S.body, color: S.text,
        }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontFamily: S.display, fontSize: 16, fontWeight: 600, lineHeight: 1.3 }}>
              {flagName(event.homeFlag, event.home)}
              {event.away ? ` vs ${flagName(event.awayFlag, event.away)}` : ""}
            </span>
            <span style={{ display: "block", fontSize: 12.5, color: S.sub, lineHeight: 1.5 }}>
              {line.map((bit, i) => <span key={i}>{i > 0 && " · "}{bit}</span>)}
            </span>
          </span>
          {past && (
            <span style={{
              maxWidth: "46%", textAlign: "right", lineHeight: 1.35,
              fontSize: event.result ? 14 : 12.5, fontWeight: event.result ? 600 : 400,
              color: event.result ? S.text : S.sub,
            }}>
              {shortResult(event) || "Result not in yet"}
            </span>
          )}
        </button>
        {!past && canRemind(event, now) && (
          <BellButton name={event.away ? `${event.home} vs ${event.away}` : event.home}
            on={notified} color={cat.color} onToggle={() => onToggle(event)} />
        )}
      </div>
      {!open && !past && event.note && <div style={{ paddingBottom: 10, marginTop: -4 }}><Note event={event} /></div>}
      {open && (
        <div style={{ borderTop: `1px solid ${S.border}`, padding: "10px 0 12px", fontSize: 13, color: S.sub, lineHeight: 1.6 }}>
          <div style={{ color: cat.color, fontWeight: 600 }}>{event.competition}</div>
          {event.result && <div style={{ color: S.text }}>{event.result}</div>}
          {dated && <div>{longDate(event.date!)} · {event.timeTBC ? NO_TIME : `${clock(event.date!)} SAST`}</div>}
          {event.venue && <div>{event.venue}</div>}
          {!past && event.channel && <div><Channel event={event} /></div>}
          <Note event={event} />
          {!past && dated && <div style={{ marginTop: 10 }}><CalendarButton onClick={() => onCalendar(event)} /></div>}
        </div>
      )}
    </div>
  );
}
