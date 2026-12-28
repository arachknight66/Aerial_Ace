// Balance lives here. `skill` scales how hard enemy pilots fly; `attackers` is how
// many may press an attack at once while the rest hold off and reposition.
export const DIFFICULTY = {
  cadet: { name: 'Cadet', skill: 0.62, attackers: 1, damage: 0.5, missileGap: 13, missilesInFlight: 1, aimAssist: 2.6, enemyFlare: 0.25, score: 1, autoFlares: true },
  pilot: { name: 'Pilot', skill: 0.78, attackers: 2, damage: 0.6, missileGap: 10, missilesInFlight: 2, aimAssist: 1.6, enemyFlare: 0.4, score: 1.5 },
  ace: { name: 'Ace', skill: 1, attackers: 3, damage: 0.85, missileGap: 6.5, missilesInFlight: 2, aimAssist: 0.8, enemyFlare: 0.55, score: 2.5 },
};

export const PLAYER = {
  hp: 100, gunAmmo: 900, missiles: 16, rails: 2, railReload: 5, flares: 8,
  // Damage control: after a lull the jet patches itself up, but only so far.
  regenDelay: 7, regenRate: 3, regenCap: 65,
  lockCone: 16 * Math.PI / 180, lockRange: 4200, lockTime: 0.9,
};

export const GUN = { interval: 1 / 28, damage: 7, life: 1.5, spread: 0.0035 };

export const MISSILE = {
  player: { burn: 3.2, thrust: 210, drag: 0.00028, maxG: 34, nav: 4, life: 11, damage: 100, fuze: 14 },
  enemy: { burn: 2.8, thrust: 185, drag: 0.00034, maxG: 21, nav: 3.4, life: 9, damage: 42, fuze: 11 },
  sam: { burn: 3.6, thrust: 190, drag: 0.0003, maxG: 19, nav: 3.2, life: 11, damage: 48, fuze: 13 },
};

export const GROUND = {
  sam: { hp: 40, radius: 15, score: 400, label: 'SAM', role: 'missile', range: 5600, floor: 170 },
  aaa: { hp: 30, radius: 12, score: 200, label: 'AAA', role: 'gun', range: 2300 },
  radar: { hp: 45, radius: 17, score: 600, label: 'RADAR' },
  tank: { hp: 35, radius: 20, score: 250, label: 'FUEL' },
  hangar: { hp: 90, radius: 32, score: 350, label: 'HANGAR' },
  // `lift` puts the centre of a tall target above the ground, where you would aim
  relay: { hp: 110, radius: 27, lift: 24, score: 900, label: 'RELAY' },
  dome: { hp: 320, radius: 46, lift: 20, score: 3000, label: 'HALCYON' },
  ship: { hp: 170, radius: 30, lift: 9, score: 1200, label: 'CORVETTE', role: 'gun', range: 2300 },
  cruiser: { hp: 380, radius: 48, lift: 14, score: 3000, label: 'OSTRAVA', role: 'missile', range: 6000, floor: 100 },
  parked: { hp: 25, radius: 15, score: 300, label: 'JET' },
};
