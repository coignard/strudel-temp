/*
gamepad.test.mjs - tests for ButtonSequenceDetector
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/gamepad/gamepad.test.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.  See the GNU Affero General Public License for more details.  If not, see <https://www.gnu.org/licenses/>.
*/

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ButtonSequenceDetector, buttonMap } from './gamepad.mjs';

// press buttons by index at the given offsets (ms) from now
const press = (detector, offsets, ...indices) => {
  const t0 = Date.now();
  indices.forEach((index, i) => {
    vi.setSystemTime(t0 + (offsets[i] ?? 0));
    detector.addInput(index, 1); // press
    detector.addInput(index, 0); // release
  });
};

afterEach(() => {
  vi.useRealTimers();
});

describe('ButtonSequenceDetector', () => {
  it('detects a sequence of presses within the window', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    press(detector, [0, 100, 200], buttonMap.d, buttonMap.r, buttonMap.a);
    expect(detector.checkSequence('dra')).toBe(1);
  });

  it('detects steady sequences even when they take longer than the window overall', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    // konami code: up up down down left right left right b a, ~500ms apart
    const konami = ['u', 'u', 'd', 'd', 'l', 'r', 'l', 'r', 'b', 'a'];
    press(
      detector,
      konami.map((_, i) => i * 500),
      ...konami.map((name) => buttonMap[name]),
    );
    // each gap is under 2s, so the whole ~4.5s code still counts
    expect(detector.checkSequence('uuddlrlrba')).toBe(1);
  });

  it('fails when a pause between presses exceeds the window', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    press(detector, [0, 100, 3000], buttonMap.d, buttonMap.r, buttonMap.a);
    expect(detector.checkSequence('dra')).toBe(0);
  });

  it('ignores unrelated presses before the sequence', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    // stray b + a presses, then the konami code ~1s apart
    const konami = ['b', 'a', 'u', 'u', 'd', 'd', 'l', 'r', 'l', 'r', 'b', 'a'];
    press(
      detector,
      konami.map((_, i) => i * 1000),
      ...konami.map((name) => buttonMap[name]),
    );
    expect(detector.checkSequence('uuddlrlrba')).toBe(1);
  });

  it('expires a match once the window has passed', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    press(detector, [0, 100, 200], buttonMap.d, buttonMap.r, buttonMap.a);
    expect(detector.checkSequence('dra')).toBe(1);
    vi.setSystemTime(Date.now() + 3000); // window expires without new presses
    expect(detector.checkSequence('dra')).toBe(0);
  });

  it('does not match if a wrong button is pressed in between', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    press(detector, [0, 100, 200, 300], buttonMap.d, buttonMap.x, buttonMap.r, buttonMap.a);
    expect(detector.checkSequence('dra')).toBe(0);
  });

  it('only registers presses on the rising edge', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    detector.addInput(buttonMap.d, 1);
    detector.addInput(buttonMap.d, 1); // held, not a new press
    detector.addInput(buttonMap.r, 1);
    detector.addInput(buttonMap.r, 0);
    detector.addInput(buttonMap.a, 1);
    expect(detector.checkSequence('dra')).toBe(1);
  });

  it('matches button aliases (up/u, right/r, ...)', () => {
    vi.useFakeTimers();
    const detector = new ButtonSequenceDetector(2000);
    press(detector, [0, 100, 200], buttonMap.down, buttonMap.right, buttonMap.a);
    expect(detector.checkSequence(['down', 'right', 'a'])).toBe(1);
    expect(detector.checkSequence('dra')).toBe(1);
  });
});
