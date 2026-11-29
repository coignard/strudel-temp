/*
state.mts - <short description TODO>
Copyright (C) 2022 Strudel contributors - see <https://codeberg.org/uzu/strudel/src/branch/main/packages/core/state.mts>
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU Affero General Public License for more details. You should have received a copy of the GNU Affero General Public License along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import TimeSpan from "./timespan.mts";

export class State {
  span;
  controls;

  constructor(span: TimeSpan, controls = {}) {
    this.span = span;
    this.controls = controls;
  }

  // Returns new State with different span
  setSpan(span: any) {
    return new State(span, this.controls);
  }

  withSpan(func: (arg0: any) => any) {
    return this.setSpan(func(this.span));
  }

  // Returns new State with added controls.
  setControls(controls: {} | undefined) {
    return new State(this.span, { ...this.controls, ...controls });
  }
}

export default State;
