import * as THREE from 'three';

/** Uniforms every outdoor shader reads, so light and haze always match. Filled in by sky.js. */
export const shared = {
  uSunDir: { value: new THREE.Vector3(0.5, 0.2, -0.8).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.8, 0.6) }, // direct sunlight's colour, near unit brightness
  uSunLight: { value: new THREE.Color() }, // its irradiance / pi, for custom-lit surfaces
  uZenith: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uMieTint: { value: new THREE.Color() },
  uFill: { value: new THREE.Color() }, // the sky's light averaged over all directions
  uBounce: { value: new THREE.Color() }, // what the ground sends back up
  uSH: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
  uSkyLut: { value: null },
  uTime: { value: 0 },
  uStars: { value: 0 }, // 1 on a night mission
  uFog: { value: 0.00006 },
  uWeather: { value: null }, // cloud coverage, tiling every 23 km
  uCloudShade: { value: 0 },
  uCover: { value: 0 }, // extra cloud over this map
  uLit: { value: 0.28 }, // share of windows with the light on
  // Last frame, for screen-space reflections: colour, with distance in alpha.
  uPast: { value: null }, uPastVP: { value: new THREE.Matrix4() }, uPastOn: { value: 0 },
  // Wakes and splashes on the sea, from wake.js.
  uWake: { value: null }, uWakeAt: { value: new THREE.Vector2() }, uWakeOn: { value: 0 },
};

export const SKY_FN = /* glsl */`
  uniform vec3 uSunDir, uSunColor, uZenith, uHorizon, uSunLight, uFill, uMieTint; uniform float uTime, uFog;
  uniform sampler2D uSkyLut; uniform vec3 uSH[9];
  /** Rayleigh and Mie scattering, solved in sky.js; only the sharp haze glow is evaluated here. */
  vec3 skyColor(vec3 d) {
    vec2 h = normalize(d.xz + vec2(1e-5)), sunH = normalize(uSunDir.xz);
    vec2 q = vec2(acos(clamp(dot(h, sunH), -1.0, 1.0)) / 3.14159, sqrt(asin(clamp(d.y, 0.0, 1.0)) / 1.5708));
    vec4 s = texture2D(uSkyLut, q * (47.0 / 48.0) + 0.5 / 48.0);
    float mu = dot(d, uSunDir);
    vec3 haze = uMieTint * s.a * 0.0312 / pow(1.6084 - 1.56 * mu, 1.5);
    return s.rgb + haze / (1.0 + 1.9 * max(haze.r, max(haze.g, haze.b))); // the glow saturates, as it does on a retina, instead of whiting out
  }
  /** Light from the whole sky falling on a surface facing n, divided by pi. */
  vec3 skyLight(vec3 n) {
    return max(vec3(0.0), uSH[0] * 0.282095 + 0.488603 * (uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x)
      + 1.092548 * (uSH[4] * n.x * n.y + uSH[5] * n.y * n.z + uSH[7] * n.x * n.z) + uSH[6] * 0.315392 * (3.0 * n.z * n.z - 1.0) + uSH[8] * 0.546274 * (n.x * n.x - n.y * n.y));
  }
  /** Air between the eye and a point: blue light is lost and gained first, haze is neutral. */
  vec3 aerial(vec3 color, vec3 world, vec3 cam) {
    vec3 v = world - cam; float dist = length(v); v /= dist;
    float lowAir = exp(-max(0.0, min(world.y, cam.y)) / 2600.0);
    vec3 f = 1.0 - exp(-pow(dist * uFog * mix(0.4, 1.0, lowAir), 1.35) - dist * vec3(5.8e-6, 13.6e-6, 33.1e-6));
    return mix(color, skyColor(normalize(vec3(v.x, max(v.y, 0.0) * 0.6 + 0.02, v.z))), f);
  }
  uniform sampler2D uWeather; uniform float uCloudShade, uCover;
  float coverage(vec2 xz) { return texture2D(uWeather, (xz + vec2(uTime * 9.0, 0.0)) / 23000.0).r + uCover; }
  /** Soft shadow the cloud deck casts on whatever lies below it, along the sun ray. */
  float cloudShade(vec3 p) {
    if (uCloudShade <= 0.0) return 1.0;
    vec2 q = p.xz + uSunDir.xz / max(uSunDir.y, 0.25) * max(0.0, 2600.0 - p.y);
    return 1.0 - uCloudShade * smoothstep(0.5, 0.78, coverage(q));
  }
  float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }`;

/**
 * Screen-space reflection. Walks the reflected ray in world space and compares it
 * with the previous frame's depth, so anything visible can appear in water or wet
 * concrete without drawing the scene twice. Returns colour and confidence.
 */
export const SSR_FN = /* glsl */`
  uniform sampler2D uPast; uniform mat4 uPastVP; uniform float uPastOn;
  vec4 reflectScreen(vec3 p, vec3 r, float first, float reach) {
    if (uPastOn < 0.5) return vec4(0.0);
    float grow = pow(reach / first, 1.0 / 23.0), t = first * (0.6 + 0.6 * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))))), last = 0.0;
    for (int i = 0; i < 24; i++) {
      vec4 c = uPastVP * vec4(p + r * t, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
      if (c.w < 0.5 || uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0);
      float gap = c.w - texture2D(uPast, uv).a;
      if (gap > 0.0 && gap < (t - last) * 1.5 + 1.0) {
        float lo = last, hi = t;
        for (int k = 0; k < 5; k++) { float m = 0.5 * (lo + hi); c = uPastVP * vec4(p + r * m, 1.0); uv = c.xy / c.w * 0.5 + 0.5; if (c.w > texture2D(uPast, uv).a) hi = m; else lo = m; }
        vec2 e = smoothstep(vec2(0.0), vec2(0.12), uv) * smoothstep(vec2(0.0), vec2(0.12), 1.0 - uv);
        return vec4(min(texture2D(uPast, uv).rgb, vec3(12.0)), e.x * e.y);
      }
      last = t; t *= grow;
    }
    return vec4(0.0);
  }`;

/** Swap three's flat fog for sky-matched aerial perspective on a lit material. */
export function aerialMaterial(material, extra = {}) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (s, r) => {
    prev?.call(material, s, r);
    Object.assign(s.uniforms, shared, extra.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vWorldP;\n${extra.vertexCommon ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp0 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp0 = instanceMatrix * wp0;
        #endif
        vWorldP = (modelMatrix * wp0).xyz;
        ${extra.vertex ?? ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWorldP;\n${SKY_FN}\n${extra.common ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${extra.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${extra.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${extra.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${extra.emissive ?? ''}`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>\ngl_FragColor.rgb *= cloudShade(vWorldP);\n${extra.final ?? ''}\ngl_FragColor.rgb = aerial(gl_FragColor.rgb, vWorldP, cameraPosition);`);
  };
  // three reuses a program when this key matches, and every material here has the same onBeforeCompile text.
  const key = Object.values(extra).filter((x) => typeof x === 'string').join('|');
  material.customProgramCacheKey = () => key;
  return material;
}
