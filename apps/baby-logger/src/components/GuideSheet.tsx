import React, { useEffect, useRef } from 'react';
import { SOURCES, pctText, type WeightCheck } from '../lib/guidance';
import { RED_FLAGS, SAFE_SLEEP, weekGuide } from '../lib/weekGuide';
import { babyAge } from '../lib/eventEdit';
import { shortDate } from '../lib/eventTime';
import { datedSchedule, EPI_SOURCE, HEXAVALENT_NOTE, inDaysText } from '../lib/vaccines';
import { NAPPY_SOURCE } from '../lib/pooColour';
import { NICE_SOURCE, type GrowthCheck } from '../lib/growth';
import { WFA_GIRLS_SOURCE } from '../lib/whoWfaGirls.meta';

// The full guide: what to expect at her age, how her weight compares, safe
// sleep, and when to get help. Red flags come first, because the moment
// someone opens this worried is the moment it matters most.

interface Props {
  name: string | null;
  birthDate: string;
  day: number;
  todayKey: string;
  weight: WeightCheck | null;
  growth: GrowthCheck | null;
  onClose: () => void;
}

/** "29 Jan · in 6 weeks", "18 Jun 2028". The year only when it isn't this one. */
function visitWhen(date: string, inDays: number, isNext: boolean, todayKey: string): string {
  const year = date.slice(0, 4) === todayKey.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`;
  return `${shortDate(date)}${year}${isNext ? ` · ${inDaysText(inDays)}` : ''}`;
}

export default function GuideSheet({ name, birthDate, day, todayKey, weight, growth, onClose }: Props) {
  const week = weekGuide(day);
  const visits = datedSchedule(birthDate, todayKey);
  const nextKey = visits.find((v) => v.key !== 'birth' && v.inDays >= 0)?.key ?? null;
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
          {growth && growth.status !== 'info' && <p style={styles.p}>{growth.message}</p>}
          <p style={styles.small}>Tap Growth at the top for her chart against the WHO curves.</p>
        </section>
      )}

      <section style={styles.card}>
        <h3 style={styles.h3}>Vaccinations</h3>
        <p style={styles.small}>
          South Africa's public schedule, dated from her birthday. Take her Road-to-Health booklet to every
          visit; the clinic records what she was given there, and may book a day or two either side.
        </p>
        {visits.map((v) => {
          const past = v.inDays < 0;
          const isNext = v.key === nextKey;
          return (
            <div key={v.key} style={{ ...styles.visit, ...(past ? styles.visitPast : {}), ...(isNext ? styles.visitNext : {}) }}>
              <div style={styles.visitHead}>
                <strong>{v.age}</strong>
                <span>{v.key === 'birth' ? 'given in hospital' : visitWhen(v.date, v.inDays, isNext, todayKey)}</span>
              </div>
              <div style={styles.visitList}>{v.vaccines.join(' · ')}</div>
            </div>
          );
        })}
        <p style={styles.small}>{HEXAVALENT_NOTE} A mild fever or a sore leg for a day or two afterwards is common.</p>
      </section>

      <section style={styles.card}>
        <h3 style={styles.h3}>What's in the nappy</h3>
        <ul style={styles.ul}>
          <li><strong>First 1–2 days:</strong> black or dark green, sticky meconium.</li>
          <li><strong>Days 3–4:</strong> changing, greenish then lighter.</li>
          <li><strong>From about day 4:</strong> yellow or mustard, runny, at least 2 a day. Formula makes it firmer and browner.</li>
          <li><strong>Pale, chalky or creamy:</strong> keep the nappy and call your midwife, clinic or doctor today. It can be a sign of jaundice.</li>
          <li><strong>Red or blood in it:</strong> talk to your doctor or clinic.</li>
        </ul>
        <p style={styles.small}>Pick a colour when you log a dirty nappy and the main screen will say if it's one to mention.</p>
      </section>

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
          {[...Object.values(SOURCES), EPI_SOURCE, WFA_GIRLS_SOURCE, NICE_SOURCE, NAPPY_SOURCE].map((s) => (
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
  visit: { padding: '7px 0', borderTop: '1px solid var(--border)', fontSize: '0.85rem' },
  visitPast: { opacity: 0.55 },
  visitNext: { borderLeft: '3px solid var(--accent)', paddingLeft: 8 },
  visitHead: { display: 'flex', justifyContent: 'space-between', gap: 8 },
  visitList: { fontSize: '0.78rem', color: 'var(--muted)', marginTop: 2 },
};
