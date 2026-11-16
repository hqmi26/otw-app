import type { Route } from './api';
import { cumulative, pointAlong, snapToLine, type LngLat } from './geo';
import { aheadPhrase, hazardPhrase, instruction, nextAction, PHRASES, thenText, worthSaying, type Lang } from './instructions';
import type { HazardReport, HazardType } from './models';

/*
 * The drive itself, apart from any screen: where the car is on the route, what
 * to say and when, how long is left, when to look for a new route, and which
 * hazard is ahead. Plain functions with no React in them, so the phone's drive
 * screen and the car's screen (Android Auto) are worked out the same way.
 * src/hooks/useDrive.ts runs them during a trip.
 */

// --- Where the car is on the route ---

export interface Progress {
  /** Index into route.steps of the next manoeuvre. */
  stepIndex: number;
  /** Metres to that manoeuvre. */
  toManeuver: number;
  /** Metres left to the destination. */
  remaining: number;
  /** Seconds left, scaled from the route's estimate (no traffic). */
  remainingTime: number;
  /** Metres of the route already driven. */
  covered: number;
  offRoute: boolean;
  arrived: boolean;
  /**
   * The car's spot on the route and the road's direction there, when GPS puts
   * it close enough to trust. Lets the arrow sit on the road and keeps the map
   * steady while GPS wobbles (e.g. standing still indoors).
   */
  onRoad: { coord: LngLat; heading: number } | null;
}

const OFF_ROUTE_M = 45;
const SNAP_M = 30;
const ARRIVED_M = 25;
/** Parked off the road at the destination still counts, but further than this is overshooting it. */
const ARRIVED_NEAR_M = 150;

/** What's worked out once per route: distances along it, to each point and to each turn. */
export interface PreparedRoute {
  cum: number[];
  stepAlong: number[];
  total: number;
}

export function prepareRoute(route: Route): PreparedRoute {
  const cum = cumulative(route.coords);
  const stepAlong = route.steps.map((s) => snapToLine(s.location, route.coords, cum).along);
  return { cum, stepAlong, total: cum[cum.length - 1] };
}

/** Where the driver is on the route and what comes next. */
export function progressAt(route: Route, prepared: PreparedRoute, position: LngLat): Progress {
  const snap = snapToLine(position, route.coords, prepared.cum);
  let next = prepared.stepAlong.findIndex((a, i) => i > 0 && a > snap.along + 8);
  if (next === -1) next = route.steps.length - 1;
  const remaining = Math.max(0, prepared.total - snap.along);
  return {
    stepIndex: next,
    toManeuver: Math.max(0, prepared.stepAlong[next] - snap.along),
    remaining,
    remainingTime: route.duration * (remaining / Math.max(1, prepared.total)),
    covered: snap.along,
    offRoute: snap.offset > OFF_ROUTE_M,
    arrived: remaining < ARRIVED_M && snap.offset < ARRIVED_NEAR_M,
    onRoad: snap.offset <= SNAP_M ? pointAlong(route.coords, prepared.cum, snap.along) : null,
  };
}

/** The stop counts as done once the route's "stop" turn is behind the car. */
export function stopPassed(route: Route, progress: Progress): boolean {
  return !route.steps.some((s, i) => s.type === 'stop' && i >= progress.stepIndex);
}

// --- What to say ---

/** Lines already said on this trip, so each is said once. Cleared when the route changes. */
export type Said = Set<string>;

/** A turn is said ahead of it, then again just before it. */
const SAY_AHEAD_M = 400;
const SAY_NOW_M = 60;

/** The line said when the trip starts: "Jom! Let's go." and the first instruction. */
export function startLine(route: Route, lang: Lang): string {
  const first = route.steps[0] ? ` ${instruction(route.steps[0], lang)}.` : '';
  return `${PHRASES.start[lang]}${first}`;
}

/**
 * The turn line to say now, if any, and marks it as said: once ~400 m before a
 * turn, once just before it, and "you have arrived" once. Steps that only say
 * "carry on" are skipped, so the distance counts on to the next real turn.
 */
export function turnLine(route: Route, progress: Progress, said: Said, lang: Lang): string | null {
  if (progress.arrived) {
    if (said.has('arrived')) return null;
    said.add('arrived');
    return PHRASES.arrived[lang];
  }
  const { index, distance: toTurn } = nextAction(route.steps, progress.stepIndex, progress.toManeuver);
  const step = route.steps[index];
  if (!step || index === 0 || !worthSaying(step)) return null;
  const far = `${index}-far`;
  const near = `${index}-near`;
  if (toTurn < SAY_NOW_M && !said.has(near)) {
    said.add(near);
    said.add(far);
    // The arrival itself is said once, above.
    return step.type !== 'arrive' ? instruction(step, lang) : null;
  }
  if (toTurn < SAY_AHEAD_M && !said.has(far)) {
    said.add(far);
    return aheadPhrase(toTurn, step, lang);
  }
  return null;
}

// --- How long is left ---

/** How the trip has really gone so far: when and where the pace was first measured. */
export interface Pace {
  t: number;
  covered: number;
}

/**
 * Seconds left. The route's estimate is adjusted twice: by `rush`, for the usual
 * Malaysian rush hours when the trip started (1 when the route already includes
 * traffic), and then by how fast the trip is really going compared with the plan.
 * Returns the pace to keep for next time.
 */
export function remainingSeconds(o: {
  route: Route;
  progress: Progress;
  rush: number;
  pace: Pace | null;
  now: number;
  /** A demo drive's pace means nothing. */
  simulated: boolean;
}): { seconds: number; pace: Pace | null } {
  const planned = o.progress.remainingTime * o.rush;
  if (o.simulated) return { seconds: planned, pace: o.pace };
  if (!o.pace) return { seconds: planned, pace: { t: o.now, covered: o.progress.covered } };
  const drivenM = o.progress.covered - o.pace.covered;
  const elapsedS = (o.now - o.pace.t) / 1000;
  const expectedS = (o.route.duration * o.rush * drivenM) / Math.max(1, o.route.distance);
  // Trust the real pace only once there's enough of it (≥400 m and a minute), and more as the trip goes on.
  if (drivenM < 400 || elapsedS < 60 || expectedS <= 0) return { seconds: planned, pace: o.pace };
  const ratio = Math.min(3, Math.max(0.6, elapsedS / expectedS));
  const weight = Math.min(1, drivenM / 3000);
  return { seconds: planned * (1 + (ratio - 1) * weight), pace: o.pace };
}

// --- When to look for a new route ---

/** Off the route for this many GPS fixes in a row… */
const OFF_ROUTE_FIXES = 3;
/** …and at least this long since the last new route. */
const REROUTE_GAP_MS = 10_000;

/** Counts fixes off the route; says when it's time for a new route (and starts counting again). */
export function offRouteCheck(
  count: number,
  offRoute: boolean,
  now: number,
  lastReroute: number,
): { count: number; reroute: boolean } {
  const next = offRoute ? count + 1 : 0;
  if (next < OFF_ROUTE_FIXES || now - lastReroute < REROUTE_GAP_MS) return { count: next, reroute: false };
  return { count: 0, reroute: true };
}

// --- Hazards on the road ahead ---

/** A report this close to the route counts as on it. */
const HAZARD_ON_ROUTE_M = 40;
/** Shown as a chip from this far ahead… */
const HAZARD_SHOW_M = 1500;
/** …and said once, from this far ahead. */
const HAZARD_SAY_M = 600;

export interface HazardAhead {
  report: HazardReport;
  distance: number;
}

/** The reports on this route, with how far along it each one is. */
export function hazardsOnRoute(
  route: Route,
  prepared: PreparedRoute,
  reports: HazardReport[],
): { report: HazardReport; along: number }[] {
  return reports.flatMap((report) => {
    const snap = snapToLine(report.coord, route.coords, prepared.cum);
    return snap.offset < HAZARD_ON_ROUTE_M ? [{ report, along: snap.along }] : [];
  });
}

/** The nearest report on the road ahead, if one is close enough to show. */
export function hazardAhead(onRoute: { report: HazardReport; along: number }[], covered: number): HazardAhead | null {
  let nearest: HazardAhead | null = null;
  for (const { report, along } of onRoute) {
    const d = along - covered;
    if (d > 30 && d < HAZARD_SHOW_M && (!nearest || d < nearest.distance)) nearest = { report, distance: d };
  }
  return nearest;
}

/** The warning to say now, if any, and marks it as said. */
export function hazardLine(ahead: HazardAhead | null, said: Said, lang: Lang): string | null {
  if (!ahead || ahead.distance > HAZARD_SAY_M) return null;
  const key = `hazard-${ahead.report.id}`;
  if (said.has(key)) return null;
  said.add(key);
  return hazardPhrase(ahead.report.type, ahead.distance, lang);
}

// --- The trip in a few lines, for screens that aren't the phone's ---

/**
 * What a car screen, a dashboard or a notification shows during a trip: the
 * same as the phone's turn card and time line.
 */
export interface TripSummary {
  arrived: boolean;
  /** The next thing to do, with "carry on" steps skipped, like the voice. */
  next: { text: string; type: string; modifier?: string; distance: number };
  /** "Then turn left…", or null when the next thing is arriving. */
  then: string | null;
  /** Metres left. */
  remaining: number;
  /** Seconds left. */
  remainingTime: number;
  /** When the car should arrive, in ms since 1970. */
  arriveAt: number;
  rerouting: boolean;
  hazard: { type: HazardType; distance: number } | null;
}

export function tripSummary(o: {
  route: Route;
  progress: Progress;
  remainingTime: number;
  now: number;
  lang: Lang;
  rerouting: boolean;
  hazard: HazardAhead | null;
}): TripSummary {
  const steps = o.route.steps;
  const next = nextAction(steps, o.progress.stepIndex, o.progress.toManeuver);
  const step = steps[next.index];
  const then = next.index + 1 < steps.length ? steps[nextAction(steps, next.index + 1, 0).index] : undefined;
  return {
    arrived: o.progress.arrived,
    next: { text: instruction(step, o.lang), type: step.type, modifier: step.modifier, distance: next.distance },
    then: then && then.type !== 'arrive' ? thenText(then, o.lang) : null,
    remaining: o.progress.remaining,
    remainingTime: o.remainingTime,
    arriveAt: o.now + o.remainingTime * 1000,
    rerouting: o.rerouting,
    hazard: o.hazard && { type: o.hazard.report.type, distance: o.hazard.distance },
  };
}
