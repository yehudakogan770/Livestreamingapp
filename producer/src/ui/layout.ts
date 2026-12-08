// Screen size: phones get a layout made for one hand and fingers.

import { useSyncExternalStore } from 'react';

const PHONE = '(max-width: 700px)';
const TOUCH = '(pointer: coarse)';

function media(q: string) {
  const subscribe = (l: () => void) => {
    if (typeof matchMedia === 'undefined') return () => {};
    const m = matchMedia(q);
    m.addEventListener('change', l);
    return () => m.removeEventListener('change', l);
  };
  const get = () => typeof matchMedia !== 'undefined' && matchMedia(q).matches;
  return () => useSyncExternalStore(subscribe, get, () => false);
}

/** A phone-sized screen (or a very narrow window). */
export const usePhone = media(PHONE);
/** Fingers rather than a mouse. */
export const useTouch = media(TOUCH);
/** Narrower than a wide computer screen (a tablet, a small laptop window). */
export const useCompact = media('(max-width: 1180px)');
/** Too small for the list of parts (a phone, or any screen held on its side): parts get a one-line chooser. */
export const useCompactParts = media('(max-width: 700px), (max-height: 520px)');
/**
 * The keys on a phone: held upright there is no room for keys big enough to
 * play, so a hint asks to turn it sideways; held sideways the keys are big.
 */
export const PHONE_UPRIGHT = '(max-width: 600px) and (orientation: portrait) and (pointer: coarse)';
export const PHONE_SIDEWAYS = '(max-height: 500px) and (orientation: landscape) and (pointer: coarse)';
/** A phone held upright: the keys give way to "Turn your phone sideways". */
export const usePhoneUpright = media(PHONE_UPRIGHT);
/** A phone held sideways: fewer, bigger keys, as tall as the screen allows. */
export const usePhoneSideways = media(PHONE_SIDEWAYS);
/** A phone either way up (the key sizes too small for fingers are left out). */
export const usePhoneKeys = media(`${PHONE_UPRIGHT}, ${PHONE_SIDEWAYS}`);
