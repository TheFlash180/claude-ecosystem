import React, { useEffect, useRef } from 'react';
import { SOURCES, pctText, type WeightCheck } from '../lib/guidance';
import { RED_FLAGS, SAFE_SLEEP, weekGuide } from '../lib/weekGuide';
import { babyAge } from '../lib/eventEdit';
import { shortDate } from '../lib/eventTime';

// The full guide: what to expect at her age, how her weight compares, safe
// sleep, and when to get help. Red flags come first, because the moment
// someone opens this worried is the moment it matters most.

interface Props {
  name: string | null;
  birthDate: string;
  day: number;
  todayKey: string;
  weight: WeightCheck | null;
  onClose: () => void;
}

export default function GuideSheet({ name, birthDate, day, todayKey, weight, onClose }: Props) {
  const week = weekGuide(day);
  const who = name ? name.split(' ')[0] : 'Baby';

  // Android's back button closes the sheet instead of leaving the app: the
  // sheet is a history entry, pushed once when it opens.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    history.pushState({ guide: true }, '');
    const onPop = () => closeRef.current();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function close() {
    if (history.state && (history.state as { guide?: boolean }).guide) history.back();
    else onClose();
  }

  return (
    <div style={styles.page} role="dialog" aria-label="Guide">
      <header style={styles.header}>
        <span style={styles.title}>Guide</span>
        <button type="button" onClick={close} style={styles.close}>Done</button>
      </header>

      <section style={{ ...styles.card, borderTop: '2px solid var(--danger)' }}>
        <h3 style={styles.h3}>When to get help</h3>
        <p style={styles.p}><strong>Emergency now</strong>: call <a href="tel:10177" style={styles.tel}>10177</a> (ambulance)
          or <a href="tel:112" style={styles.tel}>112</a> from a cell phone, or go to the nearest emergency unit, if she has:</p>
        <ul style={styles.ul}>{RED_FLAGS.emergency.map((x) => <li key={x}>{x}</li>)}</ul>
        <p style={styles.p}><strong>Call your doctor or clinic the same day</strong> if she has:</p>
        <ul style={styles.ul}>{RED_FLAGS.sameDay.map((x) => <li key={x}>{x}</li>)}</ul>
        <p style={styles.small}>If you are worried, trust that and get her checked. You will never be wasting anyone's time.</p>
      </section>

      <section style={styles.card}>
        <h3 style={styles.h3}>{who} · {babyAge(birthDate, todayKey)} · {week.title}</h3>
        <ul style={styles.ul}>{week.points.map((x) => <li key={x}>{x}</li>)}</ul>
      </section>

      {weight && (
        <section style={styles.card}>
          <h3 style={styles.h3}>Weight</h3>
          <p style={styles.p}>Birth weight {(weight.birthG / 1000).toFixed(2)} kg.</p>
          {weight.latestG !== null && weight.pct !== null && weight.latestOn && (
            <p style={styles.p}>
              Latest {(weight.latestG / 1000).toFixed(2)} kg on {shortDate(weight.latestOn)} ({pctText(weight.pct)}).
            </p>
          )}
          <p style={styles.p}>{weight.message}</p>
        </section>
      )}

      <section style={styles.card}>
        <h3 style={styles.h3}>Safe sleep, every sleep</h3>
        <ul style={styles.ul}>{SAFE_SLEEP.map((x) => <li key={x}>{x}</li>)}</ul>
      </section>

      <section style={styles.card}>
        <h3 style={styles.h3}>Where this comes from</h3>
        <p style={styles.small}>
          A guide to reassure and prompt, not medical advice. Every baby is different; your midwife,
          clinic and doctor know her. The numbers come from:
        </p>
        <ul style={{ ...styles.ul, fontSize: '0.75rem' }}>
          {Object.values(SOURCES).map((s) => (
            <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer" style={styles.link}>{s.name}</a></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    position: 'fixed', inset: 0, background: 'var(--bg)', zIndex: 60, overflowY: 'auto',
    padding: '0 16px max(24px, env(safe-area-inset-bottom))',
  },
  header: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '16px 0', maxWidth: 480, margin: '0 auto', position: 'sticky', top: 0,
    background: 'var(--bg)', borderBottom: '1px solid var(--border)', zIndex: 1,
  },
  title: { fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.1rem', color: 'var(--accent)' },
  close: {
    background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--radius)',
    color: 'var(--muted)', padding: '6px 14px', cursor: 'pointer', fontFamily: 'var(--font-body)', minHeight: 36,
  },
  card: {
    background: 'var(--surface)', borderRadius: 'var(--radius)', padding: '12px 14px',
    margin: '12px auto 0', maxWidth: 480,
  },
  h3: { fontFamily: 'var(--font-display)', fontSize: '0.95rem', margin: '0 0 8px', color: 'var(--text)' },
  p: { fontSize: '0.85rem', lineHeight: 1.45, margin: '0 0 8px' },
  ul: { fontSize: '0.85rem', lineHeight: 1.45, margin: '0 0 8px', paddingLeft: 18 },
  small: { fontSize: '0.75rem', color: 'var(--muted)', lineHeight: 1.4, margin: '0 0 6px' },
  tel: { color: 'var(--accent)', fontWeight: 700 },
  link: { color: 'var(--accent)' },
};
