import * as THREE from 'three';

/** Uniforms every outdoor shader reads, so light and haze always match. */
export const shared = {
  uSunDir: { value: new THREE.Vector3(0.5, 0.2, -0.8).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.8, 0.6) },
  uZenith: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uTime: { value: 0 },
  uFog: { value: 0.00006 },
  uSunLight: { value: new THREE.Color() }, // irradiance / pi, for custom-lit surfaces
  uFill: { value: new THREE.Color() },
  uWeather: { value: null }, // cloud coverage, tiling every 23 km
  uCloudShade: { value: 0 },
};

export const SKY_FN = /* glsl */`
  uniform vec3 uSunDir, uSunColor, uZenith, uHorizon, uSunLight, uFill; uniform float uTime, uFog;
  vec3 skyColor(vec3 d) {
    float up = max(d.y, 0.0);
    vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-up * 4.2));
    float mu = max(dot(d, uSunDir), 0.0);
    c += uSunColor * (0.32 * pow(mu, 7.0) + 0.55 * pow(mu, 70.0)) * (1.0 - 0.6 * up);
    return c;
  }
  vec3 aerial(vec3 color, vec3 world, vec3 cam) {
    vec3 v = world - cam; float dist = length(v); v /= dist;
    float lowAir = exp(-max(0.0, min(world.y, cam.y)) / 2600.0);
    float f = 1.0 - exp(-pow(dist * uFog * mix(0.55, 1.0, lowAir), 1.35));
    return mix(color, skyColor(vec3(v.x, max(v.y, 0.0) * 0.6, v.z)), f);
  }
  uniform sampler2D uWeather; uniform float uCloudShade;
  float coverage(vec2 xz) { return texture2D(uWeather, (xz + vec2(uTime * 9.0, 0.0)) / 23000.0).r; }
  /** Soft shadow the cloud deck casts on whatever lies below it, along the sun ray. */
  float cloudShade(vec3 p) {
    if (uCloudShade <= 0.0) return 1.0;
    vec2 q = p.xz + uSunDir.xz / max(uSunDir.y, 0.25) * max(0.0, 2600.0 - p.y);
    return 1.0 - uCloudShade * smoothstep(0.5, 0.78, coverage(q));
  }
  float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }`;

/** Swap three's flat fog for sky-matched aerial perspective on a lit material. */
export function aerialMaterial(material, extra = {}) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (s, r) => {
    prev?.call(material, s, r);
    Object.assign(s.uniforms, shared, extra.uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorldP;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp0 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp0 = instanceMatrix * wp0;
        #endif
        vWorldP = (modelMatrix * wp0).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWorldP;\n${SKY_FN}\n${extra.common ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${extra.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${extra.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${extra.normal ?? ''}`)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb = aerial(gl_FragColor.rgb * cloudShade(vWorldP), vWorldP, cameraPosition);');
  };
  return material;
}
