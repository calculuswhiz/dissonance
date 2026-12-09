#version 300 es
precision highp float;
uniform vec4 uColor;
uniform int uRound;
out vec4 o;
void main() {
  if (uRound == 1) {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    o = vec4(uColor.rgb, uColor.a * (1.0 - smoothstep(0.35, 0.5, r)));
    return;
  }
  o = uColor;
}
