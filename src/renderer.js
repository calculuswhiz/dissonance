// WebGL2 renderer: a GPU pass computes the dissonance field into a float texture,
// a grid mesh then displaces itself by that texture.
//
// - shaders and GL setup helpers
// - rendererFrequencies / rendererAxisAt / rendererBilinear / rendererFieldStats /
//   rendererGridMesh / rendererCameraView / rendererPickHeightfield / rendererFloorLines:
//   pure maths behind the view
// - createRenderer: the renderer's state (GL objects, the computed field, the camera)
// - rendererSetTimbre / rendererInvalidate / rendererComputeField / rendererComputeRegion /
//   rendererComputeDyad / rendererValueAt / rendererWorldAt / rendererOrbit / rendererZoom / rendererZoomLevel /
//   rendererSetZoomLevel / rendererResetCamera / rendererProject / rendererPick /
//   rendererRequestDraw / rendererDrawFrame: act on a renderer

import { mat4Perspective, mat4Orthographic, mat4LookAt, mat4Multiply, mat4Invert, mat4Transform } from './math.js';
import { MAX_PARTIALS, chordDissonance } from './dissonance.js';

const MAX_LINES = 32;

const QUAD_VS = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const COMPUTE_FS = `#version 300 es
precision highp float;
precision highp int;
#define MAXP ${MAX_PARTIALS}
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
}`;

const SURFACE_VS = `#version 300 es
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
}`;

const SURFACE_FS = `#version 300 es
precision highp float;
precision highp int;
#define MAXL ${MAX_LINES}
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
}`;

const LINE_VS = `#version 300 es
in vec3 aPos;
uniform mat4 uVP;
uniform float uSize;
void main() { gl_Position = uVP * vec4(aPos, 1.0); gl_PointSize = uSize; }`;

const LINE_FS = `#version 300 es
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
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    console.error(source.split('\n').map((line, i) => `${i + 1}: ${line}`).join('\n'));
    throw new Error(log);
  }
  return shader;
}

function program(gl, vertexSource, fragmentSource) {
  const handle = gl.createProgram();
  gl.attachShader(handle, compile(gl, gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(handle, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
  gl.bindAttribLocation(handle, 0, 'aPos');
  gl.bindAttribLocation(handle, 0, 'aGrid');
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
  const uniforms = {};
  const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(handle, i).name.replace(/\[0\]$/, '');
    uniforms[name] = gl.getUniformLocation(handle, name);
  }
  return { handle, uniforms };
}


export const BG = [0.035, 0.043, 0.06];
const HOME = { yaw: 0.62, pitch: 0.6, dist: 3.9 };

// ------------------------------------------------------------------ pure helpers
// Axis values → note frequencies: mode 0 is root + two stacked intervals (cents), mode 1 a
// dyad (x cents) over a root at 2^y Hz.
export function rendererFrequencies({ mode, f0 }, x, y) {
  if (mode === 0) {
    const middle = f0 * Math.pow(2, x / 1200);
    return [f0, middle, middle * Math.pow(2, y / 1200)];
  }
  const root = Math.pow(2, y);
  return [root, root * Math.pow(2, x / 1200)];
}
// grid fraction (0…1 each way) → axis values
export const rendererAxisAt = ({ xRange, yRange }, u, v) => [
  xRange[0] + (xRange[1] - xRange[0]) * u,
  yRange[0] + (yRange[1] - yRange[0]) * v,
];

// Bilinear sample of a resolution×resolution row-major field at grid fraction (u, v).
export function rendererBilinear(field, resolution, u, v) {
  const gridX = Math.min(Math.max(u, 0), 1) * (resolution - 1);
  const gridY = Math.min(Math.max(v, 0), 1) * (resolution - 1);
  const i = Math.min(Math.floor(gridX), resolution - 2), j = Math.min(Math.floor(gridY), resolution - 2);
  const fractionX = gridX - i, fractionY = gridY - j;
  const lowerLeft = field[j * resolution + i], lowerRight = field[j * resolution + i + 1], upperLeft = field[(j + 1) * resolution + i], upperRight = field[(j + 1) * resolution + i + 1];
  return (lowerLeft * (1 - fractionX) + lowerRight * fractionX) * (1 - fractionY) + (upperLeft * (1 - fractionX) + upperRight * fractionX) * fractionY;
}

// Scale each row of the field to its own maximum, in place.
function normaliseRows(field, resolution) {
  for (let j = 0; j < resolution; j++) {
    let rowMax = 0;
    for (let i = 0; i < resolution; i++) rowMax = Math.max(rowMax, field[j * resolution + i]);
    if (rowMax > 0) for (let i = 0; i < resolution; i++) field[j * resolution + i] /= rowMax;
  }
}

// The field's maximum (for heights) and the lo / hi of its colour range, which ignores the
// trivially smooth unison strips.
export function rendererFieldStats(field, resolution, params) {
  let max = 0, low = Infinity, high = 0;
  for (let j = 0; j < resolution; j++)
    for (let i = 0; i < resolution; i++) {
      const v = field[j * resolution + i];
      if (v > max) max = v;
      const [x, y] = rendererAxisAt(params, i / (resolution - 1), j / (resolution - 1));
      if (x < 60 || (params.mode === 0 && y < 60)) continue;
      if (v < low) low = v;
      if (v > high) high = v;
    }
  low = isFinite(low) ? low : 0;
  return { max: max || 1, low, high: high > low ? high : low + 1e-6 };
}

// resolution×resolution grid vertices (integer cell coords) and the triangles joining them.
export function rendererGridMesh(resolution) {
  const vertices = new Float32Array(resolution * resolution * 2);
  for (let j = 0; j < resolution; j++)
    for (let i = 0; i < resolution; i++) {
      vertices[(j * resolution + i) * 2] = i;
      vertices[(j * resolution + i) * 2 + 1] = j;
    }
  const indices = new Uint32Array((resolution - 1) * (resolution - 1) * 6);
  let k = 0;
  for (let j = 0; j < resolution - 1; j++)
    for (let i = 0; i < resolution - 1; i++) {
      const lowerLeft = j * resolution + i, lowerRight = lowerLeft + 1, upperLeft = lowerLeft + resolution, upperRight = upperLeft + 1;
      indices[k++] = lowerLeft; indices[k++] = lowerRight; indices[k++] = upperRight;
      indices[k++] = lowerLeft; indices[k++] = upperRight; indices[k++] = upperLeft;
    }
  return { vertices, indices };
}

const FIELD_OF_VIEW = (38 * Math.PI) / 180; // vertical, for the perspective view
const ORTHOGRAPHIC_EYE = 12; // eye distance in the orthographic view, well clear of the landscape

// Orbit camera {yaw, pitch, dist} → eye, view-projection and its inverse. Narrow views
// back off so the whole landscape stays in frame.
// Perspective: dist is how far the eye is from the target. Orthographic: the eye stays far
// back (so zooming in never clips the near side) and dist sets the view's size instead,
// matching what the perspective view shows at the target. viewDirection points from the
// scene to the eye there (every pixel looks the same way); it is zero for perspective.
export function rendererCameraView(camera, aspect, scale, orthographic = false) {
  const distance = camera.dist * Math.max(1, 1.25 / aspect);
  const target = [0, scale * 0.28, 0];
  const toward = [Math.cos(camera.pitch) * Math.sin(camera.yaw), Math.sin(camera.pitch), Math.cos(camera.pitch) * Math.cos(camera.yaw)];
  const eyeDistance = orthographic ? ORTHOGRAPHIC_EYE : distance;
  const eye = toward.map((component, axis) => target[axis] + eyeDistance * component);
  const projection = orthographic
    ? mat4Orthographic(distance * Math.tan(FIELD_OF_VIEW / 2), aspect, 0.05, 50)
    : mat4Perspective(FIELD_OF_VIEW, aspect, 0.05, 50);
  const viewProjection = mat4Multiply(projection, mat4LookAt(eye, target, [0, 1, 0]));
  return { eye, distance: eyeDistance, viewDirection: orthographic ? toward : [0, 0, 0], viewProjection, inverse: mat4Invert(viewProjection) };
}

// March the ray through NDC (nx, ny) over a heightfield on [-1, 1]² with heights in
// [0, top]; heightAt(u, v) gives the surface. Returns the hit as {u, v}, or null.
export function rendererPickHeightfield(inverse, ndcX, ndcY, top, heightAt) {
  const nearClip = mat4Transform(inverse, [ndcX, ndcY, -1, 1]);
  const farClip = mat4Transform(inverse, [ndcX, ndcY, 1, 1]);
  const start = [nearClip[0] / nearClip[3], nearClip[1] / nearClip[3], nearClip[2] / nearClip[3]];
  const end = [farClip[0] / farClip[3], farClip[1] / farClip[3], farClip[2] / farClip[3]];
  const direction = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  // clip to the bounding box first
  const boxMin = [-1, -0.001, -1], boxMax = [1, top + 0.01, 1];
  let enter = 0, exit = 1;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(direction[k]) < 1e-9) {
      if (start[k] < boxMin[k] || start[k] > boxMax[k]) return null;
      continue;
    }
    let slabEnter = (boxMin[k] - start[k]) / direction[k], slabExit = (boxMax[k] - start[k]) / direction[k];
    if (slabEnter > slabExit) [slabEnter, slabExit] = [slabExit, slabEnter];
    enter = Math.max(enter, slabEnter);
    exit = Math.min(exit, slabExit);
    if (enter > exit) return null;
  }
  const pointAt = (t) => [start[0] + direction[0] * t, start[1] + direction[1] * t, start[2] + direction[2] * t];
  const above = (t) => {
    const point = pointAt(t);
    return point[1] - heightAt((point[0] + 1) / 2, (1 - point[2]) / 2);
  };
  const STEPS = 500;
  let previous = enter;
  for (let i = 1; i <= STEPS; i++) {
    const t = enter + ((exit - enter) * i) / STEPS;
    if (above(t) <= 0) {
      // crossed the surface: bisect between the last step above and this one
      let outside = previous, inside = t;
      for (let k = 0; k < 14; k++) {
        const middle = (outside + inside) / 2;
        if (above(middle) > 0) outside = middle;
        else inside = middle;
      }
      const point = pointAt(inside);
      return { u: Math.min(1, Math.max(0, (point[0] + 1) / 2)), v: Math.min(1, Math.max(0, (1 - point[2]) / 2)) };
    }
    previous = t;
  }
  return null;
}

// Floor grid line segments (pairs of world points) at height floorY, one per grid step.
export function rendererFloorLines({ xRange, yRange, gridStep, gridOff }, floorY) {
  const lines = [];
  const stepU = gridStep[0] / (xRange[1] - xRange[0]);
  for (let fraction = 0; fraction <= 1.0001; fraction += stepU) lines.push([fraction * 2 - 1, floorY, 1], [fraction * 2 - 1, floorY, -1]);
  for (let k = Math.ceil((yRange[0] - gridOff[1]) / gridStep[1]); ; k++) {
    const gridValue = gridOff[1] + k * gridStep[1];
    if (gridValue > yRange[1] + 1e-6) break;
    const v = (gridValue - yRange[0]) / (yRange[1] - yRange[0]);
    lines.push([-1, floorY, 1 - 2 * v], [1, floorY, 1 - 2 * v]);
  }
  return lines;
}

function floatTexture(gl, filter = gl.NEAREST) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

// An RGBA32F render target of width×height, or null if the driver can't render to float.
function floatTarget(gl, width, height = width) {
  const texture = floatTexture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (complete) return { texture, framebuffer, width, height, buffer: new Float32Array(width * height * 4) };
  gl.deleteTexture(texture);
  gl.deleteFramebuffer(framebuffer);
  return null;
}
const freeTarget = (gl, target) => {
  if (!target) return;
  gl.deleteTexture(target.texture);
  gl.deleteFramebuffer(target.framebuffer);
};

// ------------------------------------------------------------------ the renderer
// The renderer's state. Settable from outside: params (mutate fields, then
// rendererInvalidate() if the field changes), cursor / pin ({u, v} or null), points (world
// positions to highlight) and onComputed(). Read-only outside: timbre, dirty, data (the field,
// resolution×resolution row-major, +y up), resolution, maxValue and view ({eye, ...}).
export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
  if (!gl) throw new Error('WebGL2 is not available in this browser.');
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  return {
    canvas,
    gl,
    gpuCompute: !!gl.getExtension('EXT_color_buffer_float'),
    programs: {
      compute: program(gl, QUAD_VS, COMPUTE_FS),
      surface: program(gl, SURFACE_VS, SURFACE_FS),
      line: program(gl, LINE_VS, LINE_FS),
    },
    quad,
    lineBuffer: gl.createBuffer(),
    mesh: { vertexArray: gl.createVertexArray(), vertexBuffer: gl.createBuffer(), indexBuffer: gl.createBuffer(), indexCount: 0 },
    params: {
      mode: 0,
      res: 256,
      xRange: [0, 1200],
      yRange: [0, 1200],
      f0: 220,
      gamma: 0.8,
      normRows: true,
      scale: 0.9,
      flags: 1 | 2 | 4, // 1 grid, 2 just-ratio lines, 4 contours
      orthographic: false, // no foreshortening: everything at one scale, grid lines parallel
      gridStep: [100, 100],
      gridOff: [0, 0],
      jiX: [],
      jiY: [],
    },
    cursor: null,
    pin: null,
    cut: null, // v of a row to mark across the surface (where the dyad curve slices it), or null
    points: [],
    onComputed: null,
    timbre: null,
    dirty: true,
    resolution: 0, // resolution of the computed field
    data: null,
    maxValue: 1, // height range of the field
    colourLow: 0, // colour range of the field
    colourHigh: 1,
    target: null, // main compute target (GPU path)
    displayTexture: null, // the field as the surface samples it
    region: null, // tuner pad target: { ...target, out }
    dyadStrip: null, // dyad curve target, count×1: { ...target, out }
    camera: { ...HOME },
    view: rendererCameraView(HOME, 1, 1), // { eye, distance, viewDirection, viewProjection, inverse }, updated on each draw
    frameKey: '', // what the last drawn frame depended on; cleared to force a redraw
  };
}

export function rendererSetTimbre(renderer, timbre) {
  renderer.timbre = timbre;
  renderer.dirty = true;
}

// Mark the field for recomputing on the next frame.
export function rendererInvalidate(renderer) {
  renderer.dirty = true;
}

// ---------------------------------------------------------------- compute
// (Re)make the field's buffers, textures and mesh for a new resolution.
function ensureTargets(renderer, size) {
  const { gl, mesh } = renderer;
  if (renderer.resolution === size && renderer.data) return;
  freeTarget(gl, renderer.target);
  renderer.target = null;
  if (renderer.gpuCompute) {
    renderer.target = floatTarget(gl, size);
    if (!renderer.target) renderer.gpuCompute = false;
  }
  if (renderer.displayTexture) gl.deleteTexture(renderer.displayTexture);
  // display texture: always uploaded from CPU data (lets us post-process, e.g. per-row normalisation)
  renderer.displayTexture = floatTexture(gl);
  renderer.data = new Float32Array(size * size);
  const { vertices, indices } = rendererGridMesh(size);
  gl.bindVertexArray(mesh.vertexArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  mesh.indexCount = indices.length;
  renderer.resolution = size;
}

// Compute the field for the current params and timbre, then call onComputed.
export function rendererComputeField(renderer) {
  const { gl, params, timbre } = renderer;
  ensureTargets(renderer, renderer.gpuCompute ? params.res : Math.min(params.res, 96));
  const { resolution, data, target } = renderer;
  if (renderer.gpuCompute) {
    runCompute(renderer, target, params.xRange, params.yRange);
    for (let i = 0; i < resolution * resolution; i++) data[i] = target.buffer[i * 4];
  } else {
    // CPU fallback at reduced resolution
    for (let j = 0; j < resolution; j++)
      for (let i = 0; i < resolution; i++) {
        const [x, y] = rendererAxisAt(params, i / (resolution - 1), j / (resolution - 1));
        data[j * resolution + i] = chordDissonance(rendererFrequencies(params, x, y), timbre);
      }
  }
  if (params.mode === 1 && params.normRows) normaliseRows(data, resolution);
  gl.bindTexture(gl.TEXTURE_2D, renderer.displayTexture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, resolution, resolution, 0, gl.RED, gl.FLOAT, data);
  ({ max: renderer.maxValue, low: renderer.colourLow, high: renderer.colourHigh } = rendererFieldStats(data, resolution, params));
  renderer.dirty = false;
  renderer.frameKey = '';
  renderer.onComputed?.();
}

// Run the dissonance shader over xRange × yRange into a target and read it back into its
// buffer. mode is the landscape's unless given (0: triads over the root, 1: dyads by register).
function runCompute({ gl, programs, params, timbre, quad }, { framebuffer, width, height, buffer }, xRange, yRange, mode = params.mode) {
  const { handle, uniforms } = programs.compute;
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.viewport(0, 0, width, height);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.useProgram(handle);
  gl.uniform1i(uniforms.uMode, mode);
  gl.uniform1i(uniforms.uRes, width); // samples run edge to edge along x; a one-row target sits at yRange[0]
  gl.uniform2fv(uniforms.uXR, xRange);
  gl.uniform2fv(uniforms.uYR, yRange);
  gl.uniform1f(uniforms.uF0, params.f0);
  gl.uniform1i(uniforms.uN, timbre.count);
  const ratios = new Float32Array(MAX_PARTIALS), amps = new Float32Array(MAX_PARTIALS);
  ratios.set(timbre.ratios.subarray(0, MAX_PARTIALS));
  amps.set(timbre.amps.subarray(0, MAX_PARTIALS));
  gl.uniform1fv(uniforms.uR, ratios);
  gl.uniform1fv(uniforms.uA, amps);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, buffer);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

// The same field over any window, for the tuner pad: n×n values, row-major with +y
// up, sampled edge to edge. Null when GPU compute isn't available (caller uses the CPU).
export function rendererComputeRegion(renderer, xRange, yRange, size) {
  if (!renderer.gpuCompute || !renderer.timbre) return null;
  if (renderer.region?.width !== size) {
    freeTarget(renderer.gl, renderer.region);
    renderer.region = floatTarget(renderer.gl, size);
    if (!renderer.region) return null;
    renderer.region.out = new Float32Array(size * size);
  }
  const { region } = renderer;
  runCompute(renderer, region, xRange, yRange);
  for (let i = 0; i < size * size; i++) region.out[i] = region.buffer[i * 4];
  return region.out;
}

// Roughness of a dyad on the root f0 (Hz), for count upper notes 0…range cents above it,
// sampled edge to edge: the dyad curve's raw values. Null when GPU compute isn't available
// (caller uses the CPU).
export function rendererComputeDyad(renderer, f0, range, count) {
  if (!renderer.gpuCompute || !renderer.timbre) return null;
  if (renderer.dyadStrip?.width !== count) {
    freeTarget(renderer.gl, renderer.dyadStrip);
    renderer.dyadStrip = floatTarget(renderer.gl, count, 1);
    if (!renderer.dyadStrip) return null;
    renderer.dyadStrip.out = new Float32Array(count);
  }
  const { dyadStrip } = renderer;
  const register = Math.log2(f0);
  runCompute(renderer, dyadStrip, [0, range], [register, register], 1);
  for (let i = 0; i < count; i++) dyadStrip.out[i] = dyadStrip.buffer[i * 4];
  return dyadStrip.out;
}

// ---------------------------------------------------------------- sampling
// normalised field value (0…1) at grid fraction (u, v)
export function rendererValueAt({ data, resolution, maxValue }, u, v) {
  return data ? rendererBilinear(data, resolution, u, v) / maxValue : 0;
}
const heightAt = (renderer, u, v) => Math.pow(Math.max(rendererValueAt(renderer, u, v), 0), renderer.params.gamma) * renderer.params.scale;
// world position of the surface at grid fraction (u, v), raised by lift
export function rendererWorldAt(renderer, u, v, lift = 0) {
  return [u * 2 - 1, heightAt(renderer, u, v) + lift, 1 - v * 2];
}

// ---------------------------------------------------------------- camera
export function rendererOrbit({ camera }, deltaX, deltaY) {
  camera.yaw -= deltaX * 0.006;
  camera.pitch = Math.min(1.5, Math.max(0.05, camera.pitch + deltaY * 0.005));
}
const NEAREST = 1.6, FARTHEST = 9; // camera distance limits
export function rendererZoom({ camera }, factor) {
  camera.dist = Math.min(FARTHEST, Math.max(NEAREST, camera.dist * factor));
}
// Zoom as 0 (farthest) … 1 (nearest), in even steps of log distance, so each stretch of the
// zoom slider zooms by the same factor.
export const rendererZoomLevel = ({ camera }) => Math.log(FARTHEST / camera.dist) / Math.log(FARTHEST / NEAREST);
export function rendererSetZoomLevel({ camera }, level) {
  camera.dist = FARTHEST * Math.pow(NEAREST / FARTHEST, Math.min(1, Math.max(0, level)));
}
export function rendererResetCamera(renderer) {
  renderer.camera = { ...HOME };
}

// world point → CSS px in the canvas (and NDC depth), or null if behind the eye
export function rendererProject({ canvas, view }, point) {
  const clip = mat4Transform(view.viewProjection, [point[0], point[1], point[2], 1]);
  if (clip[3] <= 0) return null;
  const x = clip[0] / clip[3], y = clip[1] / clip[3];
  return {
    x: ((x + 1) / 2) * canvas.clientWidth,
    y: ((1 - y) / 2) * canvas.clientHeight,
    depth: clip[2] / clip[3],
  };
}
// the surface point under a client position, as {u, v}, or null
export function rendererPick(renderer, clientX, clientY) {
  if (!renderer.data) return null;
  const rect = renderer.canvas.getBoundingClientRect();
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
  return rendererPickHeightfield(renderer.view.inverse, ndcX, ndcY, renderer.params.scale, (u, v) => heightAt(renderer, u, v));
}

// ---------------------------------------------------------------- draw
// Redraw on the next rendererDrawFrame even if nothing it tracks has changed
// (for example, after changing renderer.points).
export function rendererRequestDraw(renderer) {
  renderer.frameKey = '';
}

// Draw a frame, computing the field first if it is out of date. Skips the drawing (and
// returns false) when nothing the frame depends on has changed since the last one.
export function rendererDrawFrame(renderer) {
  const { canvas, gl, camera, params, cursor, pin, cut } = renderer;
  if (!renderer.timbre) return false;
  if (renderer.dirty) rendererComputeField(renderer);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(canvas.clientWidth * pixelRatio), height = Math.round(canvas.clientHeight * pixelRatio);
  // the field, the ranges, grid and just-ratio lines all clear frameKey through rendererComputeField
  const key = [
    width, height, camera.yaw, camera.pitch, camera.dist, params.orthographic, params.scale, params.gamma, params.flags,
    cursor ? `${cursor.u},${cursor.v}` : '', pin ? `${pin.u},${pin.v}` : '', cut ?? '',
  ].join('|');
  if (key === renderer.frameKey) return false;
  renderer.frameKey = key;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  renderer.view = rendererCameraView(renderer.camera, canvas.width / canvas.height, params.scale, params.orthographic);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(...BG, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  drawSurface(renderer);
  drawOverlays(renderer);
  return true;
}

function drawSurface({ gl, programs, params, view, mesh, displayTexture, resolution, maxValue, colourLow, colourHigh, cursor, pin, cut }) {
  const { handle, uniforms } = programs.surface;
  gl.useProgram(handle);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, displayTexture);
  gl.uniform1i(uniforms.uD, 0);
  gl.uniform1i(uniforms.uRes, resolution);
  gl.uniform1f(uniforms.uMax, maxValue);
  gl.uniform2f(uniforms.uLoHi, colourLow, colourHigh);
  gl.uniform1f(uniforms.uGamma, params.gamma);
  gl.uniform1f(uniforms.uScale, params.scale);
  gl.uniformMatrix4fv(uniforms.uVP, false, view.viewProjection);
  gl.uniform3fv(uniforms.uCam, view.eye);
  gl.uniform3fv(uniforms.uViewDir, view.viewDirection);
  gl.uniform3fv(uniforms.uBg, BG);
  gl.uniform2f(uniforms.uFog, view.distance - 0.6, view.distance + 2.2);
  gl.uniform2fv(uniforms.uXR, params.xRange);
  gl.uniform2fv(uniforms.uYR, params.yRange);
  gl.uniform2fv(uniforms.uGridStep, params.gridStep);
  gl.uniform2fv(uniforms.uGridOff, params.gridOff);
  const justX = new Float32Array(MAX_LINES), justY = new Float32Array(MAX_LINES);
  justX.set(params.jiX.slice(0, MAX_LINES));
  justY.set(params.jiY.slice(0, MAX_LINES));
  gl.uniform1fv(uniforms.uJIX, justX);
  gl.uniform1fv(uniforms.uJIY, justY);
  gl.uniform1i(uniforms.uJIXN, Math.min(params.jiX.length, MAX_LINES));
  gl.uniform1i(uniforms.uJIYN, Math.min(params.jiY.length, MAX_LINES));
  gl.uniform1i(uniforms.uFlags, params.flags);
  gl.uniform1i(uniforms.uMode, params.mode);
  gl.uniform3f(uniforms.uCursor, cursor?.u ?? 0, cursor?.v ?? 0, cursor ? 1 : 0);
  gl.uniform3f(uniforms.uPin, pin?.u ?? 0, pin?.v ?? 0, pin ? 1 : 0);
  gl.uniform2f(uniforms.uCut, cut ?? 0, cut == null ? 0 : 1);
  gl.bindVertexArray(mesh.vertexArray);
  gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
  gl.bindVertexArray(null);
}

// floor grid and frame, highlighted minima, and the cursor / pin stems
function drawOverlays(renderer) {
  const { gl, programs, params, view, lineBuffer, points: highlighted, cursor, pin } = renderer;
  const { handle, uniforms } = programs.line;
  gl.useProgram(handle);
  gl.uniformMatrix4fv(uniforms.uVP, false, view.viewProjection);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const draw = (points, mode, color, size = 1, round = 0) => {
    if (!points.length) return;
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points.flat()), gl.DYNAMIC_DRAW);
    gl.uniform4fv(uniforms.uColor, color);
    gl.uniform1f(uniforms.uSize, size * Math.min(window.devicePixelRatio || 1, 2));
    gl.uniform1i(uniforms.uRound, round);
    gl.drawArrays(mode, 0, points.length);
  };
  const onTop = (drawCall) => {
    gl.disable(gl.DEPTH_TEST);
    drawCall();
    gl.enable(gl.DEPTH_TEST);
  };

  const floorY = -0.002;
  draw(rendererFloorLines(params, floorY), gl.LINES, [0.55, 0.62, 0.78, 0.12]);
  const box = [[-1, floorY, -1], [1, floorY, -1], [1, floorY, -1], [1, floorY, 1], [1, floorY, 1], [-1, floorY, 1], [-1, floorY, 1], [-1, floorY, -1]];
  draw(box, gl.LINES, [0.7, 0.76, 0.9, 0.35]);

  if (highlighted.length) {
    onTop(() => draw(highlighted, gl.POINTS, [1, 0.84, 0.45, 0.35], 9, 1)); // halo shows through hills
    draw(highlighted, gl.POINTS, [1, 0.88, 0.55, 1], 6, 1);
  }

  const stem = (point, color, size) => {
    const top = rendererWorldAt(renderer, point.u, point.v);
    draw([[top[0], floorY, top[2]], [top[0], top[1] + 0.2, top[2]]], gl.LINES, color);
    onTop(() => {
      draw([[top[0], top[1] + 0.2, top[2]]], gl.POINTS, color, size, 1);
      draw([[top[0], floorY, top[2]]], gl.POINTS, [color[0], color[1], color[2], 0.5], size * 0.7, 1);
    });
  };
  if (pin) stem(pin, [1, 0.82, 0.42, 0.9], 9);
  if (cursor) stem(cursor, [1, 1, 1, 0.85], 7);
  gl.disable(gl.BLEND);
}
