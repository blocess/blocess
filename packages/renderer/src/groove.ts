/**
 * パスを「地に刻んだ溝」として描く shader (WebGL2)。
 *
 * 線は描かない。溝の深さの地図を作り、その傾きに左上からの光を当てて、影と光だけを出す。
 *
 * 1. 深さ: 線分ごとに、線分からの距離で決まる深さ (中心で 1、縁で 0) を texture に描く。
 *    矢印の先の三角は、縁から内側へ深くなるくぼみとして描く。
 *    重なった場所は大きいほうを残す (MAX) ので、曲がり角でも交差でも、線と三角の境でも、溝がなめらかにつながる。
 * 2. 光: 深さの傾きから面の向き (法線) を出し、左上の光に向いた壁を明るく、背いた壁を暗くする。
 *    平らな場所 (溝の外と、溝の底の中心) は透明のままなので、地がそのまま見える。
 *
 * 結果は透明な地の画像になる。呼び出し側が 2D の canvas に重ねる。
 */

const DEPTH_VERTEX = `#version 300 es
in vec2 aPosition;
in vec2 aFirst;
in vec2 aSecond;
in vec2 aThird;
in float aKind;
uniform vec2 uSize;
out vec2 vPosition;
flat out vec2 vFirst;
flat out vec2 vSecond;
flat out vec2 vThird;
flat out float vKind;
void main() {
  vPosition = aPosition;
  vFirst = aFirst;
  vSecond = aSecond;
  vThird = aThird;
  vKind = aKind;
  // 画面の pixel (左上が原点、y は下向き) を clip 空間に直す
  gl_Position = vec4(aPosition.x / uSize.x * 2.0 - 1.0, 1.0 - aPosition.y / uSize.y * 2.0, 0.0, 1.0);
}`;

const DEPTH_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vPosition;
flat in vec2 vFirst;
flat in vec2 vSecond;
flat in vec2 vThird;
flat in float vKind;
uniform float uHalfWidth;
out vec4 outColor;

/** 線分までの距離 */
float toSegment(vec2 p, vec2 a, vec2 b) {
  vec2 along = b - a;
  float t = clamp(dot(p - a, along) / max(dot(along, along), 0.0001), 0.0, 1.0);
  return length(p - (a + along * t));
}

/** 三角形の縁までの、符号付きの距離 (内側が負) */
float toTriangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  vec2 e0 = b - a;
  vec2 e1 = c - b;
  vec2 e2 = a - c;
  vec2 v0 = p - a;
  vec2 v1 = p - b;
  vec2 v2 = p - c;
  vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float winding = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(
    min(vec2(dot(q0, q0), winding * (v0.x * e0.y - v0.y * e0.x)), vec2(dot(q1, q1), winding * (v1.x * e1.y - v1.y * e1.x))),
    vec2(dot(q2, q2), winding * (v2.x * e2.y - v2.y * e2.x))
  );
  return -sqrt(d.x) * sign(d.y);
}

void main() {
  float depth;
  if (vKind < 0.5) {
    // 線: 溝の断面は、縁と底でなだらかになる U 字
    depth = 1.0 - smoothstep(0.0, 1.0, toSegment(vPosition, vFirst, vSecond) / uHalfWidth);
  } else {
    // 三角: 縁で 0、内側へ入るほど深くなるくぼみ
    depth = smoothstep(0.0, 1.0, -toTriangle(vPosition, vFirst, vSecond, vThird) / uHalfWidth);
  }
  outColor = vec4(depth);
}`;

const LIGHT_VERTEX = `#version 300 es
in vec2 aCorner;
out vec2 vUv;
void main() {
  vUv = aCorner * 0.5 + 0.5;
  gl_Position = vec4(aCorner, 0.0, 1.0);
}`;

const LIGHT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uDepth;
uniform vec2 uSize;
uniform float uHalfWidth;
/** 溝の深さ (幅の半分に対する比)。大きいほど壁が急になり、影と光が強く出る */
uniform float uSteepness;
uniform vec3 uLightColor;
uniform vec3 uShadeColor;
uniform float uLightGain;
uniform float uShadeGain;
out vec4 outColor;
void main() {
  vec2 texel = 1.0 / uSize;
  // texture の v は上向きなので、画面の下は v を減らす向き
  float left = texture(uDepth, vUv - vec2(texel.x, 0.0)).r;
  float right = texture(uDepth, vUv + vec2(texel.x, 0.0)).r;
  float up = texture(uDepth, vUv + vec2(0.0, texel.y)).r;
  float down = texture(uDepth, vUv - vec2(0.0, texel.y)).r;
  // 深さの傾き (画面の座標で、幅の半分あたり)
  vec2 slope = vec2(right - left, down - up) * 0.5 * uHalfWidth;
  // 面の高さは -深さ。法線は、深くなる向きに傾く
  vec3 normal = normalize(vec3(slope * uSteepness, 1.0));
  // 光は左上の手前から
  vec3 light = normalize(vec3(-1.0, -1.0, 1.4));
  // 平らな面との明るさの差。正なら光が当たる壁、負なら影になる壁
  float difference = dot(normal, light) - light.z;
  float lit = clamp(difference * uLightGain, 0.0, 1.0);
  float shaded = clamp(-difference * uShadeGain, 0.0, 1.0);
  // 影の上に光を重ねる (色には透明度を掛けておく)
  vec4 color = vec4(uShadeColor * shaded, shaded);
  color = color * (1.0 - lit) + vec4(uLightColor * lit, lit);
  outColor = color;
}`;

export interface GrooveStyle {
  /** 溝の幅の半分 (画面の pixel) */
  halfWidth: number;
  steepness: number;
  /** 光と影の色 (0〜1 の RGB) と、強さ */
  lightColor: readonly [number, number, number];
  shadeColor: readonly [number, number, number];
  lightGain: number;
  shadeGain: number;
}

interface Programs {
  gl: WebGL2RenderingContext;
  canvas: OffscreenCanvas;
  depth: WebGLProgram;
  light: WebGLProgram;
  depthArray: WebGLVertexArrayObject;
  depthBuffer: WebGLBuffer;
  lightArray: WebGLVertexArrayObject;
  target: WebGLFramebuffer;
  texture: WebGLTexture;
  textureWidth: number;
  textureHeight: number;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type) as WebGLShader;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader を compile できません");
  return shader;
}

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram() as WebGLProgram;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "shader を link できません");
  return program;
}

function setUp(): Programs | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  try {
    const depth = link(gl, DEPTH_VERTEX, DEPTH_FRAGMENT);
    const light = link(gl, LIGHT_VERTEX, LIGHT_FRAGMENT);

    // 線分 1 本、三角 1 つにつき、それを囲む四角形 (三角形 2 枚、6 頂点)。
    // 頂点ごとに「位置、1 点目、2 点目、3 点目 (三角だけ)、種類 (0: 線分、1: 三角)」を持つ
    const depthArray = gl.createVertexArray() as WebGLVertexArrayObject;
    const depthBuffer = gl.createBuffer() as WebGLBuffer;
    gl.bindVertexArray(depthArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, depthBuffer);
    const stride = FLOATS_PER_VERTEX * 4;
    for (const [name, size, offset] of [["aPosition", 2, 0], ["aFirst", 2, 8], ["aSecond", 2, 16], ["aThird", 2, 24], ["aKind", 1, 32]] as const) {
      const location = gl.getAttribLocation(depth, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    }

    const lightArray = gl.createVertexArray() as WebGLVertexArrayObject;
    gl.bindVertexArray(lightArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(light, "aCorner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    return {
      gl,
      canvas,
      depth,
      light,
      depthArray,
      depthBuffer,
      lightArray,
      target: gl.createFramebuffer() as WebGLFramebuffer,
      texture: gl.createTexture() as WebGLTexture,
      textureWidth: 0,
      textureHeight: 0,
    };
  } catch (error) {
    console.warn("blocess: パスの shader を用意できませんでした。線で描きます。", error);
    return null;
  }
}

let programs: Programs | null | undefined;

const FLOATS_PER_VERTEX = 9;
const FLOATS_PER_QUAD = FLOATS_PER_VERTEX * 6;

/** 四角形 (4 隅) を、三角形 2 枚の頂点として書き込む。どの頂点にも、同じ図形の情報を持たせる。 */
function writeQuad(out: Float32Array, at: number, corners: readonly (readonly [number, number])[], shape: readonly number[]): void {
  let index = at;
  for (const corner of [0, 1, 2, 2, 1, 3] as const) {
    const [x, y] = corners[corner] as readonly [number, number];
    out[index++] = x;
    out[index++] = y;
    for (const value of shape) out[index++] = value;
  }
}

/** 線分を囲む四角形。溝の幅の分だけ、線分より大きい。 */
function writeSegment(out: Float32Array, at: number, x1: number, y1: number, x2: number, y2: number, margin: number): void {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = ((x2 - x1) / length) * margin;
  const uy = ((y2 - y1) / length) * margin;
  // 線分の向き (u) と、その直角の向き (-uy, ux) に margin ずつ広げた 4 隅
  writeQuad(
    out,
    at,
    [
      [x1 - ux + uy, y1 - uy - ux],
      [x2 + ux + uy, y2 + uy - ux],
      [x1 - ux - uy, y1 - uy + ux],
      [x2 + ux - uy, y2 + uy + ux],
    ],
    [x1, y1, x2, y2, 0, 0, 0],
  );
}

/** 三角を囲む四角形。 */
function writeTriangle(out: Float32Array, at: number, points: ArrayLike<number>, from: number): void {
  const xs = [points[from] as number, points[from + 2] as number, points[from + 4] as number];
  const ys = [points[from + 1] as number, points[from + 3] as number, points[from + 5] as number];
  const left = Math.min(...xs) - 1;
  const right = Math.max(...xs) + 1;
  const top = Math.min(...ys) - 1;
  const bottom = Math.max(...ys) + 1;
  writeQuad(
    out,
    at,
    [
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom],
    ],
    [xs[0] as number, ys[0] as number, xs[1] as number, ys[1] as number, xs[2] as number, ys[2] as number, 1],
  );
}

/**
 * 溝を描いた画像を返す。使えない環境 (WebGL2 が無い、context を失った) では null。
 * @param segments 線分の並び (x1, y1, x2, y2 を画面の pixel で、線分の数だけ)
 * @param triangles 矢印の先の三角の並び (3 点の x, y を画面の pixel で、三角の数だけ)
 */
export function renderGrooves(
  width: number,
  height: number,
  segments: Float32Array,
  triangles: Float32Array,
  style: GrooveStyle,
): OffscreenCanvas | null {
  if (programs === undefined) programs = setUp();
  if (programs?.gl.isContextLost()) programs = setUp();
  if (!programs || width <= 0 || height <= 0) return null;
  const p = programs;
  const { gl } = p;

  if (p.canvas.width !== width || p.canvas.height !== height) {
    p.canvas.width = width;
    p.canvas.height = height;
  }
  if (p.textureWidth !== width || p.textureHeight !== height) {
    gl.bindTexture(gl.TEXTURE_2D, p.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, p.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, p.texture, 0);
    p.textureWidth = width;
    p.textureHeight = height;
  }
  gl.viewport(0, 0, width, height);

  // 1. 深さの地図
  const segmentCount = segments.length / 4;
  const triangleCount = triangles.length / 6;
  const count = segmentCount + triangleCount;
  const vertices = new Float32Array(count * FLOATS_PER_QUAD);
  for (let i = 0; i < segmentCount; i++) {
    writeSegment(
      vertices,
      i * FLOATS_PER_QUAD,
      segments[i * 4] as number,
      segments[i * 4 + 1] as number,
      segments[i * 4 + 2] as number,
      segments[i * 4 + 3] as number,
      style.halfWidth + 1,
    );
  }
  for (let i = 0; i < triangleCount; i++) writeTriangle(vertices, (segmentCount + i) * FLOATS_PER_QUAD, triangles, i * 6);
  gl.bindFramebuffer(gl.FRAMEBUFFER, p.target);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(p.depth);
  gl.uniform2f(gl.getUniformLocation(p.depth, "uSize"), width, height);
  gl.uniform1f(gl.getUniformLocation(p.depth, "uHalfWidth"), style.halfWidth);
  gl.bindVertexArray(p.depthArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, p.depthBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
  gl.enable(gl.BLEND);
  gl.blendEquation(gl.MAX);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.drawArrays(gl.TRIANGLES, 0, count * 6);
  gl.disable(gl.BLEND);

  // 2. 光と影
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(p.light);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, p.texture);
  gl.uniform1i(gl.getUniformLocation(p.light, "uDepth"), 0);
  gl.uniform2f(gl.getUniformLocation(p.light, "uSize"), width, height);
  gl.uniform1f(gl.getUniformLocation(p.light, "uHalfWidth"), style.halfWidth);
  gl.uniform1f(gl.getUniformLocation(p.light, "uSteepness"), style.steepness);
  gl.uniform3f(gl.getUniformLocation(p.light, "uLightColor"), ...style.lightColor);
  gl.uniform3f(gl.getUniformLocation(p.light, "uShadeColor"), ...style.shadeColor);
  gl.uniform1f(gl.getUniformLocation(p.light, "uLightGain"), style.lightGain);
  gl.uniform1f(gl.getUniformLocation(p.light, "uShadeGain"), style.shadeGain);
  gl.bindVertexArray(p.lightArray);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.bindVertexArray(null);
  return p.canvas;
}
