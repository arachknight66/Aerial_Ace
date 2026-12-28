// How each map looks: ground colours, where snow lies, what grows, and how the light
// moves from the start of the route to the end. Elevations and azimuth are degrees;
// azimuth 0 puts the sun dead ahead (north), positive to the right.

const DAWN = [{ t: 0, elevation: 5, fog: 5.2e-5 }, { t: 0.2, elevation: 11, fog: 5.6e-5 }, { t: 0.42, elevation: 21, fog: 5e-5 }, { t: 0.68, elevation: 30, fog: 7e-5 }, { t: 0.85, elevation: 38, fog: 5e-5 }];

export const LOOKS = {
  coast: {
    light: DAWN, azimuth: 43, cover: 0, lit: 0.28, albedo: [0.13, 0.12, 0.085], snow: [620, 900],
    ground: { sand: 0x8f8468, moss: 0x5d6137, rust: 0x8a5a30, pine: 0x3a4230, rock: 0x5b5a5c, darkRock: 0x55565b, gravel: 0x7d7565 },
    trees: { density: 1, top: 660, broad: 1, scrub: 1, conifer: [0.23, 0.11, 0.21, 0.27], leaf: [0.07, 0.06, 0.5, 0.33] },
  },
  desert: {
    light: [{ t: 0, elevation: 46, fog: 6e-5 }, { t: 0.5, elevation: 30, fog: 8e-5 }, { t: 1, elevation: 12, fog: 9e-5 }], azimuth: -118, cover: -0.1, lit: 0.1, albedo: [0.34, 0.23, 0.14], snow: [9000, 9900], air: 'dust',
    ground: { sand: 0xb08a58, moss: 0xb58c5a, rust: 0xa9693c, pine: 0x9a7448, rock: 0xa0603c, darkRock: 0x8a4a30, gravel: 0xc0a074 },
    trees: { density: 0.1, top: 190, broad: 0.1, scrub: 9, conifer: [0.17, 0.05, 0.18, 0.24], leaf: [0.17, 0.05, 0.2, 0.26] },
  },
  fjord: {
    light: [{ t: 0, elevation: 9, fog: 7.5e-5 }, { t: 0.5, elevation: 13, fog: 6e-5 }, { t: 1, elevation: 10, fog: 8e-5 }], azimuth: 104, cover: 0.07, lit: 0.45, albedo: [0.5, 0.53, 0.57], snow: [20, 190], air: 'snow',
    ground: { sand: 0x6d6c6a, moss: 0x5a5d58, rust: 0x5f5c56, pine: 0x3c443f, rock: 0x4f5258, darkRock: 0x3f4248, gravel: 0x77797c },
    trees: { density: 0.8, top: 420, broad: 0, scrub: 0.2, conifer: [0.38, 0.08, 0.1, 0.42], leaf: [0.3, 0.05, 0.1, 0.4] },
  },
  capital: {
    light: [{ t: 0, elevation: 17, fog: 5.5e-5 }, { t: 0.45, elevation: 8, fog: 6e-5 }, { t: 0.7, elevation: 4, fog: 6.5e-5 }, { t: 1, elevation: 2, fog: 6e-5 }], azimuth: -58, cover: 0.03, lit: 0.62, albedo: [0.1, 0.12, 0.07], snow: [1150, 1500],
    ground: { sand: 0x7d7758, moss: 0x4e5f30, rust: 0x74713c, pine: 0x33442a, rock: 0x5d5b56, darkRock: 0x504f4e, gravel: 0x7a7362 },
    trees: { density: 0.9, top: 900, broad: 2.6, scrub: 1, conifer: [0.26, 0.08, 0.3, 0.25], leaf: [0.23, 0.06, 0.38, 0.3] },
  },
};

/** Other hours a mission may ask for, laid over the map's own light. */
export const HOURS = {
  evening: { light: [{ t: 0, elevation: 9, fog: 7e-5 }, { t: 0.6, elevation: 5, fog: 7e-5 }, { t: 1, elevation: 3, fog: 6e-5 }], azimuth: -64, lit: 0.6 },
  // The moon is a second, very dim sun: same air, same scattering. `dim` scales its light and tints it the way dark-adapted eyes do.
  night: { light: [{ t: 0, elevation: 24, fog: 4.5e-5 }, { t: 0.5, elevation: 31, fog: 5e-5 }, { t: 1, elevation: 26, fog: 5e-5 }], azimuth: 32, lit: 0.42, cover: -0.12, dim: 0.11 },
  sunset: { light: [{ t: 0, elevation: 7, fog: 5.5e-5 }, { t: 0.45, elevation: 4.5, fog: 6e-5 }, { t: 1, elevation: 3, fog: 6e-5 }], azimuth: -100, lit: 0.6, cover: 0.05 },
};
