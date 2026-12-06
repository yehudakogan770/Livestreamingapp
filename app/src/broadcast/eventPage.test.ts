import { describe, expect, it } from 'vitest';
import { embedCode, fromLocalInput, pageUrl, slugFrom, slugProblem, toLocalInput, youtubeId } from './eventPage';
// The public page's own logic (docs/event.js, served as is by the website).
import { colors, countdownText, phase, slugFrom as slugFromPath } from '../../../docs/event.js';

describe('event page link names', () => {
  it('accepts plain names and explains the rest', () => {
    expect(slugProblem('spring-gala-2030')).toBeNull();
    expect(slugProblem('ab')).toMatch(/3 to 40/);
    expect(slugProblem('Spring')).toMatch(/lowercase/);
    expect(slugProblem('a--b')).toMatch(/3 to 40/);
    expect(slugProblem('-gala')).toMatch(/3 to 40/);
    expect(slugProblem('planner')).toMatch(/taken/);
  });

  it('makes one from the event name', () => {
    expect(slugFrom('Spring Gala 2030!')).toBe('spring-gala-2030');
    expect(slugFrom('Café Night')).toBe('cafe-night');
    expect(slugFrom('A')).toBe('');
    expect(slugFrom('x'.repeat(60))).toHaveLength(40);
  });

  it('builds the link and the code for the event’s own website', () => {
    expect(pageUrl('gala')).toBe('https://lumoraproduction.com/gala');
    expect(embedCode('gala')).toContain('src="https://lumoraproduction.com/gala?embed"');
  });
});

describe('YouTube videos', () => {
  it('finds the id in any kind of YouTube link', () => {
    const id = 'dQw4w9WgXcQ';
    for (const link of [
      id,
      `https://www.youtube.com/watch?v=${id}&t=3`,
      `youtube.com/live/${id}?feature=share`,
      `https://youtu.be/${id}`,
      `https://www.youtube-nocookie.com/embed/${id}`,
      `https://m.youtube.com/watch?v=${id}`,
    ])
      expect(youtubeId(link)).toBe(id);
    expect(youtubeId('https://vimeo.com/123')).toBeNull();
    expect(youtubeId('not a video')).toBeNull();
    expect(youtubeId('')).toBeNull();
  });
});

describe('start times', () => {
  it('round-trips through the date-and-time box', () => {
    const iso = fromLocalInput('2030-05-01T19:30');
    expect(iso).not.toBeNull();
    expect(toLocalInput(iso)).toBe('2030-05-01T19:30');
    expect(fromLocalInput('')).toBeNull();
    expect(toLocalInput(null)).toBe('');
  });
});

describe('the public page', () => {
  const start = '2030-05-01T19:00:00Z';
  const at = Date.parse(start);

  it('reads the link name from the address', () => {
    expect(slugFromPath('/Spring-Gala')).toBe('spring-gala');
    expect(slugFromPath('/spring-gala/')).toBe('spring-gala');
    expect(slugFromPath('/a/b')).toBeNull();
    expect(slugFromPath('/')).toBeNull();
    expect(slugFromPath('/x')).toBeNull();
  });

  it('counts down in minutes, then seconds near the start', () => {
    expect(countdownText(start, at - 20 * 60_000)).toBe('Starts in 20 min');
    expect(countdownText(start, at - 90 * 60_000)).toBe('Starts in 1 hr 30 min');
    expect(countdownText(start, at - 2 * 3600_000)).toBe('Starts in 2 hr');
    expect(countdownText(start, at - 3 * 86_400_000)).toBe('Starts in 3 days');
    expect(countdownText(start, at - 125_000)).toBe('Starts in 2:05');
    expect(countdownText(start, at)).toBe('Starting now');
    expect(countdownText(null, at)).toBeNull();
  });

  it('goes from the countdown to the video to the thank-you', () => {
    const page = { starts_at: start, video: 'dQw4w9WgXcQ', live: false };
    expect(phase(page, at - 1000)).toBe('soon');
    expect(phase(page, at + 1000)).toBe('live');
    expect(phase(page, at + 7 * 3600_000)).toBe('over');
    // The crew ended it early.
    expect(phase({ ...page, ended: true }, at + 1000)).toBe('over');
    // The crew went live early.
    expect(phase({ ...page, live: true }, at - 600_000)).toBe('live');
    expect(phase({ starts_at: null, video: '', live: false }, at)).toBe('soon');
  });

  it('uses the event’s colors, and the site’s for anything broken', () => {
    expect(colors({ accent: '#ff0000', background: 'red' })).toEqual({ accent: '#ff0000', background: '#0b0c0f' });
    expect(colors(undefined).accent).toBe('#4fb3bf');
  });
});
