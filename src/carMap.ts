import { Map as MapLibreMap, Marker, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { LngLat } from './lib/geo';
import { geoStatus } from './lib/grab';
import { buildMapStyle, grabTiles } from './lib/mapStyle';
import { SERVER_URL } from './lib/native';

/*
 * The map on the Android Auto car screen. Android draws this page onto the car's
 * screen (android/.../car/CarMapSurface.java) and calls window.otwCar to move it.
 * Google's rules allow only map content here: turn instructions and times go in
 * the car's own template, drawn by Android, not on this page.
 *
 * Stage 4 test: is OTW's web map smooth enough on a car screen? It logs its
 * frame rate as "[car-fps]" so the answer can be read from Android's log.
 */

setWorkerUrl(workerUrl);

declare global {
  interface Window {
    otwCar?: {
      /** The car moved: follow it, pointing the way it's going. */
      move(lng: number, lat: number, heading: number | null): void;
      /** The car screen switched between day and night. */
      theme(dark: boolean): void;
      /** The part of the screen the car's own panels don't cover, in CSS pixels. */
      visible(left: number, top: number, right: number, bottom: number): void;
    };
  }
}

const START: LngLat = [116.0762, 5.9836]; // Kota Kinabalu city centre, until the first GPS fix

async function styleFor(dark: boolean): Promise<string | StyleSpecification> {
  const theme = dark ? 'dark' : 'light';
  const status = await geoStatus().catch(() => ({ grab: false }));
  if (!status.grab) return buildMapStyle(theme);
  // Night drive at night: dark land, soft roads, so the route line stands out.
  if (dark) return buildMapStyle(theme, grabTiles(), 'night');
  return `${SERVER_URL}/api/geo/map/style?scheme=Light&design=Standard`;
}

export async function startCarMap(root: HTMLElement) {
  const params = new URLSearchParams(window.location.search);
  let dark = params.has('dark');
  document.documentElement.style.background = dark ? '#101614' : '#eef0ea';
  root.style.cssText = 'position:fixed;inset:0';

  const map = new MapLibreMap({
    container: root,
    style: await styleFor(dark),
    center: START,
    zoom: 16.5,
    pitch: 45,
    interactive: false,
    attributionControl: { compact: true },
    fadeDuration: 0,
  });

  const arrow = document.createElement('div');
  arrow.style.cssText =
    'width:0;height:0;border-left:14px solid transparent;border-right:14px solid transparent;border-bottom:34px solid #0B5F52;filter:drop-shadow(0 0 3px #fff)';
  const car = new Marker({ element: arrow, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(START).addTo(map);

  window.otwCar = {
    move(lng, lat, heading) {
      car.setLngLat([lng, lat]);
      if (heading != null) car.setRotation(heading);
      map.easeTo({ center: [lng, lat], bearing: heading ?? map.getBearing(), duration: 1000, easing: (t) => t });
    },
    theme(next) {
      if (next === dark) return;
      dark = next;
      document.documentElement.style.background = dark ? '#101614' : '#eef0ea';
      void styleFor(dark).then((style) => map.setStyle(style));
    },
    visible(left, top, right, bottom) {
      // Keep the car in the middle of what the driver can see.
      map.setPadding({ left, top, right: window.innerWidth - right, bottom: window.innerHeight - bottom });
    },
  };

  // Frame rate while the map is moving, for the stage 4 test.
  let frames = 0;
  let since = performance.now();
  const tick = () => {
    frames++;
    const now = performance.now();
    if (now - since >= 5000) {
      console.log(`[car-fps] ${((frames * 1000) / (now - since)).toFixed(1)} fps, ${window.innerWidth}x${window.innerHeight}`);
      frames = 0;
      since = now;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
