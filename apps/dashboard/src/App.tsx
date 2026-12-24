import {
  Baby, Clapperboard, ChefHat, Trophy, Dumbbell, Car, Tag, LayoutGrid, type LucideIcon,
} from 'lucide-react';
import { useNow } from '@ecosystem/shared';
import { parseApps } from './lib/apps';
import { Today, TODAY_CSS } from './components/Today';
import { MorningSummary, MORNING_CSS } from './components/MorningSummary';
import { metaFor, greeting, type IconKey } from './lib/appMeta';

// Injected by tooling/build-all.mjs: every app deployed alongside the hub.
const APPS = parseApps(import.meta.env.VITE_APPS as string | undefined);

const ICONS: Record<IconKey, LucideIcon> = {
  baby: Baby,
  film: Clapperboard,
  chef: ChefHat,
  trophy: Trophy,
  dumbbell: Dumbbell,
  car: Car,
  tag: Tag,
  app: LayoutGrid,
};

export default function App() {
  // Left open overnight, the date has to move on too.
  const now = new Date(useNow(60_000));
  const today = now.toLocaleDateString('en-ZA', {
    weekday: 'long', day: 'numeric', month: 'long',
  }).replace(',', '');

  return (
    <main className="hub">
      <style>{CSS}</style>
      <header>
        <h1 className="hub-greet">{greeting(now.getHours())}</h1>
        <p className="hub-date">{today}</p>
      </header>

      <Today />

      {APPS.length > 0 ? (
        <nav aria-labelledby="apps">
          <h2 className="hub-label" id="apps">Apps</h2>
          <div className="grid">
            {APPS.map((a) => <Tile key={a.slug} slug={a.slug} name={a.name} />)}
          </div>
        </nav>
      ) : (
        <p className="hub-label">No apps were bundled with this build.</p>
      )}

      <MorningSummary />
    </main>
  );
}

function Tile({ slug, name }: { slug: string; name: string }) {
  const meta = metaFor(slug);
  const Icon = ICONS[meta.icon];
  return (
    // --tile drives the per-app tint without a stylesheet entry per app.
    <a className="tile" href={`./${slug}/`} style={{ ['--tile' as string]: meta.color }}>
      <span className="tile-icon" aria-hidden="true"><Icon size={18} strokeWidth={2} /></span>
      {name}
    </a>
  );
}

const CSS = `
${TODAY_CSS}
${MORNING_CSS}
.hub {
  max-width: 640px; margin: 0 auto;
  padding: calc(22px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom));
}
.hub-greet { margin: 0; font-size: 1.5rem; font-weight: 700; letter-spacing: -0.02em; }
.hub-date { margin: 3px 0 18px; font-size: 0.86rem; color: var(--text-dim); }
.hub-label { margin: 24px 0 10px; font-size: 0.88rem; font-weight: 600; color: var(--text-dim); }

/* Two across on a phone, so every app fits on one screen with Today. */
.grid { display: grid; gap: 10px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (min-width: 600px) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }

.tile {
  display: flex; align-items: center; gap: 10px; min-height: 58px; padding: 10px 12px;
  font-size: 0.9rem; font-weight: 600; line-height: 1.2; text-decoration: none; color: inherit;
  background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
  transition: border-color 160ms ease;
}
.tile:hover { border-color: var(--tile); }
.tile:focus-visible { outline: 2px solid var(--tile); outline-offset: 2px; }
.tile-icon {
  flex: none; width: 32px; height: 32px; border-radius: 9px;
  display: grid; place-items: center; color: var(--tile);
  background: color-mix(in srgb, var(--tile) 16%, transparent);
}
`;
