import { useEffect, useMemo, useRef, useState } from 'react';
import type { Route } from '../lib/api';
import { prepareRoute, progressAt, type Progress } from '../lib/drive';
import { cumulative, pointAlong, type LngLat } from '../lib/geo';

export type { Progress };

/** Where the driver is on the route and what comes next (worked out in lib/drive.ts). */
export function useNavProgress(route: Route | null, position: LngLat | null): Progress | null {
  const prepared = useMemo(() => (route ? prepareRoute(route) : null), [route]);
  return useMemo(
    () => (route && prepared && position ? progressAt(route, prepared, position) : null),
    [route, prepared, position],
  );
}

/**
 * Pretends to drive along the route. Used on laptops (no GPS) and with ?sim in
 * the address, so the navigation screen can be tested without leaving the house.
 */
export function useSimulatedDrive(route: Route | null, active: boolean, speedMultiplier: number) {
  const [state, setState] = useState<{ coord: LngLat; heading: number } | null>(null);
  const along = useRef(0);
  const cum = useMemo(() => (route ? cumulative(route.coords) : null), [route]);

  useEffect(() => {
    along.current = 0;
    setState(route && cum ? pointAlong(route.coords, cum, 0) : null);
  }, [route, cum]);

  useEffect(() => {
    if (!active || !route || !cum) return;
    const metresPerTick = 12 * 0.5 * speedMultiplier; // ~43 km/h at ×1
    const id = window.setInterval(() => {
      along.current = Math.min(cum[cum.length - 1], along.current + metresPerTick);
      setState(pointAlong(route.coords, cum, along.current));
    }, 500);
    return () => window.clearInterval(id);
  }, [active, route, cum, speedMultiplier]);

  return active ? state : null;
}
