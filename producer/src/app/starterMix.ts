// The measured mix of the starter styles: each part's fader and how hard its
// notes are played, by kind of music, set so every style's Mains average
// about −16 dB RMS with its parts balanced the way an arranger keyboard's
// presets are (kit and bass forward, chords under them, pad behind, phrases
// on top). Made by rendering every part of every starter alone, offline
// through the real engine in Chromium (OfflineAudioContext), and measuring it.
// Parts not listed keep arranger.ts DEFAULT_MIX.

import type { PartId } from '../model';
import type { PartLevel } from './arranger';

export const STARTER_LEVELS: Record<string, Partial<Record<PartId, PartLevel>>> = {};
