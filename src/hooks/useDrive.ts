import { useEffect, useMemo, useRef, useState } from 'react';
import { getRoutes, type Place, type Route } from '../lib/api';
import {
  hazardAhead,
  hazardLine,
  hazardsOnRoute,
  offRouteCheck,
  prepareRoute,
  progressAt,
  remainingSeconds,
  startLine,
  stopPassed,
  tripSummary,
  turnLine,
  type Pace,
  type Said,
  type TripSummary,
} from '../lib/drive';
import { rushHourFactor } from '../lib/eta';
import { distance, formatClock, formatDistance, formatDuration, type LngLat } from '../lib/geo';
import { PHRASES, type Lang } from '../lib/instructions';
import type { HazardReport } from '../lib/models';
import { isNativeApp, OtwDrive } from '../lib/native';
import { speak } from '../lib/voice';
import { useSimulatedDrive } from './useNavigation';

/** Closer than this to the stop (e.g. parked at the school gate) counts as having reached it. */
const AT_STOP_M = 150;

interface Options {
  /** A trip is being guided (the phone's drive screen is the base screen). */
  active: boolean;
  /** The phone's GPS, or null without a fix. */
  realPos: LngLat | null;
  /** Pretend to drive (no GPS, or ?sim). */
  simulate: boolean;
  /** How much faster than real the pretend drive goes. */
  demoSpeed: number;
  destination: Place | null;
  /** The stop on the way, if any. A new route keeps going through it. */
  stop: Place | null;
  setStop: (stop: Place | null) => void;
  muted: boolean;
  lang: Lang;
  /** Hazard reports nearby; the ones on the road ahead are shown and said. */
  reports: HazardReport[];
}

/**
 * Runs a trip with the plain rules in lib/drive.ts: follows the car along the
 * route, says the turns and hazards, keeps the time left, finds a new route when
 * the car leaves this one, and (in the Android app) keeps it all going with the
 * screen off. Screens only show what this returns.
 */
export function useDrive(o: Options) {
  const [route, setRoute] = useState<Route | null>(null);
  const [rerouting, setRerouting] = useState(false);
  const said = useRef<Said>(new Set());
  const pace = useRef<Pace | null>(null);
  const rush = useRef(1);
  const offRouteCount = useRef(0);
  const lastReroute = useRef(0);

  // --- Where the car is ---
  const sim = useSimulatedDrive(route, o.simulate, o.demoSpeed);
  const position = o.simulate ? (sim?.coord ?? null) : o.realPos;
  const prepared = useMemo(() => (route ? prepareRoute(route) : null), [route]);
  const guided = o.active ? route : null;
  const progress = useMemo(
    () => (guided && prepared && position ? progressAt(guided, prepared, position) : null),
    [guided, prepared, position],
  );
  const shownStop = o.active && route && progress && stopPassed(route, progress) ? null : o.stop;

  // --- Turns ---
  useEffect(() => {
    if (!o.active || !progress || !route || o.muted) return;
    const line = turnLine(route, progress, said.current, o.lang);
    if (line) speak(line, o.lang);
  }, [o.active, progress, route, o.muted, o.lang]);

  // --- Time left ---
  let remainingTime: number | null = null;
  if (progress && route) {
    const left = remainingSeconds({
      route,
      progress,
      rush: rush.current,
      pace: pace.current,
      now: Date.now(),
      simulated: o.simulate,
    });
    pace.current = left.pace;
    remainingTime = left.seconds;
  }

  // --- A new route when the car leaves this one ---
  useEffect(() => {
    if (!o.active || o.simulate || !progress || !o.destination || !o.realPos || rerouting) return;
    const check = offRouteCheck(offRouteCount.current, progress.offRoute, Date.now(), lastReroute.current);
    offRouteCount.current = check.count;
    if (!check.reroute) return;
    lastReroute.current = Date.now();
    setRerouting(true);
    // Still on the way to the stop: the new route goes through it too.
    const via = shownStop && distance(o.realPos, shownStop.coord) > AT_STOP_M ? shownStop : null;
    const { muted, lang, setStop } = o;
    getRoutes(o.realPos, o.destination.coord, undefined, via, false)
      .then((list) => {
        said.current.clear();
        pace.current = null;
        setRoute(list[0]);
        if (!via) setStop(null);
        if (!muted) speak(PHRASES.rerouted[lang], lang);
      })
      .catch(() => {
        // Keep the old route; try again on the next fixes.
      })
      .finally(() => setRerouting(false));
  }, [o.active, o.simulate, progress, o.destination, shownStop, o.realPos, rerouting, o.muted, o.lang]);

  // --- Hazards on the road ahead: a chip from 1.5 km, and the voice once at ~600 m ---
  const onRoute = useMemo(
    () => (route && prepared ? hazardsOnRoute(route, prepared, o.reports) : []),
    [route, prepared, o.reports],
  );
  const ahead = o.active && progress ? hazardAhead(onRoute, progress.covered) : null;
  useEffect(() => {
    if (o.muted) return;
    const line = hazardLine(ahead, said.current, o.lang);
    // Queued behind any turn instruction instead of cutting it off.
    if (line) speak(line, o.lang, { queue: true });
  }, [ahead, o.muted, o.lang]);

  // --- The trip in a few lines, for the car screen and the Android notification ---
  const summary =
    route && progress && remainingTime != null
      ? tripSummary({ route, progress, remainingTime, now: Date.now(), lang: o.lang, rerouting, hazard: ahead })
      : null;

  // The Android app: keep GPS and voice going for the whole trip, even with the
  // screen off or another app open. A demo drive has no GPS to keep.
  const tripName = o.destination?.name;
  const service = isNativeApp && o.active && !o.simulate;
  useEffect(() => {
    if (!service) return;
    void OtwDrive.startTrip({ title: 'OTW is guiding your trip', text: tripName ? `To ${tripName}` : '' }).catch(() => {
      // Android refused (location taken away, say): the trip still works while OTW is on screen.
    });
    return () => void OtwDrive.stopTrip().catch(() => {});
  }, [service, tripName]);
  // Its notification shows the next turn and the time left, so a glance at a locked phone is enough.
  const notice = service && summary ? noticeFor(summary, tripName, o.lang) : null;
  const noticeTitle = notice?.title;
  const noticeText = notice?.text;
  useEffect(() => {
    if (noticeTitle == null || noticeText == null) return;
    void OtwDrive.updateTrip({ title: noticeTitle, text: noticeText }).catch(() => {});
  }, [noticeTitle, noticeText]);

  return {
    route,
    /** A demo drive's car, or null. */
    sim,
    /** Where the car is: GPS, or the demo drive. */
    position,
    prepared,
    progress,
    /** Seconds left, adjusted for rush hour and the real pace. */
    remainingTime,
    rerouting,
    hazardAhead: ahead,
    /** The stop, until the car has passed it. */
    shownStop,
    summary,
    /** Starts guiding along `route`, and says the first line. */
    start(next: Route) {
      said.current.clear();
      pace.current = null;
      rush.current = next.traffic ? 1 : rushHourFactor(new Date());
      setRoute(next);
      if (!o.muted) speak(startLine(next, o.lang), o.lang);
    },
    /** Forgets the trip. */
    clear() {
      setRoute(null);
    },
    /** A new route from `from` through `place`. Rejects if none is found; the trip then carries on as it was. */
    addStop(place: Place, from: LngLat): Promise<void> {
      const destination = o.destination;
      if (!destination) return Promise.resolve();
      setRerouting(true);
      lastReroute.current = Date.now();
      const { muted, lang, setStop } = o;
      return getRoutes(from, destination.coord, undefined, place, false)
        .then((list) => {
          said.current.clear();
          pace.current = null;
          setStop(place);
          setRoute(list[0]);
          if (!muted) speak(PHRASES.stopAdded[lang], lang);
        })
        .finally(() => setRerouting(false));
    },
  };
}

/** The Android notification during a trip: the next turn, then where to and when. */
function noticeFor(s: TripSummary, to: string | undefined, lang: Lang) {
  const where = to ? `${lang === 'ms' ? 'Ke' : 'To'} ${to} · ` : '';
  if (s.arrived) return { title: lang === 'ms' ? 'Dah sampai!' : 'You have arrived', text: to ?? '' };
  const title = s.next.type === 'arrive' ? s.next.text : `${formatDistance(s.next.distance)} · ${s.next.text}`;
  const arrive = `${lang === 'ms' ? 'sampai' : 'arrive'} ${formatClock(new Date(s.arriveAt))}`;
  return { title, text: `${where}${formatDuration(s.remainingTime)} · ${arrive}` };
}
