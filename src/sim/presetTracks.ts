import type { Point } from "./Track";

/**
 * Catmull-Rom spline interpolation for smooth closed racing tracks.
 */
function sampleClosedSpline(waypoints: readonly Point[], stepDistance: number): Point[] {
  const n = waypoints.length;
  const result: Point[] = [];

  for (let i = 0; i < n; i++) {
    const p0 = waypoints[(i - 1 + n) % n];
    const p1 = waypoints[i];
    const p2 = waypoints[(i + 1) % n];
    const p3 = waypoints[(i + 2) % n];

    const segLength = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const steps = Math.max(4, Math.round(segLength / stepDistance));

    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;

      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

      result.push({ x, y });
    }
  }

  return result;
}

/**
 * Smooth high-speed oval track.
 */
function createOval(): Point[] {
  const waypoints: Point[] = [
    { x: 300, y: 480 },
    { x: 500, y: 480 },
    { x: 700, y: 480 },
    { x: 860, y: 400 },
    { x: 860, y: 200 },
    { x: 700, y: 120 },
    { x: 500, y: 120 },
    { x: 300, y: 120 },
    { x: 140, y: 200 },
    { x: 140, y: 400 },
  ];
  return sampleClosedSpline(waypoints, 12);
}

/**
 * Grand Prix circuit with a long straight, sweeping turns, and chicanes.
 */
function createGrandPrix(): Point[] {
  const waypoints: Point[] = [
    { x: 220, y: 540 },
    { x: 500, y: 540 },
    { x: 780, y: 540 },
    { x: 900, y: 460 },
    { x: 900, y: 340 },
    { x: 780, y: 240 },
    { x: 660, y: 270 },
    { x: 540, y: 150 },
    { x: 360, y: 130 },
    { x: 200, y: 180 },
    { x: 130, y: 290 },
    { x: 200, y: 390 },
    { x: 140, y: 470 },
  ];
  return sampleClosedSpline(waypoints, 12);
}

/**
 * Technical circuit with sharper turns and varying radius.
 */
function createTechnical(): Point[] {
  const waypoints: Point[] = [
    { x: 200, y: 500 },
    { x: 450, y: 500 },
    { x: 720, y: 500 },
    { x: 840, y: 420 },
    { x: 760, y: 330 },
    { x: 580, y: 330 },
    { x: 580, y: 230 },
    { x: 780, y: 210 },
    { x: 780, y: 110 },
    { x: 420, y: 110 },
    { x: 270, y: 180 },
    { x: 270, y: 340 },
    { x: 150, y: 410 },
  ];
  return sampleClosedSpline(waypoints, 12);
}

export type PresetTrack = {
  id: string;
  name: string;
  getPoints: () => Point[];
};

export const PRESET_TRACKS: PresetTrack[] = [
  { id: "grand-prix", name: "Grand Prix", getPoints: createGrandPrix },
  { id: "oval", name: "Speedway Oval", getPoints: createOval },
  { id: "technical", name: "Technical", getPoints: createTechnical },
];

