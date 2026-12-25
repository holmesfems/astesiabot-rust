// 武陵発電制御のシミュレーション（DOM 非依存）。周期と制御回路のビット、蓄電量の時系列を求める。

export const MAX_STORAGE = 100_000;

// { time: number[], value: number[], is_valid: boolean }
export function minValue(simResult) {
  return simResult.value.reduce((a, b) => Math.min(a, b), Infinity);
}

export class ClockCircuitSimulation {
  constructor(batteryPower) {
    this.batteryPower = batteryPower;
  }

  fitClock(power, margin) {
    const clock1 = (this.batteryPower / power) * 40.0;
    const clock2 = (MAX_STORAGE - margin) / power + 40.0;
    const clock = Math.min(clock1, clock2);
    return 2 * Math.floor(clock / 2.0);
  }

  clockToBit(clock) {
    const halfClock = Math.trunc(clock / 2);
    // halfClock < 1 だと log2 が -Infinity/NaN になり、下のループが回らないか暴走する。
    // halfClock == 1 と同じくビット無しとして返す。
    if (halfClock < 1) return "";
    const intExp = Math.ceil(Math.log2(halfClock));
    let diff = 2 ** intExp - halfClock;
    let bit = "";
    for (let i = intExp - 2; i >= 0; i--) {
      const subRoot = 2 ** i;
      if (diff >= subRoot) {
        diff -= subRoot;
        bit += "1";
      } else {
        bit += "0";
      }
    }
    return bit;
  }

  getTvCurve(power, clock) {
    const time = [];
    const value = [];
    const actualClock = Math.max(clock, 40);
    let remain = MAX_STORAGE;
    let nowt = 0;

    time.push(0);
    value.push(remain);

    nowt += 40;
    time.push(nowt);
    value.push(remain);

    nowt += actualClock - 40;
    time.push(nowt);
    remain -= power * (actualClock - 40);
    value.push(remain);
    if (remain < 0) return { time, value, is_valid: false };

    nowt += 40;
    time.push(nowt);
    remain += this.batteryPower * 40;
    if (remain > MAX_STORAGE) remain = MAX_STORAGE;
    value.push(remain);
    if (remain < MAX_STORAGE) return { time, value, is_valid: false };

    nowt += actualClock - 40;
    time.push(nowt);
    remain -= power * (actualClock - 40);
    value.push(remain);
    return { time, value, is_valid: true };
  }

  clockToPower(clock) {
    return (this.batteryPower * 40.0) / clock;
  }
}

// 戻り値は { need_power, max_power, bit_str, sim_result, clock }
export function searchPlanForClockCircuit(requiredPower, storageMargin, batteryPower) {
  const clockBattery = new ClockCircuitSimulation(batteryPower);
  const clock = clockBattery.fitClock(requiredPower, storageMargin);
  return {
    need_power: clockBattery.clockToPower(clock),
    max_power: batteryPower,
    bit_str: clockBattery.clockToBit(clock),
    sim_result: clockBattery.getTvCurve(requiredPower, clock),
    clock,
  };
}
