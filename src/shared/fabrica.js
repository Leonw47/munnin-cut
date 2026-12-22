// Fábricas de projeto, faixas e clipes (sem depender da janela: usadas pelo editor, pelos modelos e pelos testes).
import { RATIOS, DEFAULT_TEXT } from './defs.js';
import { uid, MIN_CLIP } from './timeline.js';
import { DEFAULT_SHAPE } from '../engine/shapes.js';

export function newTrack(kind, main = false) {
  return { id: uid('t'), kind, main, clips: [], muted: false, hidden: false, locked: false };
}

export function createProject(ratioId = '16:9') {
  const r = RATIOS.find((x) => x.id === ratioId) || RATIOS[1];
  const size = r.id === 'original' ? { w: 1920, h: 1080 } : { w: r.w, h: r.h };
  const now = new Date();
  return {
    version: 1,
    id: uid('p'),
    name: `Projeto ${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
    createdAt: now.getTime(),
    updatedAt: now.getTime(),
    ratio: r.id,
    width: size.w,
    height: size.h,
    fps: 30,
    background: { type: 'color', color: '#000000', blur: 0.03 },
    media: [],
    tracks: [newTrack('video', true)],
  };
}

const baseVisual = () => ({
  transform: { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false },
  opacity: 1,
  animIn: { id: 'none', duration: 0.5 },
  animOut: { id: 'none', duration: 0.5 },
});

export function newMediaClip(m, extra = {}) {
  return {
    id: uid('c'),
    type: m.type,
    mediaId: m.id,
    start: 0,
    in: 0,
    duration: m.type === 'image' ? 4 : Math.max(MIN_CLIP, m.duration || 4),
    speed: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    ...baseVisual(),
    crop: { l: 0, t: 0, r: 0, b: 0 },
    fit: 'contain',
    bg: null,
    adjust: {},
    filter: { id: 'none', intensity: 100 },
    transition: null,
    ...extra,
  };
}

export function newTextClip(style = {}, extra = {}) {
  return {
    id: uid('c'), type: 'text', start: 0, duration: 3, ...baseVisual(),
    text: { ...structuredClone(DEFAULT_TEXT), ...structuredClone(style) },
    ...extra,
  };
}

export function newShapeClip(preset = {}, extra = {}) {
  const shape = { ...structuredClone(DEFAULT_SHAPE), ...structuredClone(preset) };
  return { id: uid('c'), type: 'shape', start: 0, duration: 4, ...baseVisual(), shape, ...extra };
}

export function newEffectClip(kind, id, extra = {}) {
  return { id: uid('c'), type: 'effect', start: 0, duration: 3, effect: { kind, id, intensity: 100 }, ...extra };
}
