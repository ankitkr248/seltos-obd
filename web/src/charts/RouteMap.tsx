// Route coloured by speed (Leaflet + OpenStreetMap). Loaded only when the Route map page opens.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { series } from '../theme/colors';
import { bandFor, SPEED_BANDS } from './speedBands';

export interface RoutePoint {
  lat: number;
  lon: number;
  speed: number | null;
}

export default function RouteMap(props: { points: RoutePoint[] }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current || props.points.length < 2) return;
    const map = L.map(host.current, { zoomControl: true, attributionControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    // One polyline per run of points in the same speed band.
    let run: L.LatLngExpression[] = [];
    let band = bandFor(props.points[0].speed);
    const flush = () => {
      if (run.length > 1) L.polyline(run, { color: SPEED_BANDS[band].color, weight: 5, opacity: 0.95 }).addTo(map);
    };
    for (const p of props.points) {
      const b = bandFor(p.speed);
      run.push([p.lat, p.lon]);
      if (b !== band) {
        flush();
        run = [[p.lat, p.lon]];
        band = b;
      }
    }
    flush();
    const start = props.points[0];
    const end = props.points[props.points.length - 1];
    L.circleMarker([start.lat, start.lon], { radius: 7, color: '#fff', weight: 2, fillColor: series[0], fillOpacity: 1 }).bindTooltip('Start').addTo(map);
    L.circleMarker([end.lat, end.lon], { radius: 7, color: '#fff', weight: 2, fillColor: series[3], fillOpacity: 1 }).bindTooltip('End').addTo(map);
    map.fitBounds(L.latLngBounds(props.points.map((p) => [p.lat, p.lon] as [number, number])), { padding: [24, 24] });
    return () => {
      map.remove();
    };
  }, [props.points]);

  return <div ref={host} className="h-[420px] w-full overflow-hidden rounded-xl" role="region" aria-label="Route map" />;
}
