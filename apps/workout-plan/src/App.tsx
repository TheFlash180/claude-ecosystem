import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { forgetPersonal, LoadNotice, PERSONAL, useLoad } from '@ecosystem/shared';
import { BarChart3, CalendarRange, Dumbbell, LayoutGrid, Settings } from 'lucide-react';
import {
  KIND_META, KIND_ORDER, W,
  type Benchmark, type BodyweightEntry, type Exercise, type Profile, type Program, type Routine,
  type RoutineKind, type RunEntry,
} from './lib/config';
import {
  deleteRun, fetchLibrary, fetchPersonal, logBenchmark, logBodyweight, logRun, saveProfile, setProgram, signIn,
  watchUser,
} from './lib/data';
import { nutritionTargets, runStats, sastDay, weightTrend } from './lib/fitness';
import { filterRoutines, EMPTY_EXERCISE_FILTER, type ExerciseFilter } from './lib/library';
import { findProgram, libraryRoutines, programRoutines } from './lib/program';
import { ProgramView } from './components/ProgramView';
import { daySeed, motivate } from './lib/motivation';
import { ExerciseDetail } from './components/ExerciseDetail';
import { ExerciseLibrary } from './components/ExerciseLibrary';
import { EatCard } from './components/EatCard';
import { Progress } from './components/Progress';
import { WorkoutCard } from './components/WorkoutCard';
import { WorkoutView } from './components/WorkoutView';
import { BenchmarkSheet, BodyweightSheet, ProfileSheet, RunSheet, SignInForm, SignInSheet } from './components/Sheets';

type Tab = 'workouts' | 'plan' | 'exercises' | 'progress';
const MEAL_PREP_URL = '../meal-prep/';

const NO_ROUTINES: Routine[] = [];
const NO_PROGRAMS: Program[] = [];
const NO_WEIGHTS: BodyweightEntry[] = [];
const NO_RUNS: RunEntry[] = [];
const NO_BENCHMARKS: Benchmark[] = [];

export default function App() {
  const today = sastDay();
  const [tab, setTab] = useState<Tab>('workouts');

  // undefined until known, null when signed out. Personal data needs a signed-in household member
  // (lib/data.ts, "sign-in").
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const signedIn = !!userId;
  const library = useLoad('workout-plan:library', fetchLibrary);
  const me = useLoad(userId ? `${PERSONAL}workout-plan:${userId}` : null, fetchPersonal);

  const exercises = useMemo(
    () => new Map((library.data?.exercises ?? []).map(e => [e.id, e])),
    [library.data],
  );
  const routines = library.data?.routines ?? NO_ROUTINES;
  const programs = library.data?.programs ?? NO_PROGRAMS;
  const profile = me.data?.profile ?? null;
  const weights = me.data?.weights ?? NO_WEIGHTS;
  const runs = me.data?.runs ?? NO_RUNS;
  const benchmarks = me.data?.benchmarks ?? NO_BENCHMARKS;
  // Which programme the Plan tab is showing. Defaults to the running one.
  const [viewProgramId, setViewProgramId] = useState<string | null>(null);
  const [scoring, setScoring] = useState<string | null>(null);
  const [where, setWhere] = useState<'home' | 'gym'>('home');

  const [openRoutineId, setOpenRoutineId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<RoutineKind | 'all'>('all');
  const [exFilter, setExFilter] = useState<ExerciseFilter>(EMPTY_EXERCISE_FILTER);

  const [detail, setDetail] = useState<Exercise | null>(null);
  const [sheet, setSheet] = useState<'profile' | 'weight' | 'run' | 'signin' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 2800); };

  useEffect(() => watchUser(setUserId), []);
  // Signed out, here or in Baby Logger: no copy of the log stays on the phone.
  useEffect(() => { if (userId === null) void forgetPersonal(); }, [userId]);

  /** Personal actions ask a signed-out device to sign in first. */
  const personal = (open: () => void) => () => { if (signedIn) open(); else setSheet('signin'); };
  /** The profile form starts from what is saved, so it cannot open on a blank. */
  const openProfile = () => {
    if (me.data) setSheet('profile');
    else showToast("Your profile hasn't loaded yet. Try again in a moment.");
  };

  const currentWeight = weightTrend(weights, null).current;
  const targets = useMemo(
    () => (profile && currentWeight ? nutritionTargets(profile, currentWeight, today) : null),
    [profile, currentWeight, today],
  );
  const openRoutine = routines.find(r => r.id === openRoutineId) ?? null;
  const exerciseList = useMemo(() => [...exercises.values()], [exercises]);
  // Programme sessions are deliberately not in the library — the Workouts tab
  // shows exactly what it always showed.
  const shown = useMemo(
    () => filterRoutines(libraryRoutines(routines), kindFilter),
    [routines, kindFilter],
  );
  // What the Plan tab shows: an explicit pick, else the running programme,
  // else the first one — so the tab is never blank.
  const activeProgram = useMemo(
    () => findProgram(programs, viewProgramId)
      ?? findProgram(programs, profile?.programId ?? null)
      ?? programs[0] ?? null,
    [programs, profile, viewProgramId],
  );
  const planRoutines = useMemo(
    () => (activeProgram ? programRoutines(routines, activeProgram.id) : new Map<string, Routine>()),
    [routines, activeProgram],
  );

  const onSaveScore = async (routineId: string, date: string, rounds: number, reps: number, note: string) => {
    const ok = await me.write(() => logBenchmark(routineId, date, rounds, reps, note));
    setScoring(null);
    if (!ok) { showToast('Could not save that score.'); return; }
    await me.reload();
    showToast(`Logged ${reps > 0 ? `${rounds} + ${reps}` : rounds}.`);
  };

  /** Shown at once, then confirmed by reading it back. */
  const editProfile = (fn: (p: Profile) => Profile) => {
    me.edit(d => ({ ...d, profile: d.profile && fn(d.profile) }));
    void me.reload();
  };

  const onStartProgram = async () => {
    if (!activeProgram) return;
    // One may be running that could not be read; starting would lose its date.
    if (!me.data) { showToast("Your progress hasn't loaded yet. Try again in a moment."); return; }
    const ok = await me.write(() => setProgram(activeProgram.id, today));
    if (!ok) { showToast('Could not start the programme.'); return; }
    editProfile(p => ({ ...p, programId: activeProgram.id, programStartedOn: today }));
    showToast(`${activeProgram.title} started — week 1.`);
  };

  const onStopProgram = async () => {
    if (!window.confirm('Stop the programme? Your weigh-ins and runs are kept.')) return;
    const ok = await me.write(() => setProgram(null, null));
    if (!ok) { showToast('Could not stop the programme.'); return; }
    editProfile(p => ({ ...p, programId: null, programStartedOn: null }));
    showToast('Programme stopped.');
  };

  const onSaveProfile = async (p: Profile) => {
    const ok = await me.write(() => saveProfile(p));
    if (ok) { editProfile(() => p); setSheet(null); showToast('Profile saved.'); }
    else showToast('Could not save profile.');
  };

  const onSaveWeight = async (kg: number) => {
    const prev = currentWeight;
    const ok = await me.write(() => logBodyweight(today, kg));
    if (!ok) { showToast('Could not save weight.'); return; }
    me.edit(d => ({
      ...d,
      weights: [...d.weights.filter(w => w.date !== today), { date: today, weightKg: kg }]
        .sort((a, b) => a.date.localeCompare(b.date)),
    }));
    void me.reload();
    setSheet(null);
    showToast(prev != null && kg < prev ? motivate('weightDown', daySeed(today)) : 'Weight logged.');
  };

  const onSaveRun = async (date: string, seconds: number, location: string) => {
    const ok = await me.write(() => logRun(date, seconds, location, ''));
    if (!ok) { showToast('Could not save run.'); return; }
    const fresh = await me.reload();
    setSheet(null);
    // A PB only means something once there is a previous time to beat.
    const { latestIsPb } = runStats(fresh?.runs ?? []);
    showToast(latestIsPb ? motivate('runPb', daySeed(date)) : 'Run logged. 🏃');
  };

  const onDeleteRun = async (date: string) => {
    const ok = await me.write(() => deleteRun(date));
    if (!ok) { showToast('Could not delete that run.'); return; }
    me.edit(d => ({ ...d, runs: d.runs.filter(r => r.date !== date) }));
    void me.reload();
  };

  const headerLine = useMemo(() => motivate('open', daySeed(today)), [today]);

  const chrome = (
    <style>{`
      * { box-sizing: border-box; }
      body { margin: 0; background: ${W.bg}; }
      button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid ${W.volt}; outline-offset: 2px; }
      ::-webkit-scrollbar { width: 0; height: 0; }
    `}</style>
  );

  return (
    <div style={{ background: W.bg, minHeight: '100vh', fontFamily: W.body, maxWidth: 520, margin: '0 auto', color: W.text }}>
      {chrome}

      {toast && (
        <div style={{
          position: 'fixed', top: 'calc(14px + env(safe-area-inset-top))', left: '50%', transform: 'translateX(-50%)',
          zIndex: 999, background: W.raised, border: `1px solid ${W.volt}`, color: W.text,
          padding: '11px 18px', borderRadius: 24, fontSize: 13.5, fontWeight: 600,
          boxShadow: '0 4px 24px rgba(0,0,0,0.6)', maxWidth: '92vw', textAlign: 'center',
        } as CSSProperties}>{toast}</div>
      )}

      {detail && <ExerciseDetail exercise={detail} onClose={() => setDetail(null)} />}
      {sheet === 'signin' && <SignInSheet onSignIn={signIn} onClose={() => setSheet(null)} />}
      {sheet === 'profile' && profile && <ProfileSheet profile={profile} onSave={onSaveProfile} onClose={() => setSheet(null)} />}
      {sheet === 'weight' && <BodyweightSheet current={currentWeight} onSave={onSaveWeight} onClose={() => setSheet(null)} />}
      {sheet === 'run' && <RunSheet runs={runs} onSave={onSaveRun} onClose={() => setSheet(null)} />}
      {scoring && (
        <BenchmarkSheet
          title={routines.find(r => r.id === scoring)?.title ?? 'Workout'}
          onSave={(date, rounds, reps, note) => void onSaveScore(scoring, date, rounds, reps, note)}
          onClose={() => setScoring(null)}
        />
      )}

      {/* Header */}
      <div style={{ padding: 'calc(18px + env(safe-area-inset-top)) 16px 12px', borderBottom: `1px solid ${W.border}`, position: 'sticky', top: 0, zIndex: 10, background: `${W.bg}F2`, backdropFilter: 'blur(9px)', WebkitBackdropFilter: 'blur(9px)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontFamily: W.display, fontSize: 27, letterSpacing: '0.04em', color: W.text, lineHeight: 1 }}>
              WORKOUT<span style={{ color: W.volt }}> PLAN</span>
            </div>
            <div style={{ fontSize: 11.5, color: W.sub, marginTop: 4 }}>{headerLine}</div>
          </div>
          <button onClick={personal(openProfile)} aria-label="Profile" style={{ background: 'transparent', border: `1px solid ${W.border}`, borderRadius: 20, padding: '7px 11px', cursor: 'pointer', color: W.muted, display: 'inline-flex' }}>
            <Settings size={16} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: '14px 14px 90px' }}>
        {tab === 'progress'
          ? <LoadNotice load={me} what="your progress" color={W.volt} />
          : <LoadNotice load={library} what="the workouts" color={W.volt} />}
        {/* Which programme is running, and its scores, come from the personal half. */}
        {tab === 'plan' && signedIn && library.data && (
          <LoadNotice load={me} what="your place in the programme" color={W.volt} />
        )}
        {(tab === 'progress' ? signedIn && !me.data : !library.data) || userId === undefined ? (
          (tab === 'progress' ? me : library).state !== 'failed' && (
            <div style={{ color: W.sub, textAlign: 'center', padding: 48 }}>Loading your workouts…</div>
          )
        ) : tab === 'workouts' ? (
          openRoutine ? (
            <WorkoutView
              routine={openRoutine} exercises={exercises}
              onBack={() => setOpenRoutineId(null)}
              onOpenExercise={setDetail}
              onLogRun={personal(() => setSheet('run'))}
            />
          ) : (
            <>
              <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4, marginBottom: 12 }}>
                {(['all', ...KIND_ORDER] as const).map(k => {
                  const on = kindFilter === k;
                  return (
                    <button key={k} onClick={() => setKindFilter(k)} style={{
                      flexShrink: 0, cursor: 'pointer', borderRadius: 20, padding: '6px 14px',
                      fontFamily: W.body, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap',
                      border: `1px solid ${on ? W.volt : W.border}`,
                      background: on ? `${W.volt}1A` : 'transparent',
                      color: on ? W.volt : W.sub,
                    }}>
                      {k === 'all' ? 'All' : KIND_META[k].label}
                    </button>
                  );
                })}
              </div>
              {shown.map(r => (
                <WorkoutCard key={r.id} routine={r} exercises={exercises} onOpen={() => setOpenRoutineId(r.id)} />
              ))}
              {shown.length === 0 && (
                <div style={{ fontSize: 13, color: W.muted, textAlign: 'center', padding: '28px 0' }}>
                  Nothing here yet.
                </div>
              )}
            </>
          )
        ) : tab === 'plan' ? (
          openRoutine ? (
            <WorkoutView
              routine={openRoutine} exercises={exercises}
              onBack={() => setOpenRoutineId(null)}
              onOpenExercise={setDetail}
              onLogRun={personal(() => setSheet('run'))}
            />
          ) : activeProgram ? (
            <ProgramView
              program={activeProgram}
              programs={programs}
              onPickProgram={setViewProgramId}
              benchmarks={benchmarks}
              onLogScore={id => personal(() => setScoring(id))()}
              startedOn={profile?.programId === activeProgram.id ? profile.programStartedOn : null}
              routines={planRoutines}
              exercises={exercises}
              where={where}
              onWhere={setWhere}
              onOpenRoutine={setOpenRoutineId}
              onStart={personal(() => void onStartProgram())}
              onStop={personal(() => void onStopProgram())}
              today={today}
            />
          ) : (
            <div style={{ fontSize: 13, color: W.muted, textAlign: 'center', padding: '28px 0' }}>
              No programme available.
            </div>
          )
        ) : tab === 'exercises' ? (
          <ExerciseLibrary exercises={exerciseList} filter={exFilter} onFilter={setExFilter} onOpen={setDetail} />
        ) : (
          !signedIn ? (
            <div style={{ background: W.surface, border: `1px solid ${W.border}`, borderRadius: 14, padding: 16 }}>
              <SignInForm onSignIn={signIn} />
            </div>
          ) : <>
            <Progress
              weights={weights} runs={runs}
              targetWeight={profile?.targetWeightKg ?? null}
              onLogWeight={() => setSheet('weight')}
              onLogRun={personal(() => setSheet('run'))}
              onDeleteRun={onDeleteRun}
            />
            <EatCard targets={targets} goal={profile?.goal ?? 'recomp'} mealPrepUrl={MEAL_PREP_URL} />
          </>
        )}
      </div>

      {/* Bottom tabs */}
      <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 40, display: 'flex', justifyContent: 'center', gap: 4, padding: '8px 10px calc(8px + env(safe-area-inset-bottom))', background: `${W.bg}F2`, backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', borderTop: `1px solid ${W.border}` }}>
        {([
          { key: 'workouts' as Tab, label: 'Workouts', Icon: LayoutGrid },
          { key: 'plan' as Tab, label: 'Plan', Icon: CalendarRange },
          { key: 'exercises' as Tab, label: 'Exercises', Icon: Dumbbell },
          { key: 'progress' as Tab, label: 'Progress', Icon: BarChart3 },
        ]).map(t => {
          const on = tab === t.key;
          return (
            <button key={t.key} onClick={() => { setTab(t.key); setOpenRoutineId(null); }} style={{ flex: 1, maxWidth: 150, background: on ? `${W.volt}18` : 'transparent', border: 'none', borderRadius: 12, padding: '8px 4px', cursor: 'pointer', color: on ? W.volt : W.muted, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, fontFamily: W.body, fontSize: 11, fontWeight: 700 }}>
              <t.Icon size={19} strokeWidth={on ? 2.4 : 2} /> {t.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
