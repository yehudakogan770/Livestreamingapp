// A drum kit drawn as one, to play with fingers or the mouse: kick, snare
// (its rim is the side stick), hi-hat (the middle is closed, the edge is
// open, the pedal under it), three toms, crash, splash and ride (its bell in
// the middle). Harder toward the middle of a drum, as on a real one.

import { useEffect, useRef, useState } from 'react';
import type { Track } from '../model';
import { transport } from '../play/transport';
import { padRepeat, repeating } from '../play/noteRepeat';

interface Zone {
  pitch: number;
  name: string;
}

/** A piece of the kit: where it is and what each part of it plays. */
interface Piece {
  id: string;
  name: string;
  /** Center and radii of what is hit (SVG units). */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  kind: 'drum' | 'kick' | 'cymbal' | 'hat' | 'pedal';
  /** Middle (and, for some, the edge: rim, open hat, ride body). */
  center: Zone;
  edge?: Zone;
  /** How far out the edge starts (0–1 of the radius). */
  edgeFrom?: number;
  /** Drums: the shell's height below the head. */
  shell?: number;
}

const KIT: Piece[] = [
  { id: 'crash', name: 'Crash', cx: 170, cy: 92, rx: 104, ry: 17, kind: 'cymbal', center: { pitch: 49, name: 'Crash' } },
  { id: 'splash', name: 'Splash', cx: 400, cy: 62, rx: 58, ry: 10, kind: 'cymbal', center: { pitch: 57, name: 'Crash 2' } },
  {
    id: 'ride',
    name: 'Ride',
    cx: 642,
    cy: 104,
    rx: 116,
    ry: 19,
    kind: 'cymbal',
    center: { pitch: 53, name: 'Ride bell' },
    edge: { pitch: 51, name: 'Ride' },
    edgeFrom: 0.28,
  },
  {
    id: 'hat',
    name: 'Hi-hat',
    cx: 96,
    cy: 214,
    rx: 78,
    ry: 13,
    kind: 'hat',
    center: { pitch: 42, name: 'Closed hat' },
    edge: { pitch: 46, name: 'Open hat' },
    edgeFrom: 0.6,
  },
  { id: 'tom1', name: 'High tom', cx: 328, cy: 176, rx: 60, ry: 20, kind: 'drum', center: { pitch: 48, name: 'High tom' }, shell: 54 },
  { id: 'tom2', name: 'Mid tom', cx: 476, cy: 176, rx: 64, ry: 21, kind: 'drum', center: { pitch: 45, name: 'Mid tom' }, shell: 58 },
  {
    id: 'snare',
    name: 'Snare',
    cx: 196,
    cy: 296,
    rx: 82,
    ry: 26,
    kind: 'drum',
    center: { pitch: 38, name: 'Snare' },
    edge: { pitch: 37, name: 'Side stick' },
    edgeFrom: 0.8,
    shell: 46,
  },
  { id: 'floor', name: 'Floor tom', cx: 626, cy: 290, rx: 90, ry: 28, kind: 'drum', center: { pitch: 41, name: 'Low tom' }, shell: 104 },
  { id: 'kick', name: 'Kick', cx: 402, cy: 338, rx: 118, ry: 118, kind: 'kick', center: { pitch: 36, name: 'Kick' } },
  { id: 'pedal', name: 'Hi-hat pedal', cx: 96, cy: 418, rx: 46, ry: 26, kind: 'pedal', center: { pitch: 44, name: 'Pedal hat' } },
];

const HOOP = '#9d9da6';
const SHELL = '#34373a';
const SHELL_DARK = '#202224';
const HEAD = '#e4e1d8';
const BRONZE = '#b8933f';
const BRONZE_DARK = '#8d6e2c';
const STAND = '#5b5b63';

export function DrumKit({ track }: { track: Track }) {
  const svg = useRef<SVGSVGElement>(null);
  // What was just hit, to light it for a moment.
  const [lit, setLit] = useState<Record<string, number>>({});

  const strike = (e: React.PointerEvent, piece: Piece) => {
    e.preventDefault();
    e.stopPropagation();
    const box = svg.current!.getBoundingClientRect();
    const vb = svg.current!.viewBox.baseVal;
    const sx = ((e.clientX - box.left) / box.width) * vb.width;
    const sy = ((e.clientY - box.top) / box.height) * vb.height;
    // How far from the middle, 0–1 (the ellipse of what is hit).
    const d = Math.min(1, Math.hypot((sx - piece.cx) / piece.rx, (sy - piece.cy) / piece.ry));
    const zone = piece.edge && d >= (piece.edgeFrom ?? 0.8) ? piece.edge : piece.center;
    const velocity = piece.kind === 'cymbal' || piece.kind === 'hat' ? Math.round(118 - d * 30) : Math.round(127 - d * 45);
    if (repeating(track)) {
      // Note repeat: it strikes on the beat until let go.
      held.current.set(e.pointerId, zone.pitch);
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      padRepeat.down(track, zone.pitch, velocity);
    } else void transport.hit(track, zone.pitch, velocity);
    const stamp = performance.now();
    setLit((l) => ({ ...l, [piece.id]: stamp }));
    setTimeout(() => setLit((l) => (l[piece.id] === stamp ? { ...l, [piece.id]: 0 } : l)), 140);
  };

  const held = useRef(new Map<number, number>());
  useEffect(() => () => held.current.forEach((p) => padRepeat.up(p)), []);
  const letGo = (e: React.PointerEvent) => {
    const p = held.current.get(e.pointerId);
    if (p === undefined) return;
    held.current.delete(e.pointerId);
    padRepeat.up(p);
  };
  const hitProps = (p: Piece) => ({
    onPointerDown: (e: React.PointerEvent) => strike(e, p),
    onPointerUp: letGo,
    onPointerCancel: letGo,
    role: 'button',
    'aria-label': p.edge ? `${p.name} (${p.center.name} in the middle, ${p.edge.name} at the edge)` : p.name,
    style: { cursor: 'pointer' },
  });

  return (
    <div className="kit">
      <svg ref={svg} viewBox="0 0 800 470" preserveAspectRatio="xMidYMid meet" aria-label={`Drum kit: ${track.name}`}>
        {/* Stands, drawn first so the kit sits in front of them. */}
        <g stroke={STAND} strokeWidth="4" strokeLinecap="round" fill="none">
          <path d="M170 96 L170 300 M170 300 L130 360 M170 300 L210 360" />
          <path d="M400 66 L400 160" />
          <path d="M642 108 L700 220 L700 300 M700 300 L670 360 M700 300 L740 360" />
          <path d="M96 222 L96 404" />
          <path d="M196 330 L196 396 M196 396 L162 440 M196 396 L230 440" />
          <path d="M328 210 L372 236 M476 210 L432 236" />
          <path d="M560 360 L560 432 M690 360 L690 432" />
        </g>
        {KIT.map((p) => {
          const on = !!lit[p.id];
          if (p.kind === 'cymbal' || p.kind === 'hat') {
            return (
              <g key={p.id} {...hitProps(p)} data-lit={on}>
                {p.kind === 'hat' && <ellipse cx={p.cx} cy={p.cy + 9} rx={p.rx} ry={p.ry} fill={BRONZE_DARK} />}
                <ellipse cx={p.cx} cy={p.cy} rx={p.rx} ry={p.ry} fill={on ? '#e2c27a' : BRONZE} stroke={BRONZE_DARK} strokeWidth="2" />
                <ellipse cx={p.cx} cy={p.cy} rx={p.rx * 0.62} ry={p.ry * 0.62} fill="none" stroke={BRONZE_DARK} strokeOpacity="0.35" strokeWidth="1.5" />
                <ellipse cx={p.cx} cy={p.cy - 1} rx={p.rx * 0.2} ry={p.ry * 0.42} fill={BRONZE_DARK} />
                {/* A wider invisible target, easier to hit with a finger. */}
                <ellipse cx={p.cx} cy={p.cy} rx={p.rx} ry={Math.max(p.ry, 26)} fill="transparent" />
              </g>
            );
          }
          if (p.kind === 'kick') {
            return (
              <g key={p.id} {...hitProps(p)} data-lit={on}>
                <circle cx={p.cx} cy={p.cy} r={p.rx} fill={SHELL} />
                <circle cx={p.cx} cy={p.cy} r={p.rx - 9} fill={on ? '#ffffff' : HEAD} stroke={HOOP} strokeWidth="6" />
                <circle cx={p.cx} cy={p.cy} r={p.rx * 0.36} fill="none" stroke="#c9c5ba" strokeWidth="2" />
                <path
                  d={`M${p.cx - 40} ${p.cy + p.rx - 4} l-18 22 M${p.cx + 40} ${p.cy + p.rx - 4} l18 22`}
                  stroke={STAND}
                  strokeWidth="5"
                  strokeLinecap="round"
                />
              </g>
            );
          }
          if (p.kind === 'pedal') {
            return (
              <g key={p.id} {...hitProps(p)} data-lit={on}>
                <rect x={p.cx - 22} y={p.cy - 22} width="44" height="52" rx="6" fill={on ? '#77777f' : '#3d3d44'} stroke={STAND} strokeWidth="2" />
                <rect x={p.cx - 14} y={p.cy - 14} width="28" height="30" rx="3" fill="#2a2a2f" />
                <rect x={p.cx - p.rx} y={p.cy - p.ry} width={p.rx * 2} height={p.ry * 2 + 12} fill="transparent" />
              </g>
            );
          }
          const shell = p.shell ?? 50;
          return (
            <g key={p.id} {...hitProps(p)} data-lit={on}>
              <path
                d={`M${p.cx - p.rx} ${p.cy} L${p.cx - p.rx} ${p.cy + shell} A${p.rx} ${p.ry} 0 0 0 ${p.cx + p.rx} ${p.cy + shell} L${p.cx + p.rx} ${p.cy} Z`}
                fill={SHELL}
              />
              <path d={`M${p.cx - p.rx} ${p.cy + shell} A${p.rx} ${p.ry} 0 0 0 ${p.cx + p.rx} ${p.cy + shell}`} fill="none" stroke={HOOP} strokeWidth="4" />
              <rect x={p.cx - p.rx} y={p.cy} width={p.rx * 2} height={shell} fill={SHELL_DARK} opacity="0.25" />
              <ellipse cx={p.cx} cy={p.cy} rx={p.rx} ry={p.ry} fill={on ? '#ffffff' : HEAD} stroke={HOOP} strokeWidth="4" />
            </g>
          );
        })}
        {/* Names under each piece, out of the way of fingers. */}
        <g fontSize="18" fill="#a9a9b2" textAnchor="middle" pointerEvents="none" fontFamily="'Inter Variable', system-ui, sans-serif">
          <text x="170" y="64">
            Crash
          </text>
          <text x="400" y="40">
            Splash
          </text>
          <text x="642" y="74">
            Ride (bell in the middle)
          </text>
          <text x="96" y="186">
            Hi-hat (edge: open)
          </text>
          <text x="196" y="258">
            Snare (edge: rim)
          </text>
          <text x="328" y="146">
            Tom 1
          </text>
          <text x="476" y="146">
            Tom 2
          </text>
          <text x="626" y="252">
            Floor tom
          </text>
          <text x="402" y="343">
            Kick
          </text>
          <text x="96" y="464">
            Pedal
          </text>
        </g>
      </svg>
    </div>
  );
}
