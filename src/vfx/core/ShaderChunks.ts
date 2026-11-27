/**
 * Modular GLSL building blocks supporting the full:
 *   mesh -> vertex mesh distort -> fragment shader -> screen-space post-fx
 * pipeline with zero hard edges.
 */

export const VFX_VERTEX_STANDARD = /* glsl */ `
  uniform float uTime;
  uniform float uVertexDisplaceAmp;
  uniform float uVertexDisplaceFreq;
  uniform float uVertexDisplaceSpeed;
  // Directional 3D impact ripple across mesh surface (e.g. shield dome hit wave)
  uniform vec3 uHitOrigin;
  uniform float uHitRipple; // 0..1 wave travel progress across local mesh

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // 1. Procedural 3D mesh distortion along vertex normal (organic billow/undulation)
    if (uVertexDisplaceAmp > 0.0001) {
      float wave = sin(pos.x * uVertexDisplaceFreq + uTime * uVertexDisplaceSpeed) *
                   cos(pos.y * uVertexDisplaceFreq * 1.1 - uTime * uVertexDisplaceSpeed * 0.85) *
                   sin(pos.z * uVertexDisplaceFreq * 0.9 + uTime * uVertexDisplaceSpeed * 0.7);
      pos += normal * wave * uVertexDisplaceAmp;
    }

    // 2. Physical impact shockwave vertex bulge traveling from uHitOrigin across the mesh
    if (uHitRipple > 0.001 && uHitRipple < 1.0) {
      vec3 dirP = normalize(position + vec3(0.0001));
      vec3 dirH = normalize(uHitOrigin + vec3(0.0001));
      float angDist = acos(clamp(dot(dirP, dirH), -1.0, 1.0)) / 3.14159265; // 0 at hit, 1 opposite
      float front = uHitRipple * 1.15;
      float ring = exp(-pow((angDist - front) / 0.14, 2.0));
      float fade = (1.0 - uHitRipple);
      pos += normal * ring * fade * 0.16;
    }

    vLocalPos = pos;
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vec4 mvPos = viewMatrix * wp;
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const NOISE_AND_WARP_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.02;
      a *= 0.5;
    }
    return v;
  }

  float warpedFbm(vec2 p, float t) {
    vec2 q = vec2(fbm(p + vec2(0.0, t * 0.4)), fbm(p + vec2(5.2, -t * 0.35)));
    return fbm(p + 1.35 * q);
  }
`;

export const SOFT_EDGE_GLSL = /* glsl */ `
  float softUvFeather(vec2 uv, float featherX, float featherY) {
    float fx = smoothstep(0.0, featherX, uv.x) * smoothstep(1.0, 1.0 - featherX, uv.x);
    float fy = smoothstep(0.0, featherY, uv.y) * smoothstep(1.0, 1.0 - featherY, uv.y);
    return fx * fy;
  }

  // Noise-eroded UV feather so the underlying quad/ribbon silhouette is never recognizable
  float organicUvFeather(vec2 uv, float n, float featherX, float featherY) {
    float fx = smoothstep(0.0, featherX, uv.x - (0.5 - n) * 0.14) *
               smoothstep(1.0, 1.0 - featherX, uv.x + (0.5 - n) * 0.14);
    float fy = smoothstep(0.0, featherY, uv.y - (0.5 - n) * 0.1) *
               smoothstep(1.0, 1.0 - featherY, uv.y + (0.5 - n) * 0.1);
    return clamp(fx * fy, 0.0, 1.0);
  }

  // Fades edge-on planes all the way to 0 so cross-plane ribbons & cylinder walls never show seams
  float grazingSoftFade(vec3 normal, vec3 viewDir, float power) {
    float ndv = abs(dot(normalize(normal), normalize(viewDir)));
    return smoothstep(0.04, 0.38, ndv) * pow(clamp(ndv, 0.0, 1.0), power);
  }

  float groundSoftFade(float worldY, float range) {
    return smoothstep(0.0, range, worldY);
  }
`;
