import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const output = {
  clear: vi.fn(),
  sendAllNotesOff: vi.fn(),
  sendStop: vi.fn(),
};

vi.mock('@strudel/webaudio', () => ({ getAudioContext: vi.fn(), getClockBridge: vi.fn() }));
vi.mock('../packages/superdough/helpers.mjs', () => ({ scheduleAtTime: vi.fn(), ensureMinimalOutput: vi.fn() }));

const window = new EventTarget();
window.postMessage = (data) => window.dispatchEvent(new MessageEvent('message', { data }));
vi.stubGlobal('window', window);
const { WebMidi } = await import('../packages/midi/midi.mjs');
const enabled = vi.spyOn(WebMidi, 'enabled', 'get');
vi.spyOn(WebMidi, 'outputs', 'get').mockReturnValue([output]);
const { repl } = await import('@strudel/core');
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
  enabled.mockReturnValue(true);
});

describe('stopping MIDI output', () => {
  it('clears MIDI when the REPL stops', () => {
    const editor = repl({ getTime: () => 0, onSchedule: vi.fn() });
    editor.stop();
    expect(output.clear).toHaveBeenCalledOnce();
    expect(output.sendAllNotesOff).toHaveBeenCalledOnce();
    expect(output.sendStop).toHaveBeenCalledOnce();
  });

  it.each(['strudel-stop', 'pagehide'])('clears queued notes and releases sounding notes on %s', (event) => {
    window.dispatchEvent(event === 'strudel-stop' ? new MessageEvent('message', { data: event }) : new Event(event));
    expect(output.clear).toHaveBeenCalledOnce();
    expect(output.sendAllNotesOff).toHaveBeenCalledOnce();
    expect(output.sendStop).toHaveBeenCalledOnce();
    expect(output.clear.mock.invocationCallOrder[0]).toBeLessThan(output.sendAllNotesOff.mock.invocationCallOrder[0]);
    expect(output.clear.mock.invocationCallOrder[0]).toBeLessThan(output.sendStop.mock.invocationCallOrder[0]);
  });

  it('ignores unrelated messages', () => {
    window.dispatchEvent(new MessageEvent('message', { data: 'strudel-start' }));
    expect(output.clear).not.toHaveBeenCalled();
    expect(output.sendAllNotesOff).not.toHaveBeenCalled();
    expect(output.sendStop).not.toHaveBeenCalled();
  });

  it('does nothing when MIDI is disabled', () => {
    enabled.mockReturnValue(false);
    window.dispatchEvent(new MessageEvent('message', { data: 'strudel-stop' }));
    window.dispatchEvent(new Event('pagehide'));
    expect(output.clear).not.toHaveBeenCalled();
    expect(output.sendAllNotesOff).not.toHaveBeenCalled();
    expect(output.sendStop).not.toHaveBeenCalled();
  });
});
