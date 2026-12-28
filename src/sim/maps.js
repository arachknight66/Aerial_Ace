// The four places the campaign flies over. Each is a handful of numbers; terrain.js
// turns them into land. Profiles are [distance north, value] pairs, in metres.

/** Marks "there is no airfield here": far outside anything the game can reach. */
const NOWHERE = { s: -1e9, x: 0, halfLength: 1, halfWidth: 1, height: 0 };

export const MAPS = {
  coast: {
    name: 'Karsk Coast', length: 56000, coast: [3600, 5400, 50200, 52400], shift: 0,
    peaks: [[4000, 500], [9000, 1300], [16000, 1900], [21500, 1300], [24000, 900], [30000, 1000], [34000, 2300], [42000, 2300], [47000, 900], [53000, 350]],
    valley: [[4000, 1500], [9000, 850], [18000, 800], [23500, 2600], [30500, 2600], [34500, 430], [42000, 430], [46500, 2200], [53000, 3000]],
    path: [1300, 4300, 0, 420, 1700, 1], calm: [21000, 24500, 30000, 33500],
    floor: { base: 16, rough: 1, hills: 40 }, river: { bed: -14, width: 1 },
    airfield: { s: 26800, x: 0, halfLength: 1500, halfWidth: 620, height: 34 },
    towns: [{ name: 'Karsk', s: 29800, off: null, x: -900, height: 26, seed: 4 }, { name: 'Norhavn', s: 48300, off: 1250, height: 22, seed: 11 }],
  },
  desert: { // stepped mesas either side of a dry wadi
    name: 'Tamarisk Basin', length: 46000, coast: null, shift: 61.3, dry: true, mesa: 165, dunes: 26,
    peaks: [[0, 420], [6000, 900], [12000, 1250], [21000, 1150], [25500, 420], [31000, 480], [36000, 1300], [44000, 800], [60000, 500]],
    valley: [[0, 2600], [6000, 900], [10000, 520], [21000, 560], [25500, 2800], [31000, 2800], [35500, 620], [41000, 700], [46000, 2600]],
    path: [1500, 5200, 2, 520, 1500, 0.4], calm: [23500, 26000, 30500, 33000],
    floor: { base: 46, rough: 0.5, hills: 46 }, river: { bed: 30, width: 1.5 },
    airfield: { s: 28200, x: 0, halfLength: 1500, halfWidth: 620, height: 62 },
    towns: [{ name: 'Tamar', s: 25400, off: null, x: -1150, height: 58, seed: 23 }],
  },
  fjord: { // the valley floor is below the sea, so the sea fills it
    name: 'Skarn Fjord', length: 44000, coast: [900, 3200, 52000, 54000], shift: 118.9, swell: 0.32, islands: true,
    peaks: [[0, 500], [6000, 1300], [14000, 1900], [24000, 1700], [30000, 2300], [38000, 1800], [44000, 900], [60000, 500]],
    valley: [[0, 2600], [6000, 1250], [12000, 1000], [18000, 1900], [24000, 1700], [28500, 760], [34000, 760], [38500, 2100], [44000, 3000]],
    path: [1700, 6100, 1, 380, 2100, 0], calm: null,
    floor: { base: -46, rough: 0.6, hills: 24 }, river: { bed: -62, width: 2 },
    airfield: NOWHERE, towns: [{ name: 'Skarn', s: 20600, off: 2350, height: 24, seed: 31 }],
  },
  capital: { // a broad river plain with a city on both banks
    name: 'Vardholm', length: 50000, coast: null, shift: 203.7,
    peaks: [[0, 1300], [7000, 1500], [14000, 700], [22000, 420], [34000, 380], [42000, 700], [50000, 1100], [60000, 900]],
    valley: [[0, 900], [7000, 760], [14000, 2400], [22000, 4200], [36000, 4200], [44000, 1700], [52000, 1200]],
    path: [1200, 4700, 0.6, 360, 1900, 2], calm: [20000, 25000, 36000, 41000],
    floor: { base: 16, rough: 0.6, hills: 30 }, river: { bed: -14, width: 1.7 },
    clear: [{ s: 33000, off: 520, r: 130 }], // the ground round the Halcyon dome
    airfield: { s: 18400, x: 1500, halfLength: 1500, halfWidth: 620, height: 30 },
    towns: [
      { name: 'Vardholm', s: 31000, off: 830, height: 24, seed: 41 }, { name: 'Vardholm', s: 31900, off: 830, height: 24, seed: 47 },
      { name: 'Vardholm', s: 31000, off: -830, height: 24, seed: 53 }, { name: 'Vardholm', s: 31900, off: -830, height: 24, seed: 59 },
      { name: 'Eastgate', s: 25200, off: -1500, height: 24, seed: 61 },
    ],
  },
};
