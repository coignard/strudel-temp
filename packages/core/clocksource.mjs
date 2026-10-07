/*
clocksource.mjs - following an external clock source (see midiclock in @strudel/midi), shared by cyclist and neocyclist
Copyright (C) 2026 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/clocksource.mjs>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { logger } from './logger.mjs';

// a clock source drives the scheduler instead of cps:
// { isRunning(now), isStopped(), cycleAt(time), timeAt(cycle), cps, generation, nudge, catchup, jumpCycle }
// generation bumps on a jump (start, song position) and jumpCycle is where it jumped to

// where to query from after the clock source jumped or took over: the jump, if it is ahead or less than
// catchup behind, so the beat it landed on isn't skipped. otherwise where the source is now
export function anchorCycle(source, now) {
  const here = source.cycleAt(now);
  const jump = source.jumpCycle;
  if (jump === undefined || jump < source.cycleAt(now - (source.catchup ?? 0))) {
    return here;
  }
  if (jump < here) {
    logger(`[cyclist] clock jumped ${Math.round((now - source.timeAt(jump)) * 1000)}ms ago, playing its beat late`);
  }
  return jump;
}

// when to play an onset on an external clock: at its time if that is still margin ahead of now, else
// right away if it is due or is the beat the last jump landed on, else not at all
export function catchUpTime(hap, time, now, jump, margin) {
  if (time >= now + margin) {
    return time;
  }
  if (time >= now || (jump !== undefined && hap.whole.begin.equals(jump))) {
    return now + margin;
  }
}
