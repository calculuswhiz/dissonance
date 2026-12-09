#version 300 es
// MAXL (the most just-ratio lines per axis) is #defined by renderer.js when it loads this.
precision highp float;
precision highp int;
in vec3 vP;
in vec3 vN;
in vec2 vUV;
in float vT;
uniform vec3 uCam;
uniform vec3 uViewDir; // orthographic: the one direction to the eye; zero for perspective
uniform vec3 uBg;
uniform vec2 uFog; // fog start/end distance, relative to the orbit distance
uniform vec2 uXR;
uniform vec2 uYR;
uniform vec2 uGridStep;
uniform vec2 uGridOff;
uniform float uJIX[MAXL];
uniform int uJIXN;
uniform float uJIY[MAXL];
uniform int uJIYN;
uniform int uFlags;
uniform int uMode;
uniform vec3 uCursor;
uniform vec3 uPin;
uniform vec2 uCut; // a row to mark across the surface: (v, on)
out vec4 o;

vec3 palette(float t) {
  vec3 c0 = vec3(0.42, 0.98, 0.84);
  vec3 c1 = vec3(0.13, 0.55, 0.86);
  vec3 c2 = vec3(0.27, 0.19, 0.55);
  vec3 c3 = vec3(0.80, 0.20, 0.44);
  vec3 c4 = vec3(1.00, 0.66, 0.30);
  t = clamp(t, 0.0, 1.0) * 4.0;
  if (t < 1.0) return mix(c0, c1, t);
  if (t < 2.0) return mix(c1, c2, t - 1.0);
  if (t < 3.0) return mix(c2, c3, t - 2.0);
  return mix(c3, c4, t - 3.0);
}

float grid(float v, float step, float off) {
  float g = (v - off) / step;
  float d = abs(fract(g + 0.5) - 0.5);
  return 1.0 - smoothstep(0.0, fwidth(g) * 1.1, d);
}

float at(float v, float c, float w) {
  return 1.0 - smoothstep(0.0, fwidth(v) * w, abs(v - c));
}

void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = dot(uViewDir, uViewDir) > 0.0 ? uViewDir : normalize(uCam - vP);
  vec3 L = normalize(vec3(0.45, 1.0, 0.3));
  vec3 base = palette(vT);

  float diff = max(dot(N, L), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 col = base * (0.18 + 0.6 * diff + 0.3 * hemi);
  col += pow(max(dot(reflect(-L, N), V), 0.0), 48.0) * 0.22;
  col += pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.18 * base;

  float x = mix(uXR.x, uXR.y, vUV.x);
  float y = mix(uYR.x, uYR.y, vUV.y);

  if ((uFlags & 4) != 0) {
    float f = vT * 24.0;
    float d = abs(fract(f + 0.5) - 0.5);
    float c = 1.0 - smoothstep(0.0, fwidth(f) * 1.2, d);
    col = mix(col, col * 0.45, c * 0.55);
  }
  if ((uFlags & 1) != 0) {
    float g = max(grid(x, uGridStep.x, uGridOff.x), grid(y, uGridStep.y, uGridOff.y));
    col = mix(col, vec3(1.0), g * 0.16);
  }
  if ((uFlags & 2) != 0) {
    float j = 0.0;
    for (int i = 0; i < MAXL; i++) { if (i >= uJIXN) break; j = max(j, at(x, uJIX[i], 1.3)); }
    for (int i = 0; i < MAXL; i++) { if (i >= uJIYN) break; j = max(j, at(y, uJIY[i], 1.3)); }
    col = mix(col, vec3(1.0, 0.82, 0.42), j * 0.6);
  }
  if (uCursor.z > 0.5) {
    vec2 cu = uCursor.xy;
    float lx = at(vUV.x, cu.x, 1.6);
    float ly = at(vUV.y, cu.y, 1.6);
    float sl = max(lx, ly);
    if (uMode == 0) {
      float cx = mix(uXR.x, uXR.y, cu.x), cy = mix(uYR.x, uYR.y, cu.y);
      sl = max(sl, at(x + y, cx + cy, 1.6) * 0.7);
    }
    col = mix(col, vec3(1.0), sl * 0.55);
    float r = length(vUV - cu);
    col = mix(col, vec3(1.0), (1.0 - smoothstep(0.0, fwidth(r) * 1.5, abs(r - 0.018))) * 0.9);
  }
  if (uCut.y > 0.5) col = mix(col, vec3(0.42, 0.98, 0.84), at(vUV.y, uCut.x, 1.8) * 0.75);
  if (uPin.z > 0.5) {
    float r = length(vUV - uPin.xy);
    col = mix(col, vec3(1.0, 0.82, 0.42), 1.0 - smoothstep(0.009, 0.009 + fwidth(r) * 1.5, r));
  }

  float dist = length(uCam - vP);
  // depth cue only: fades the far side of the landscape, independent of zoom
  col = mix(col, uBg, smoothstep(uFog.x, uFog.y, dist) * 0.45);
  o = vec4(col, 1.0);
}
