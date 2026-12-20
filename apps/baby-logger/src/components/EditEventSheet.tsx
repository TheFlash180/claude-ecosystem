import React, { useEffect, useState } from 'react';
import { saveDelete, saveUpdate } from '../lib/eventQueue';
import { cleanNotes, feedDetails, isBreast, parseWeight, sleepProblem } from '../lib/eventEdit';
import { fromLocalInput, timeProblem, toLocalInput } from '../lib/eventTime';
import { localIsoToday } from '../lib/dates';
import type { EventTable, FeedEvent, NappyEvent, TimelineEvent } from '../types';
import ColourPicker from './ColourPicker';
import { isPooColour, type PooColour } from '../lib/pooColour';

// Tap a timeline entry to fix it or remove it. Everything goes through the
// offline queue like a new log, so a correction made in a dead spot is not
// lost either, and the other phone sees it through live sync.
//
// Delete takes two taps (the button asks "Tap again to delete") rather than a
// browser confirm(), which is hard to read half-asleep and easy to accept by
// reflex; and the screen then offers Undo for a few seconds.

interface Props {
  event: TimelineEvent;
  loggedBy: string | null;
  onClose: () => void;
  onSaved: () => void;
  onDeleted: (table: EventTable, row: Record<string, unknown>, label: string) => void;
}

export const TABLE: Record<TimelineEvent['type'], EventTable> = {
  feed: 'feed_events',
  sleep: 'sleep_events',
  nappy: 'nappy_events',
  weight: 'weight_events',
};

const TITLE: Record<TimelineEvent['type'], string> = {
  feed: 'Feed', sleep: 'Sleep', nappy: 'Nappy', weight: 'Weight',
};

const COLOR: Record<TimelineEvent['type'], string> = {
  feed: 'var(--accent-secondary)',
  sleep: 'var(--sleep)',
  nappy: 'var(--nappy)',
  weight: 'var(--weight)',
};

const feedTypes: { value: FeedEvent['feed_type']; label: string }[] = [
  { value: 'breast_left', label: 'Left breast' },
  { value: 'breast_right', label: 'Right breast' },
  { value: 'bottle', label: 'Bottle' },
  { value: 'solid', label: 'Solid food' },
];

const nappyTypes: { value: NappyEvent['nappy_type']; label: string }[] = [
  { value: 'wet', label: '💧 Wet' },
  { value: 'dirty', label: '💩 Dirty' },
  { value: 'both', label: 'Both' },
];

/** The ISO time to save for an edited field: the original, to the second,
 *  when the minute shown was left alone; otherwise the new value. */
function editedTime(original: string, local: string): string | null {
  return local === toLocalInput(original) ? original : fromLocalInput(local);
}

export default function EditEventSheet({ event, loggedBy, onClose, onSaved, onDeleted }: Props) {
  const color = COLOR[event.type];
  const table = TABLE[event.type];
  const d = event.data;

  const [feedType, setFeedType] = useState<FeedEvent['feed_type']>(
    event.type === 'feed' ? event.data.feed_type : 'bottle');
  const [duration, setDuration] = useState(
    event.type === 'feed' && event.data.duration_minutes != null ? String(event.data.duration_minutes) : '');
  const [amount, setAmount] = useState(
    event.type === 'feed' && event.data.amount_ml != null ? String(event.data.amount_ml) : '');
  const [nappyType, setNappyType] = useState<NappyEvent['nappy_type']>(
    event.type === 'nappy' ? event.data.nappy_type : 'wet');
  const [colour, setColour] = useState<PooColour | null>(
    event.type === 'nappy' && isPooColour(event.data.colour) ? event.data.colour : null);
  const [start, setStart] = useState(() => {
    switch (event.type) {
      case 'feed': return toLocalInput(event.data.started_at);
      case 'sleep': return toLocalInput(event.data.started_at);
      case 'nappy': return toLocalInput(event.data.logged_at);
      case 'weight': return '';
    }
  });
  const [end, setEnd] = useState(
    event.type === 'sleep' && event.data.ended_at ? toLocalInput(event.data.ended_at) : '');
  const [grams, setGrams] = useState(event.type === 'weight' ? String(event.data.weight_g) : '');
  const [date, setDate] = useState(event.type === 'weight' ? event.data.measured_at : '');
  const [notes, setNotes] = useState(d.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [armed, setArmed] = useState(false);

  // The second tap has to come soon after the first.
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  function buildPatch(): { patch: Record<string, unknown> } | { error: string } {
    const note = cleanNotes(notes);
    switch (event.type) {
      case 'feed': {
        const details = feedDetails(feedType, duration, amount);
        if (!details.ok) return { error: details.error };
        const at = editedTime(event.data.started_at, start);
        const problem = timeProblem(at);
        if (problem || !at) return { error: problem ?? 'Choose a time.' };
        return { patch: { feed_type: feedType, ...details.value, started_at: at, notes: note } };
      }
      case 'sleep': {
        const startAt = editedTime(event.data.started_at, start);
        const p1 = timeProblem(startAt);
        if (p1 || !startAt) return { error: p1 ?? 'Choose when she fell asleep.' };
        let endAt: string | null = null;
        if (end.trim() !== '') {
          endAt = event.data.ended_at ? editedTime(event.data.ended_at, end) : fromLocalInput(end);
          const p2 = timeProblem(endAt);
          if (p2 || !endAt) return { error: p2 ?? 'Choose when she woke up.' };
        } else if (event.data.ended_at) {
          // Clearing the end would reopen a finished sleep and could leave two
          // "sleeping now" at once.
          return { error: 'Choose when she woke up.' };
        }
        const p3 = sleepProblem(startAt, endAt);
        if (p3) return { error: p3 };
        return { patch: { started_at: startAt, ended_at: endAt, notes: note } };
      }
      case 'nappy': {
        const at = editedTime(event.data.logged_at, start);
        const problem = timeProblem(at);
        if (problem || !at) return { error: problem ?? 'Choose a time.' };
        // Only a dirty nappy carries a colour (the column refuses one on wet).
        // Sent only when it was used or is being set, so a phone running an
        // older copy of the app never sends a column it doesn't know.
        const c = nappyType === 'wet' ? null : colour;
        const colourPatch = c !== null || event.data.colour ? { colour: c } : {};
        return { patch: { nappy_type: nappyType, logged_at: at, notes: note, ...colourPatch } };
      }
      case 'weight': {
        const w = parseWeight(grams);
        if (!w.ok) return { error: w.error };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Choose the date it was measured.' };
        if (date > localIsoToday()) return { error: "That date hasn't happened yet." };
        return { patch: { weight_g: w.value, measured_at: date, notes: note } };
      }
    }
  }

  async function handleSave() {
    setError('');
    const built = buildPatch();
    if ('error' in built) { setError(built.error); return; }
    setSaving(true);
    const result = await saveUpdate(table, d.id, built.patch);
    setSaving(false);
    if (result === 'error') {
      setError("Couldn't save — check your connection and try again.");
      return;
    }
    onSaved();
  }

  async function handleDelete() {
    if (!armed) { setArmed(true); return; }
    setError('');
    setSaving(true);
    const result = await saveDelete(table, d.id);
    setSaving(false);
    if (result === 'error') {
      setArmed(false);
      setError("Couldn't delete — check your connection and try again.");
      return;
    }
    onDeleted(table, { ...d } as unknown as Record<string, unknown>, `${TITLE[event.type]} deleted`);
  }

  const chip = (active: boolean): React.CSSProperties => ({
    ...styles.chip,
    ...(active ? { borderColor: color, color } : {}),
  });

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.sheet} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Edit ${TITLE[event.type]}`}>
        <h3 style={{ ...styles.title, color }}>Edit {TITLE[event.type].toLowerCase()}</h3>
        {loggedBy && <div style={styles.by}>Logged by {loggedBy}</div>}

        {event.type === 'feed' && (
          <>
            <div style={styles.grid2}>
              {feedTypes.map((t) => (
                <button key={t.value} type="button" onClick={() => setFeedType(t.value)} style={chip(feedType === t.value)}>
                  {t.label}
                </button>
              ))}
            </div>
            <Field label="Started">
              <input type="datetime-local" value={start} max={toLocalInput(new Date())} onChange={(e) => setStart(e.target.value)} style={styles.input} />
            </Field>
            {isBreast(feedType) && (
              <Field label="Minutes (optional)">
                <input type="number" inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} style={styles.input} />
              </Field>
            )}
            {feedType === 'bottle' && (
              <Field label="Amount in ml (optional)">
                <input type="number" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} style={styles.input} />
              </Field>
            )}
          </>
        )}

        {event.type === 'sleep' && (
          <>
            <Field label="Fell asleep">
              <input type="datetime-local" value={start} max={toLocalInput(new Date())} onChange={(e) => setStart(e.target.value)} style={styles.input} />
            </Field>
            <Field label={event.data.ended_at ? 'Woke up' : 'Woke up (leave empty if still asleep)'}>
              <input type="datetime-local" value={end} max={toLocalInput(new Date())} onChange={(e) => setEnd(e.target.value)} style={styles.input} />
            </Field>
          </>
        )}

        {event.type === 'nappy' && (
          <>
            <div style={styles.grid3}>
              {nappyTypes.map((t) => (
                <button key={t.value} type="button" onClick={() => setNappyType(t.value)} style={chip(nappyType === t.value)}>
                  {t.label}
                </button>
              ))}
            </div>
            {nappyType !== 'wet' && (
              // Not a <Field>: that is a <label>, and tapping its text would
              // press the first swatch.
              <div style={styles.field}>
                <span style={styles.fieldLabel}>Poo colour (optional)</span>
                <ColourPicker value={colour} onChange={setColour} />
              </div>
            )}
            <Field label="When">
              <input type="datetime-local" value={start} max={toLocalInput(new Date())} onChange={(e) => setStart(e.target.value)} style={styles.input} />
            </Field>
          </>
        )}

        {event.type === 'weight' && (
          <>
            <Field label="Weight in grams">
              <input type="number" inputMode="numeric" value={grams} onChange={(e) => setGrams(e.target.value)} style={styles.input} />
            </Field>
            <Field label="Measured on">
              <input type="date" value={date} max={localIsoToday()} onChange={(e) => setDate(e.target.value)} style={styles.input} />
            </Field>
          </>
        )}

        <Field label="Note (optional)">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder={event.type === 'feed' ? 'e.g. fussy, spat up a little' : ''}
            style={{ ...styles.input, resize: 'none' }}
          />
        </Field>

        {error && <div style={styles.error}>{error}</div>}

        <div style={styles.actions}>
          <button type="button" onClick={onClose} style={styles.cancelBtn}>Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving} style={{ ...styles.saveBtn, background: color }}>
            {saving ? '...' : 'Save changes'}
          </button>
        </div>
        <button
          type="button"
          onClick={handleDelete}
          disabled={saving}
          style={{ ...styles.deleteBtn, ...(armed ? styles.deleteArmed : {}) }}
        >
          {armed ? 'Tap again to delete' : `Delete this ${TITLE[event.type].toLowerCase()}`}
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={styles.field}>
      <span style={styles.fieldLabel}>{label}</span>
      {children}
    </label>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'var(--overlay)',
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'center',
    zIndex: 50,
  },
  sheet: {
    background: 'var(--surface)',
    borderRadius: '16px 16px 0 0',
    padding: '24px 20px',
    width: '100%',
    maxWidth: 480,
    maxHeight: '92dvh',
    overflowY: 'auto',
    paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
  },
  title: {
    fontFamily: 'var(--font-display)',
    fontSize: '1.1rem',
    margin: '0 0 4px',
    fontWeight: 700,
  },
  by: { fontSize: '0.75rem', color: 'var(--muted)', marginBottom: 14 },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 },
  grid3: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 },
  chip: {
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    padding: '10px',
    color: 'var(--text)',
    fontSize: '0.85rem',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
  },
  field: { display: 'block', marginBottom: 12 },
  fieldLabel: { display: 'block', fontSize: '0.75rem', color: 'var(--muted)', marginBottom: 6 },
  input: {
    width: '100%',
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    padding: '10px 14px',
    color: 'var(--text)',
    fontSize: 16, // iOS zooms into anything smaller
    fontFamily: 'var(--font-body)',
    outline: 'none',
  },
  error: { color: 'var(--danger)', fontSize: '0.82rem', marginBottom: 8, fontFamily: 'var(--font-body)' },
  actions: { display: 'flex', gap: 8, marginTop: 4 },
  cancelBtn: {
    flex: 1,
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    padding: '12px',
    color: 'var(--muted)',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
  },
  saveBtn: {
    flex: 2,
    color: '#121018',
    border: 'none',
    borderRadius: 'var(--radius)',
    padding: '12px',
    fontWeight: 600,
    cursor: 'pointer',
    fontFamily: 'var(--font-display)',
  },
  deleteBtn: {
    width: '100%',
    marginTop: 12,
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    padding: '12px',
    color: 'var(--danger)',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    fontSize: '0.85rem',
  },
  deleteArmed: {
    background: 'var(--danger)',
    borderColor: 'var(--danger)',
    color: '#121018',
    fontWeight: 700,
  },
};
