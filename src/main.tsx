import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles.css';
import { isCarScreen } from './lib/native';
import App from './App';

const root = document.getElementById('root')!;

if (isCarScreen) {
  // The Android Auto car screen's map: just the map, moved by Android.
  void import('./carMap').then((m) => m.startCarMap(root));
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
