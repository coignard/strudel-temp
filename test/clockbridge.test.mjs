import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClockBridge } from '../packages/superdough/clockbridge.mjs';

afterEach(() => vi.restoreAllMocks());

describe('ClockBridge', () => {
  it('uses precise output timestamps for normal audio latency', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000);
    const bridge = new ClockBridge({
      currentTime: 2,
      baseLatency: 0.005,
      outputLatency: 0.01,
      getOutputTimestamp: () => ({ contextTime: 1.98, performanceTime: 4999 }),
    });
    expect(bridge.getPerformanceTime(2.1)).toBeCloseTo(5119);
    expect(bridge.getAudioContextTime(5119)).toBeCloseTo(2.1);
  });

  it('accounts for genuinely large reported audio latency', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000);
    const bridge = new ClockBridge({
      currentTime: 4,
      baseLatency: 0,
      outputLatency: 2,
      getOutputTimestamp: () => ({ contextTime: 2, performanceTime: 5000 }),
    });
    expect(bridge.getPerformanceTime(4.1)).toBeCloseTo(7100);
  });

  it('waits for the audio context to produce a timestamp', () => {
    const bridge = new ClockBridge({ getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) });
    expect(bridge.getPerformanceTime(1)).toBeNaN();
  });

  it('recovers from a lagging timestamp without retaining the bad offset', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(5000);
    let timestamp = { contextTime: 1.98, performanceTime: 5000 };
    const context = {
      currentTime: 2,
      getOutputTimestamp: () => timestamp,
    };
    const bridge = new ClockBridge(context);
    expect(bridge.getPerformanceTime(2.1)).toBeCloseTo(5120);
    now.mockReturnValue(25000);
    context.currentTime = 22;
    timestamp = { contextTime: 12, performanceTime: 25000 };
    expect(bridge.getPerformanceTime(22.1) - performance.now()).toBeLessThan(150);
    now.mockReturnValue(27000);
    context.currentTime = 24;
    timestamp = { contextTime: 23.98, performanceTime: 27000 };
    expect(bridge.getPerformanceTime(24.1) - performance.now()).toBeLessThan(150);
  });

  it('does not turn a lagging output timestamp into seconds of MIDI delay', () => {
    // Captured in Chrome while combining MIDI and blip patterns (issue #2173).
    vi.spyOn(performance, 'now').mockReturnValue(76841.185);
    const context = {
      currentTime: 39.925333333333334,
      baseLatency: 0.005,
      outputLatency: 0.01,
      getOutputTimestamp: () => ({ contextTime: 27.551441666666665, performanceTime: 76840.605 }),
    };
    const bridge = new ClockBridge(context);
    const target = context.currentTime + 0.1;
    expect(bridge.getPerformanceTime(target) - performance.now()).toBeCloseTo(115);
    expect(bridge.getAudioContextTime(performance.now() + 115)).toBeCloseTo(target);
  });
});
