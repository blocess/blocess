/**
 * 図の凹凸を描く shader (WebGL2)。パスの溝 (くぼみ) と、ブロックの浮き出しを扱う。
 *
 * 線や面は塗らない。高さの地図を作り、その傾きに左上からの光を当てて、影と光だけを出す。
 *
 * 1. 高さ: texture の 2 つの channel に、くぼみの深さ (R) と浮き出しの高さ (G) を描く。
 *    - 線分: 線分からの距離で決まる深さ (中心で 1、縁で 0)。
 *      B には、ブロックとのつなぎ目 (パスの始まりのごく短い間) の印を描く。
 *    - 矢印の先の三角: 縁から内側へ深くなるくぼみ。
 *    - ブロック: 角を丸めた四角の内側が高さ 1 の台で、縁から外へなだらかに下る。
 *    - 選択中のブロック: 浮き出させず、押し込む。縁から内側へ下り、内側は深さ 1 の平らな底になる (A)。
 *    重なった場所は大きいほうを残す (MAX) ので、曲がり角でも交差でも、線と三角の境でも、なめらかにつながる。
 * 2. 光: 高さの傾きから面の向き (法線) を出し、左上の光に向いた斜面を明るく、背いた斜面を暗くする。
 *    溝の影と光を先に描き、その上にブロックの斜面の影と光を重ねる。ブロックの影は、その中を通る溝にも落ちるので、
 *    ブロックの斜面を横切る溝は最も暗くなる。ただし、ブロックとのつなぎ目には光が差し込むので、わずかに明るくする。
 *    平らな場所 (地、溝の底の中心、ブロックの上) は透明のままなので、下に描いたものがそのまま見える。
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
uniform float uRaiseWidth;
/** 溝の濃さ (0〜1)。配置が動いている途中は、溝を浅くして薄く見せる */
uniform float uGrooveAmount;
/** ブロックとのつなぎ目として扱う、パスの始まりからの長さ */
uniform float uSeamLength;
out vec4 outColor;

/** 角を丸めた四角の縁までの、符号付きの距離 (内側が負) */
float toRoundedBox(vec2 p, vec2 center, vec2 halfSize, float radius) {
  vec2 q = abs(p - center) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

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
  if (vKind < 0.5) {
    // 線。vThird は、パスの始まりから線分の両端までの道のり
    vec2 along = vSecond - vFirst;
    float t = clamp(dot(vPosition - vFirst, along) / max(dot(along, along), 0.0001), 0.0, 1.0);
    float distance = length(vPosition - (vFirst + along * t));
    float travelled = mix(vThird.x, vThird.y, t);
    // 溝の断面は、縁と底でなだらかになる U 字
    float profile = 1.0 - smoothstep(0.0, 1.0, distance / uHalfWidth);
    // B には、ブロックとのつなぎ目 (パスの始まりのごく短い間) の印を描く。ここには光が差し込む
    float seam = profile * (1.0 - smoothstep(0.0, uSeamLength, travelled));
    outColor = vec4(profile, 0.0, seam, 0.0) * uGrooveAmount;
  } else if (vKind < 1.5) {
    // 三角: 縁で 0、内側へ入るほど深くなるくぼみ
    float depth = smoothstep(0.0, 1.0, -toTriangle(vPosition, vFirst, vSecond, vThird) / uHalfWidth);
    outColor = vec4(depth * uGrooveAmount, 0.0, 0.0, 0.0);
  } else if (vKind > 2.5) {
    // 選択中のブロック: 押し込んだくぼみ。縁のすぐ内側が最も急で、内側へ入るほどなだらかになり、平らな底に着く。
    // 縁からの距離は、左右の縁までと上下の縁までの、小さいほうをなめらかに取る。
    // そのまま小さいほうを取ると、角の対角線で斜面の向きが急に変わり、影と光の境に線が出る (右上と左下の角)
    vec2 toEdge = vSecond - abs(vPosition - vFirst);
    float blend = max(uRaiseWidth - abs(toEdge.x - toEdge.y), 0.0) / uRaiseWidth;
    float inside = min(toEdge.x, toEdge.y) - blend * blend * uRaiseWidth * 0.25;
    float remaining = 1.0 - clamp(inside / uRaiseWidth, 0.0, 1.0);
    float pressed = vThird.y * (1.0 - remaining * remaining);
    outColor = vec4(0.0, 0.0, 0.0, pressed);
  } else {
    // ブロック: 内側は高さ 1 の台。縁から外へ、uRaiseWidth の間で下る。
    // 縁のすぐ外が最も急で、離れるほどなだらかになる (影と光が、縁で最も濃く、外へ消えていく)。
    // vThird は (角の丸み, 濃さ)。現れる途中のブロックは、濃さの分だけ低くする
    float outside = max(toRoundedBox(vPosition, vFirst, vSecond, vThird.x), 0.0);
    float falling = 1.0 - clamp(outside / uRaiseWidth, 0.0, 1.0);
    float height = vThird.y * falling * falling;
    outColor = vec4(0.0, height, 0.0, 0.0);
  }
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
uniform sampler2D uHeight;
uniform vec2 uSize;
uniform float uHalfWidth;
uniform float uRaiseWidth;
/** 斜面の急さ (幅に対する高さの比)。大きいほど、影と光が強く出る */
uniform float uGrooveSteepness;
uniform float uRaiseSteepness;
uniform vec3 uLightColor;
uniform vec3 uShadeColor;
uniform float uLightGain;
uniform float uShadeGain;
/** ブロックの影が、その中を通る溝を暗くする強さ */
uniform float uCastGain;
/** ブロックとのつなぎ目で、その影を弱める割合 (0〜1) */
uniform float uSeamLight;
out vec4 outColor;
void main() {
  vec2 texel = 1.0 / uSize;
  // texture の v は上向きなので、画面の下は v を減らす向き。
  // R が溝の深さ、G がブロックの浮き出しの高さ、A が選択中のブロックを押し込んだ深さ
  vec4 left = texture(uHeight, vUv - vec2(texel.x, 0.0));
  vec4 right = texture(uHeight, vUv + vec2(texel.x, 0.0));
  vec4 up = texture(uHeight, vUv + vec2(0.0, texel.y));
  vec4 down = texture(uHeight, vUv - vec2(0.0, texel.y));
  // 画面の座標での傾き (それぞれの幅あたり)
  vec2 grooveSlope = vec2(right.r - left.r, down.r - up.r) * 0.5 * uHalfWidth;
  // ブロックの面の高さは「浮き出し - 押し込み」
  vec2 raiseSlope = vec2((right.g - right.a) - (left.g - left.a), (down.g - down.a) - (up.g - up.a)) * 0.5 * uRaiseWidth;
  // 光は左上の手前から
  vec3 light = normalize(vec3(-1.0, -1.0, 1.4));
  // 溝だけの面と、ブロックだけの面で、平らな面との明るさの差を別々に出す。正なら光が当たる斜面、負なら影になる斜面
  float grooveDifference = dot(normalize(vec3(grooveSlope * uGrooveSteepness, 1.0)), light) - light.z;
  float raiseDifference = dot(normalize(vec3(-raiseSlope * uRaiseSteepness, 1.0)), light) - light.z;
  float grooveLit = clamp(grooveDifference * uLightGain, 0.0, 1.0);
  float grooveShade = clamp(-grooveDifference * uShadeGain, 0.0, 1.0);
  float raiseLit = clamp(raiseDifference * uLightGain, 0.0, 1.0);
  float raiseShade = clamp(-raiseDifference * uShadeGain, 0.0, 1.0);

  // ブロックとのつなぎ目には光が差し込む。溝の中のその場所では、ブロックの影 (溝に落ちる分も、上に重ねる分も) を弱める
  vec3 here = texture(uHeight, vUv).rgb;
  float open = 1.0 - uSeamLight * here.b;
  raiseShade *= open;
  // ブロックの影は、その中を通る溝にも落ちる: 溝を、深い場所ほど暗くし、溝の壁に当たる光を消す
  float inShadow = clamp(raiseShade * uCastGain, 0.0, 1.0);
  grooveShade = clamp(grooveShade + inShadow * here.r, 0.0, 1.0);
  grooveLit *= 1.0 - inShadow;

  // 溝の影と光を描き、その上にブロックの斜面の影と光を重ねる (色には透明度を掛けておく)
  vec4 color = vec4(uShadeColor * grooveShade, grooveShade);
  color = color * (1.0 - grooveLit) + vec4(uLightColor * grooveLit, grooveLit);
  color = color * (1.0 - raiseShade) + vec4(uShadeColor * raiseShade, raiseShade);
  color = color * (1.0 - raiseLit) + vec4(uLightColor * raiseLit, raiseLit);
  outColor = color;
}`;

export interface ReliefStyle {
  /** 溝の幅の半分 (画面の pixel) */
  halfWidth: number;
  grooveSteepness: number;
  /** ブロックの縁から外へ、高さが下る幅 (画面の pixel) */
  raiseWidth: number;
  raiseSteepness: number;
  /** 溝の濃さ (0〜1) */
  grooveAmount: number;
  /** ブロックとのつなぎ目として扱う、パスの始まりからの長さ (画面の pixel) */
  seamLength: number;
  /** ブロックとのつなぎ目で、ブロックの影を弱める割合 (0〜1) */
  seamLight: number;
  /** ブロックの影が、その中を通る溝を暗くする強さ */
  castGain: number;
  /** 光と影の色 (0〜1 の RGB) と、強さ */
  lightColor: readonly [number, number, number];
  shadeColor: readonly [number, number, number];
  lightGain: number;
  shadeGain: number;
}

interface Programs {
  gl: WebGL2RenderingContext;
  canvas: OffscreenCanvas;
  /** 高さの texture に、16 bit の小数を使えるか */
  precise: boolean;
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

    // 線分 1 本、三角 1 つ、ブロック 1 つにつき、それを囲む四角形 (三角形 2 枚、6 頂点)。
    // 頂点ごとに「位置、図形の値 3 組、種類 (0: 線分、1: 三角、2: ブロック、3: 選択中のブロック)」を持つ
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

    // 高さは、なだらかな斜面でも段が出ないよう、できれば 16 bit の小数で持つ
    const precise = gl.getExtension("EXT_color_buffer_float") !== null || gl.getExtension("EXT_color_buffer_half_float") !== null;

    return {
      gl,
      canvas,
      precise,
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
    console.warn("blocess: 凹凸の shader を用意できませんでした。2D の描画で代用します。", error);
    return null;
  }
}

let programs: Programs | null | undefined;

/** 線分 1 本を表す数の個数 (renderRelief に渡す segments の並び) */
export const FLOATS_PER_SEGMENT = 6;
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
function writeSegment(
  out: Float32Array,
  at: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  from: number,
  to: number,
  margin: number,
): void {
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
    [x1, y1, x2, y2, from, to, 0],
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

/** ブロック 1 つを表す数の個数 (renderRelief に渡す boxes の並び) */
export const FLOATS_PER_BOX = 7;

/** ブロックを囲む四角形。縁から外へ下る斜面の分だけ、ブロックより大きい (押し込むブロックは、内側だけなので広げない)。 */
function writeBox(out: Float32Array, at: number, boxes: ArrayLike<number>, from: number, margin: number): void {
  const x = boxes[from] as number;
  const y = boxes[from + 1] as number;
  const width = boxes[from + 2] as number;
  const height = boxes[from + 3] as number;
  const pressed = (boxes[from + 6] as number) > 0.5;
  if (pressed) margin = 1;
  writeQuad(
    out,
    at,
    [
      [x - margin, y - margin],
      [x + width + margin, y - margin],
      [x - margin, y + height + margin],
      [x + width + margin, y + height + margin],
    ],
    [x + width / 2, y + height / 2, width / 2, height / 2, boxes[from + 4] as number, boxes[from + 5] as number, pressed ? 3 : 2],
  );
}

export interface ReliefShapes {
  /** 線分の並び (x1, y1, x2, y2 と、パスの始まりから両端までの道のり 2 つを画面の pixel で、線分の数だけ) */
  segments: Float32Array;
  /** 矢印の先の三角の並び (3 点の x, y を画面の pixel で、三角の数だけ) */
  triangles: Float32Array;
  /** ブロックの並び (x, y, 幅, 高さ, 角の丸みを画面の pixel で、濃さを 0〜1 で、押し込むなら 1・浮き出させるなら 0 を、ブロックの数だけ) */
  boxes: Float32Array;
}

/** 凹凸の影と光を描いた画像を返す。使えない環境 (WebGL2 が無い、context を失った) では null。 */
export function renderRelief(width: number, height: number, shapes: ReliefShapes, style: ReliefStyle): OffscreenCanvas | null {
  const { segments, triangles, boxes } = shapes;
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
    if (p.precise) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    // 隣の pixel をちょうど読むので、補間は要らない
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, p.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, p.texture, 0);
    p.textureWidth = width;
    p.textureHeight = height;
  }
  gl.viewport(0, 0, width, height);

  // 1. 高さの地図
  const segmentCount = segments.length / FLOATS_PER_SEGMENT;
  const triangleCount = triangles.length / 6;
  const boxCount = boxes.length / FLOATS_PER_BOX;
  const count = segmentCount + triangleCount + boxCount;
  const vertices = new Float32Array(count * FLOATS_PER_QUAD);
  for (let i = 0; i < segmentCount; i++) {
    const at = i * FLOATS_PER_SEGMENT;
    const from = segments[at + 4] as number;
    writeSegment(
      vertices,
      i * FLOATS_PER_QUAD,
      segments[at] as number,
      segments[at + 1] as number,
      segments[at + 2] as number,
      segments[at + 3] as number,
      from,
      segments[at + 5] as number,
      style.halfWidth + 1,
    );
  }
  for (let i = 0; i < triangleCount; i++) writeTriangle(vertices, (segmentCount + i) * FLOATS_PER_QUAD, triangles, i * 6);
  for (let i = 0; i < boxCount; i++) writeBox(vertices, (segmentCount + triangleCount + i) * FLOATS_PER_QUAD, boxes, i * FLOATS_PER_BOX, style.raiseWidth + 1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, p.target);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(p.depth);
  gl.uniform2f(gl.getUniformLocation(p.depth, "uSize"), width, height);
  gl.uniform1f(gl.getUniformLocation(p.depth, "uHalfWidth"), style.halfWidth);
  gl.uniform1f(gl.getUniformLocation(p.depth, "uRaiseWidth"), style.raiseWidth);
  gl.uniform1f(gl.getUniformLocation(p.depth, "uGrooveAmount"), style.grooveAmount);
  gl.uniform1f(gl.getUniformLocation(p.depth, "uSeamLength"), style.seamLength);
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
  gl.uniform1i(gl.getUniformLocation(p.light, "uHeight"), 0);
  gl.uniform2f(gl.getUniformLocation(p.light, "uSize"), width, height);
  gl.uniform1f(gl.getUniformLocation(p.light, "uHalfWidth"), style.halfWidth);
  gl.uniform1f(gl.getUniformLocation(p.light, "uRaiseWidth"), style.raiseWidth);
  gl.uniform1f(gl.getUniformLocation(p.light, "uGrooveSteepness"), style.grooveSteepness);
  gl.uniform1f(gl.getUniformLocation(p.light, "uRaiseSteepness"), style.raiseSteepness);
  gl.uniform3f(gl.getUniformLocation(p.light, "uLightColor"), ...style.lightColor);
  gl.uniform3f(gl.getUniformLocation(p.light, "uShadeColor"), ...style.shadeColor);
  gl.uniform1f(gl.getUniformLocation(p.light, "uLightGain"), style.lightGain);
  gl.uniform1f(gl.getUniformLocation(p.light, "uShadeGain"), style.shadeGain);
  gl.uniform1f(gl.getUniformLocation(p.light, "uCastGain"), style.castGain);
  gl.uniform1f(gl.getUniformLocation(p.light, "uSeamLight"), style.seamLight);
  gl.bindVertexArray(p.lightArray);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.bindVertexArray(null);
  return p.canvas;
}
