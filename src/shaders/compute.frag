#version 300 es
// MAXP (the most partials a note has) is #defined by renderer.js when it loads this.
precision highp float;
precision highp int;
uniform int uMode;
uniform int uRes;
uniform vec2 uXR;
uniform vec2 uYR;
uniform float uF0;
uniform int uN;
uniform float uR[MAXP];
uniform float uA[MAXP];
out vec4 o;

float pairD(float f1, float a1, float f2, float a2) {
  float s = 0.24 / (0.0207 * min(f1, f2) + 18.96);
  float x = abs(f2 - f1) * s;
  if (x > 10.0) return 0.0;
  return min(a1, a2) * (exp(-3.51 * x) - exp(-5.75 * x));
}

float noteD(float fa, float fb) {
  float d = 0.0;
  for (int i = 0; i < MAXP; i++) {
    if (i >= uN) break;
    float f1 = fa * uR[i];
    for (int j = 0; j < MAXP; j++) {
      if (j >= uN) break;
      d += pairD(f1, uA[i], fb * uR[j], uA[j]);
    }
  }
  return d;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / float(uRes - 1);
  float x = mix(uXR.x, uXR.y, uv.x);
  float y = mix(uYR.x, uYR.y, uv.y);
  float D;
  if (uMode == 0) {
    float f0 = uF0;
    float f1 = f0 * exp2(x / 1200.0);
    float f2 = f1 * exp2(y / 1200.0);
    D = noteD(f0, f1) + noteD(f0, f2) + noteD(f1, f2);
  } else {
    float f0 = exp2(y);
    D = noteD(f0, f0 * exp2(x / 1200.0));
  }
  o = vec4(D, 0.0, 0.0, 1.0);
}
