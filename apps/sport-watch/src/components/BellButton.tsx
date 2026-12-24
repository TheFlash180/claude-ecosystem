import { Bell } from "lucide-react";
import { S } from "../lib/config";

export function BellButton({ name, on, color, onToggle }: {
  name: string; on: boolean; color: string; onToggle: () => void;
}) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={on}
      aria-label={on ? `Remove reminder for ${name}` : `Remind me about ${name}`}
      style={{
        border: `1px solid ${on ? color : S.border}`,
        background: on ? `${color}1C` : "transparent",
        borderRadius: 10, width: 44, height: 44, cursor: "pointer", flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
    >
      <Bell size={17} strokeWidth={2} fill={on ? color : "none"} color={on ? color : S.muted} />
    </button>
  );
}
