#version 300 es
precision highp float;
precision highp int;
in vec2 aGrid;
uniform sampler2D uD;
uniform int uRes;
uniform float uMax;
uniform vec2 uLoHi;
uniform float uGamma;
uniform float uScale;
uniform mat4 uVP;
out vec3 vP;
out vec3 vN;
out vec2 vUV;
out float vT;

float H(ivec2 c) {
  c = clamp(c, ivec2(0), ivec2(uRes - 1));
  float d = texelFetch(uD, c, 0).r / uMax;
  return pow(max(d, 0.0), uGamma) * uScale;
}

void main() {
  ivec2 c = ivec2(aGrid);
  vec2 uv = aGrid / float(uRes - 1);
  float h = H(c);
  float s = 4.0 / float(uRes - 1);
  float hx = H(c + ivec2(1, 0)) - H(c - ivec2(1, 0));
  float hz = H(c + ivec2(0, 1)) - H(c - ivec2(0, 1));
  vN = normalize(vec3(-s * hx, s * s, s * hz));
  vP = vec3(uv.x * 2.0 - 1.0, h, 1.0 - uv.y * 2.0);
  vUV = uv;
  vT = clamp((texelFetch(uD, c, 0).r - uLoHi.x) / (uLoHi.y - uLoHi.x), 0.0, 1.0);
  gl_Position = uVP * vec4(vP, 1.0);
}
