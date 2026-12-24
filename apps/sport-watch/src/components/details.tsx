// Pieces the next-match card and an opened row share.
import { CalendarPlus } from "lucide-react";
import { S, type SportEvent } from "../lib/config";

export function Channel({ event }: { event: SportEvent }) {
  if (!event.watchUrl) return <>{event.channel}</>;
  return <a href={event.watchUrl} target="_blank" rel="noopener noreferrer" style={{ color: S.sub }}>{event.channel}</a>;
}

export function Note({ event }: { event: SportEvent }) {
  if (!event.note || event.result) return null;
  return <div style={{ fontSize: 12.5, color: "#C08A3E", lineHeight: 1.45, marginTop: 4 }}>{event.note}</div>;
}

export function CalendarButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} style={{
      display: "inline-flex", alignItems: "center", gap: 6, minHeight: 40, padding: "0 12px",
      background: "transparent", border: `1px solid ${S.border}`, borderRadius: 10,
      color: S.sub, fontFamily: S.body, fontSize: 13, cursor: "pointer", whiteSpace: "nowrap",
    }}>
      <CalendarPlus size={15} strokeWidth={2} /> Add to calendar
    </button>
  );
}
