import { AIRFIELD, valleyCenter } from './terrain.js';

const river = (s, off = 0) => ({ s, x: valleyCenter(s) + off });
const pad = (ds, dx) => ({ s: AIRFIELD.s + ds, x: AIRFIELD.x + 900 + dx });

/**
 * Five sectors, flown south to north. Each start is a checkpoint.
 * `fighters.at` is the progress (metres) that triggers the wave;
 * `ahead` is how far in front of the player it appears.
 */
export const SECTORS = [
  {
    name: 'Feet Wet', start: 0,
    brief: 'Cross the coast. Two fighters are on patrol.',
    radio: [
      [1, 'LANTERN', 'Ember, Lantern. You are alone from here to the north shore. Fifty-six kilometres.'],
      [8, 'LANTERN', 'Two contacts off the coast. They have seen you. Weapons free.'],
    ],
    fighters: [{ at: 900, ahead: 5200, count: 2, alt: 900 }],
    ground: [],
  },
  {
    name: 'The River Gate', start: 9000,
    brief: 'A radar station feeds the missile sites here. Destroy it, or stay low in the valley.',
    radio: [
      [1, 'LANTERN', 'You are inside their missile belt. Fly below the ridgeline and they lose you.'],
      [9, 'LANTERN', 'Kill the radar station and every launcher in this sector goes blind.'],
    ],
    fighters: [{ at: 12500, ahead: 5000, count: 2, alt: 1100 }],
    ground: [
      { kind: 'aaa', ...river(11800, -320) },
      { kind: 'sam', ...river(13600, 520) },
      { kind: 'radar', ...river(16000, -560) },
      { kind: 'aaa', ...river(16250, -300) },
      { kind: 'sam', ...river(17800, -480) },
      { kind: 'sam', ...river(19600, 500) },
    ],
  },
  {
    name: 'Karsk Airfield', start: 21000,
    brief: 'Their fighters come from this airfield. Expect four in the air.',
    radio: [
      [1, 'LANTERN', 'Karsk airfield on the nose. They are scrambling everything that flies.'],
      [14, 'LANTERN', 'Parked jets and fuel on the apron. Anything you burn now cannot chase you later.'],
    ],
    fighters: [
      { at: 21600, ahead: 5200, count: 2, alt: 1200 },
      { at: 24500, ahead: 5200, count: 2, alt: 1500 },
    ],
    ground: [
      { kind: 'aaa', ...pad(-1300, -420) }, { kind: 'aaa', ...pad(1300, 430) }, { kind: 'aaa', ...pad(0, 520) },
      { kind: 'sam', ...pad(-300, -540) },
      { kind: 'hangar', ...pad(-500, 330) }, { kind: 'hangar', ...pad(-330, 330) }, { kind: 'hangar', ...pad(-160, 330) },
      { kind: 'tank', ...pad(420, 350) }, { kind: 'tank', ...pad(480, 390) }, { kind: 'tank', ...pad(480, 310) },
      { kind: 'parked', ...pad(120, 210) }, { kind: 'parked', ...pad(180, 210) }, { kind: 'parked', ...pad(240, 210) }, { kind: 'parked', ...pad(300, 210) },
    ],
  },
  {
    name: 'The Throat', start: 32000,
    brief: 'A narrow gorge through the high range. Launchers line the ridges above it.',
    radio: [
      [1, 'LANTERN', 'The gorge is the only way under their radar. It is about as wide as it looks.'],
      [12, 'LANTERN', 'Three more behind the ridge. Pick your moment to climb.'],
    ],
    fighters: [{ at: 37500, ahead: 5500, count: 3, alt: 2300 }],
    ground: [
      { kind: 'aaa', ...river(34800, 160) },
      { kind: 'sam', ...river(36200, 1250) },
      { kind: 'aaa', ...river(38200, -170) },
      { kind: 'sam', ...river(39300, -1300) },
      { kind: 'aaa', ...river(41000, 170) },
      { kind: 'sam', ...river(42600, 900) },
    ],
  },
  {
    name: 'North Shore', start: 44000,
    brief: 'Varg, their best pilot, is between you and the sea. There is no way around him.',
    radio: [
      [1, 'LANTERN', 'Ember, the shore is twelve kilometres out. One flight in the way.'],
      [7, 'VARG', 'You burned my airfield to get here. Let us see what is left of you.'],
      [15, 'LANTERN', 'That is Varg. Do not turn your back on him. Shoot him down and go home.'],
    ],
    fighters: [{ at: 45200, ahead: 5200, count: 2, alt: 1500, ace: true }],
    ground: [{ kind: 'aaa', ...river(47000, 300) }, { kind: 'sam', ...river(49200, -700) }],
  },
];

export const sectorAt = (s) => {
  let i = 0;
  while (i + 1 < SECTORS.length && s >= SECTORS[i + 1].start) i++;
  return i;
};
