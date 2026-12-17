export const STRAND_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aSeed1;
layout(location = 1) in vec4 aSeed2;

uniform float uTime;
uniform float uAspect;
uniform float uDpr;
uniform vec2 uRes;
uniform float uHalfW;
uniform float uHalfH;

uniform int uMode;
uniform float uCamDolly;
uniform float uCamYaw;
uniform float uFocus;
uniform float uDof;
uniform float uWidth;
uniform float uAlpha;
uniform float uCountFrac;

uniform vec2 uOrigin;
uniform float uLength;
uniform float uSpread;
uniform float uReveal;
uniform float uWaveAmp;
uniform float uDroop;
uniform float uCurl;
uniform float uWallX;
uniform float uWallDim;
uniform float uWallSharp;
uniform float uBendType;

uniform float uBeamX;
uniform float uBeamRadius;
uniform float uBeamRoll;
uniform float uHgMix;
uniform float uHgTwist;
uniform float uSnap;
uniform float uTubeMix;
uniform float uTubeScale;
uniform float uTubeX;
uniform float uTubeTiltX;

uniform float uIrisInnerR;
uniform float uIrisOuterR;
uniform float uIrisTilt;
uniform float uIrisY;

out float vCross;
out float vT;
out float vAlpha;
out float vShade;
out float vCoreMix;

vec3 rotY(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}

vec3 rotX(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
}

vec3 rotZ(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
}

vec3 catmullRom(vec3 p0, vec3 p1, vec3 p2, vec3 p3, float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

vec3 evalTubePath(float t) {
  vec3 pts[16];
  pts[0]  = vec3(-2.6, -1.35, -0.5);
  pts[1]  = vec3(-1.8, -0.95, -0.35);
  pts[2]  = vec3(-1.05, -0.35, -0.15);
  pts[3]  = vec3(-0.45,  0.32,  0.05);
  pts[4]  = vec3(-0.05,  0.76,  0.22);
  pts[5]  = vec3( 0.32,  0.84,  0.35);
  pts[6]  = vec3( 0.52,  0.54,  0.42);
  pts[7]  = vec3( 0.36,  0.12,  0.36);
  pts[8]  = vec3(-0.06, -0.16,  0.24);
  pts[9]  = vec3(-0.28, -0.44,  0.18);
  pts[10] = vec3( 0.04, -0.68,  0.25);
  pts[11] = vec3( 0.58, -0.62,  0.32);
  pts[12] = vec3( 1.15, -0.36,  0.22);
  pts[13] = vec3( 1.78, -0.12,  0.05);
  pts[14] = vec3( 2.45,  0.04, -0.15);
  pts[15] = vec3( 3.20,  0.12, -0.35);

  float f = clamp(t, 0.0, 1.0) * 15.0;
  int i = int(floor(f));
  float lt = fract(f);
  int i0 = max(i - 1, 0);
  int i1 = min(i, 15);
  int i2 = min(i + 1, 15);
  int i3 = min(i + 2, 15);
  return catmullRom(pts[i0], pts[i1], pts[i2], pts[i3], lt);
}

vec3 evalFan(float t) {
  float rawA = aSeed1.x;
  float snapped = floor(rawA * 7.0 + 0.5) / 7.0;
  float layerMix = step(0.45, aSeed1.w);
  float aNorm = mix(rawA, snapped + (rawA - 0.5) * 0.06, layerMix);
  float theta0 = (aNorm - 0.5) * uSpread;

  float ox = (uOrigin.x - 0.5) * 2.0 * uHalfW;
  float oy = (0.5 - uOrigin.y) * 2.0 * uHalfH;
  vec2 pos = vec2(ox, oy);

  float lenScale = 0.72 + 0.36 * aSeed1.w;
  float totalLen = uLength * lenScale;
  float maxT = max(uReveal, 0.001);
  float sMax = t * maxT * totalLen;
  const int STEPS = 20;
  float ds = sMax / float(STEPS);

  float freq = 1.6 + 2.0 * aSeed2.z;
  float phase = aSeed2.x * 6.2831853;
  float speed = 0.7 + 0.9 * aSeed2.y;
  float amp = (0.06 + 0.14 * aSeed2.w) * uWaveAmp / 0.15;

  for (int i = 0; i < STEPS; i++) {
    float s = (float(i) + 0.5) * ds;
    float sNorm = s / max(totalLen, 0.001);
    float s0 = 0.28 * totalLen;
    float trumpet = 1.0 - exp(-s / max(s0, 0.001));
    float late = 1.0 - exp(-pow(s / max(s0 * 1.4, 0.001), 2.0));
    float bend = mix(trumpet, late, uBendType);
    float curl = aSeed1.w * (1.0 - aSeed2.z) * theta0 * 0.55 * uCurl * sNorm;
    float waveFade = smoothstep(0.0, 0.35, sNorm);
    float wave = sin(s * freq + phase - uTime * speed * 1.4) * amp * waveFade;
    float droop = -uDroop * sNorm * sNorm * 0.65;
    float heading = 3.14159265 + theta0 * bend + curl + wave;
    vec2 dir = vec2(cos(heading), sin(heading));
    dir.y += droop;
    float dLen = length(dir);
    if (dLen > 0.001) dir /= dLen;
    dir.y = max(dir.y, -0.998);
    pos += dir * ds;
  }

  float az = (aSeed2.w - 0.5) * 1.4;
  float closeBias = step(0.965, aSeed1.z) * 1.8;
  float z = sin(az) * sMax * 0.45 + closeBias * t;
  return vec3(pos, z);
}

vec3 evalBeamHourglassTube(float t, out float shadeOut) {
  float ph = aSeed1.x * 6.2831853;
  float snappedPh = floor(aSeed1.x * 72.0) / 72.0 * 6.2831853;
  float angle = mix(ph, snappedPh, uSnap);

  float rim = pow(abs(cos(angle)), 2.0);
  float tubeShade = mix(0.12, 1.5, rim);
  shadeOut = mix(1.0, tubeShade, uTubeMix);

  float bx = (uBeamX - 0.5) * 2.0 * uHalfW;
  float zSpan = mix(3.2, 2.2, uHgMix);
  float xBeam = bx - t * uReveal * uHalfW * 2.4;
  float rHorn = uBeamRadius * mix(0.15 + 0.85 * t, 1.0, uHgMix);

  vec3 pEndA = vec3(cos(angle) * uBeamRadius, sin(angle) * uBeamRadius, -zSpan * 0.5);
  vec3 pEndB = vec3(cos(angle + uHgTwist) * uBeamRadius, sin(angle + uHgTwist) * uBeamRadius, zSpan * 0.5);
  vec3 pHg = mix(pEndA, pEndB, t);
  pHg = rotZ(pHg, uBeamRoll);
  pHg.x += (uBeamX - 0.5) * 2.0 * uHalfW * (1.0 - uHgMix * 0.65);

  vec3 pHorn = vec3(
    xBeam,
    sin(angle) * rHorn,
    cos(angle) * rHorn
  );
  pHorn = rotZ(pHorn, uBeamRoll);
  vec3 pMorph = mix(pHorn, pHg, uHgMix);

  vec3 pCenter = evalTubePath(t);
  vec3 pNext = evalTubePath(min(t + 0.01, 1.0));
  vec3 tangent = normalize(pNext - pCenter + vec3(0.0001));
  vec3 up = vec3(0.0, 0.0, 1.0);
  vec3 right = normalize(cross(up, tangent));
  vec3 norm = cross(tangent, right);
  float tubeR = 0.048 * (0.65 + 0.5 * aSeed1.y);
  vec3 pTube = pCenter + (right * cos(angle) + norm * sin(angle)) * tubeR;
  pTube = rotX(pTube * uTubeScale, uTubeTiltX);
  pTube.x -= uTubeX * 2.0;

  return mix(pMorph, pTube, uTubeMix);
}

vec3 evalIris(float t) {
  float angle = aSeed1.x * 6.2831853 + aSeed2.x * 0.08;
  float rScale = 0.86 + 0.24 * aSeed1.w;
  float r = mix(uIrisInnerR, uIrisOuterR * rScale, t);
  float coneZ = (t - 0.3) * 0.45;
  vec3 p = vec3(cos(angle) * r, sin(angle) * r, coneZ);
  p = rotX(p, uIrisTilt);
  p.y += (0.5 - uIrisY) * 2.0 * uHalfH;
  return p;
}

vec3 evalLine(float t) {
  float sx = mix(1.0, uBeamX, t * uReveal);
  float wx = (sx - 0.5) * 2.0 * uHalfW;
  float wy = (0.5 - uOrigin.y) * 2.0 * uHalfH;
  return vec3(wx, wy, 0.0);
}

vec3 evalWorld(float t, out float shadeOut) {
  shadeOut = 1.0;
  if (uMode == 0) return evalFan(t);
  if (uMode == 1) return evalBeamHourglassTube(t, shadeOut);
  if (uMode == 2) return evalIris(t);
  return evalLine(t);
}

vec4 toClip(vec3 p) {
  vec3 cp = p;
  cp = rotY(cp, uCamYaw);
  cp.z = 6.0 - uCamDolly - cp.z;
  float fovRad = radians(30.0);
  float f = 1.0 / tan(fovRad * 0.5);
  float zNear = 0.1;
  float zFar = 50.0;
  float w = max(cp.z, 0.15);
  vec4 clip;
  clip.x = cp.x * (f / uAspect);
  clip.y = cp.y * f;
  clip.z = (w * (zFar + zNear) - 2.0 * zFar * zNear) / (zFar - zNear);
  clip.w = w;
  return clip;
}

void main() {
  if (float(gl_InstanceID) > uCountFrac * 1000.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vAlpha = 0.0;
    return;
  }

  int seg = gl_VertexID / 2;
  float side = float((gl_VertexID % 2) * 2 - 1);
  float t = float(seg) / 96.0;
  float dt = 1.0 / 96.0;

  float shade = 1.0;
  vec3 p0 = evalWorld(max(t - dt, 0.0), shade);
  vec3 p1 = evalWorld(t, shade);
  vec3 p2 = evalWorld(min(t + dt, 1.0), shade);

  vec4 c0 = toClip(p0);
  vec4 c1 = toClip(p1);
  vec4 c2 = toClip(p2);

  vec2 s0 = c0.xy / c0.w;
  vec2 s2 = c2.xy / c2.w;

  vec2 dir = normalize((s2 - s0) * vec2(uAspect, 1.0) + vec2(0.00001));
  vec2 norm = vec2(-dir.y, dir.x);
  norm.x /= uAspect;

  float wDist = c1.w;
  float basePx = uWidth * uDpr * (6.0 / max(wDist, 0.4)) * (0.55 + 0.9 * aSeed1.y);
  float dofPx = abs(wDist - uFocus) * uDof * 120.0 * uDpr;
  float totalPx = basePx + dofPx;
  float dofAlpha = basePx / max(totalPx, 0.001);

  vec2 offsetNdc = norm * side * (totalPx / uRes.y);
  gl_Position = c1;
  gl_Position.xy += offsetNdc * c1.w;

  float tipFade = 1.0 - smoothstep(0.94, 1.0, t);
  float startFade = smoothstep(0.0, 0.04, t);
  float wallFade = 1.0;
  if (uMode == 0 && uWallDim > 0.001) {
    float sx = (p1.x / (2.0 * max(uHalfW, 0.001))) + 0.5;
    float raggedX = uWallX + (aSeed2.x - 0.5) * 0.035;
    float behind = 1.0 - smoothstep(raggedX - 0.02 * uWallSharp, raggedX + 0.02, sx);
    wallFade = mix(1.0, 0.30, behind * uWallDim);
  }

  float irisFalloff = (uMode == 2) ? mix(1.1, 0.7, t) : 1.0;

  vCross = side;
  vT = t;
  vAlpha = uAlpha * (0.55 + 0.75 * aSeed1.z) * tipFade * startFade * dofAlpha * wallFade * irisFalloff;
  vShade = shade;
  vCoreMix = (uMode == 2) ? (1.0 - t) : (0.5 + 0.5 * aSeed1.z);
}
`;

export const STRAND_FRAG = `#version 300 es
precision highp float;

in float vCross;
in float vT;
in float vAlpha;
in float vShade;
in float vCoreMix;

uniform vec3 uColHighlight;
uniform vec3 uColGold;
uniform vec3 uColDeep;

out vec4 outColor;

void main() {
  if (vAlpha <= 0.001) discard;
  float x = vCross * 1.45;
  float body = exp(-x * x * 2.4);
  float core = exp(-x * x * 14.0);

  vec3 baseCol = mix(uColDeep, uColGold, smoothstep(0.95, 0.15, vT));
  vec3 col = baseCol * body + uColHighlight * core * (0.65 + 0.5 * vCoreMix);
  float a = (body * 0.65 + core * 0.45) * vAlpha * vShade;

  outColor = vec4(col * a, a);
}
`;

export const BEAD_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aSeed1;
layout(location = 1) in vec4 aSeed2;

uniform float uTime;
uniform float uAspect;
uniform float uDpr;
uniform float uHalfW;
uniform float uHalfH;
uniform float uCamDolly;
uniform float uCamYaw;
uniform float uAlpha;
uniform int uIsBokeh;
uniform float uScrollParallax;

uniform vec2 uOrigin;
uniform float uLength;
uniform float uSpread;
uniform float uWaveAmp;
uniform float uDroop;
uniform float uCurl;
uniform float uWallX;
uniform float uBendType;

out float vAlpha;
out float vSoftness;

vec3 rotY(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}

void main() {
  if (uAlpha <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    return;
  }

  vec3 worldPos = vec3(0.0);
  float sizePx = 8.0;
  float bright = 1.0;
  vSoftness = 2.2;

  if (uIsBokeh == 1) {
    float x = fract(aSeed1.x - uTime * 0.008 * (0.4 + aSeed2.y)) * 2.4 - 1.2;
    float y = (aSeed1.y - 0.5) * 2.0 + sin(uTime * 0.35 + aSeed2.x * 6.283) * 0.08 + uScrollParallax * (0.5 + aSeed1.z);
    worldPos = vec3(x * uHalfW, y * uHalfH, (aSeed1.w - 0.5) * 1.6);
    float r = aSeed1.z;
    sizePx = (10.0 + r * r * 150.0) * uDpr;
    bright = 0.42;
    vSoftness = 1.6;
  } else {
    float rawA = aSeed1.x;
    float theta0 = (rawA - 0.5) * uSpread;
    float ox = (uOrigin.x - 0.5) * 2.0 * uHalfW;
    float oy = (0.5 - uOrigin.y) * 2.0 * uHalfH;
    vec2 pos = vec2(ox, oy);
    float totalLen = uLength * (0.72 + 0.36 * aSeed1.w);
    float ds = totalLen / 28.0;
    float targetSx = uWallX + (aSeed2.x - 0.5) * 0.035 - 0.008;
    float targetWx = (targetSx - 0.5) * 2.0 * uHalfW;

    float freq = 1.6 + 2.0 * aSeed2.z;
    float phase = aSeed2.x * 6.2831853;
    float speed = 0.7 + 0.9 * aSeed2.y;
    float amp = (0.06 + 0.14 * aSeed2.w) * uWaveAmp / 0.15;

    vec2 hitPos = pos;
    bool isWallBead = aSeed1.z < 0.62;
    float hitStep = floor(aSeed2.y * 20.0) + 6.0;

    for (int i = 0; i < 28; i++) {
      float s = (float(i) + 0.5) * ds;
      float sNorm = s / max(totalLen, 0.001);
      float s0 = 0.28 * totalLen;
      float bend = mix(1.0 - exp(-s / max(s0, 0.001)), 1.0 - exp(-pow(s / max(s0 * 1.4, 0.001), 2.0)), uBendType);
      float curl = aSeed1.w * (1.0 - aSeed2.z) * theta0 * 0.55 * uCurl * sNorm;
      float wave = sin(s * freq + phase - uTime * speed * 1.4) * amp * smoothstep(0.0, 0.35, sNorm);
      float heading = 3.14159265 + theta0 * bend + curl + wave;
      vec2 dir = vec2(cos(heading), sin(heading));
      dir.y = max(dir.y - uDroop * sNorm * sNorm * 0.65, -0.998);
      dir = normalize(dir);
      vec2 nextPos = pos + dir * ds;

      if (isWallBead && nextPos.x <= targetWx) {
        float f = clamp((pos.x - targetWx) / max(pos.x - nextPos.x, 0.0001), 0.0, 1.0);
        hitPos = mix(pos, nextPos, f);
        hitPos.x += (aSeed2.w - 0.5) * 0.025;
        break;
      }
      if (!isWallBead && float(i) >= hitStep) {
        hitPos = nextPos;
        break;
      }
      pos = nextPos;
      hitPos = pos;
    }

    worldPos = vec3(hitPos, (aSeed2.w - 0.5) * 0.5);
    float r = aSeed1.y;
    bool isBigDisc = aSeed1.w > 0.93;
    float baseDot = min((3.0 + r * r * 10.0), 13.0);
    sizePx = (isBigDisc ? min(baseDot * 7.0, 110.0) : baseDot) * uDpr * min(uAspect, 1.0);
    bright = isBigDisc ? 0.16 : (0.7 + 1.2 * aSeed2.z);
    vSoftness = isBigDisc ? 1.5 : 3.0;
  }

  vec3 cp = rotY(worldPos, uCamYaw);
  cp.z = 6.0 - uCamDolly - cp.z;
  float f = 1.0 / tan(radians(30.0) * 0.5);
  float w = max(cp.z, 0.15);

  gl_Position = vec4(cp.x * (f / uAspect), cp.y * f, 0.0, w);
  gl_PointSize = clamp(sizePx * (6.0 / w), 1.0, 160.0 * uDpr);
  vAlpha = uAlpha * bright;
}
`;

export const BEAD_FRAG = `#version 300 es
precision highp float;

in float vAlpha;
in float vSoftness;

uniform vec3 uColHighlight;
uniform vec3 uColGold;

out vec4 outColor;

void main() {
  if (vAlpha <= 0.001) discard;
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(uv, uv);
  if (d2 > 1.0) discard;
  float g = exp(-d2 * vSoftness);
  vec3 col = mix(uColGold, uColHighlight, exp(-d2 * 6.0));
  outColor = vec4(col * g * vAlpha, g * vAlpha);
}
`;

export const QUAD_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
uniform vec2 uTexel;
out vec4 outColor;

void main() {
  float w[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec4 acc = texture(uTex, vUv) * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * uTexel * float(i) * 1.4;
    acc += texture(uTex, vUv + off) * w[i];
    acc += texture(uTex, vUv - off) * w[i];
  }
  outColor = acc;
}
`;

export const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSharp;
uniform sampler2D uBlurQ;
uniform sampler2D uBlurE;
uniform vec3 uBgLinear;
out vec4 outColor;

void main() {
  vec3 sharp = texture(uSharp, vUv).rgb;
  vec3 bQ = texture(uBlurQ, vUv).rgb;
  vec3 bE = texture(uBlurE, vUv).rgb;
  vec3 hdr = sharp + bQ * 0.26 + bE * 0.34;
  vec3 mapped = 1.0 - exp(-hdr * 0.95);
  vec3 lin = clamp(uBgLinear + mapped, 0.0, 1.0);
  vec3 srgb = pow(lin, vec3(1.0 / 2.2));
  outColor = vec4(srgb, 1.0);
}
`;
