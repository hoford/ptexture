// Shared kernels: hashing, lattice wrapping, basis noises, and the helper functions available in recipe expressions.
export const CORE = /* glsl-like */ `
// --- hashing: integer only, so every target produces the same lattice values ---
uint pt_mix(uint v) { // RXS-M-XS PCG output permutation (O'Neill 2014; Jarzynski & Olano 2020)
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
uint pt_h2(int x, int y, uint seed) { return pt_mix((uint(x) * 1597334677u) ^ (uint(y) * 3812015801u) ^ seed); }
uint pt_h3(int x, int y, int z, uint seed) { return pt_mix((uint(x) * 1597334677u) ^ (uint(y) * 3812015801u) ^ (uint(z) * 2798796415u) ^ seed); }
float pt_u(uint h) { return float(h >> 8u) * 5.9604645e-8; }

// --- tiling: f > 0 is a lattice period in cells, 0 means unbounded ---
int pt_wrap(float i, float per) { return per > 0.0 ? int(i - per * floor(i / per)) : int(i); }
float pt_frq1(float s, int tile) { return tile > 0 ? max(1.0, floor(s + 0.5)) : s; }
vec2 pt_frq2(vec2 s, int tile) { return tile > 0 ? max(vec2(1.0), floor(s + 0.5)) : s; }
vec3 pt_frq3(vec3 s, int tile) { return tile > 0 ? max(vec3(1.0), floor(s + 0.5)) : s; }
// Weight of detail at frequency f (cells per unit) under a filter footprint fw: fades to 0 at Nyquist.
float pt_aa(float f, float fw) { return clamp(2.0 - 4.0 * f * fw, 0.0, 1.0); }

// --- unit-ish vectors from a hash, without trigonometry ---
vec2 pt_dir(uint h) {
  float a = pt_u(h) * 4.0 - 2.0;
  float b = a + 1.0 > 2.0 ? a - 3.0 : a + 1.0;
  return vec2(b * (2.0 - abs(b)), a * (2.0 - abs(a)));
}
float pt_g3(uint h, vec3 d) { // Perlin 2002: 12 cube-edge gradients
  uint g = (h >> 11u) & 15u;
  float u = g < 8u ? d.x : d.y;
  float v = g < 4u ? d.y : (g == 12u || g == 14u ? d.x : d.z);
  return ((g & 1u) == 0u ? u : -u) + ((g & 2u) == 0u ? v : -v);
}
vec2 pt_quintic2(vec2 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
vec3 pt_quintic3(vec3 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

// --- basis noises: signed, roughly [-1,1]; p in cells, per = period in cells or 0 ---
float pt_perlin2(vec2 p, vec2 per, uint seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 w = pt_quintic2(f);
  int x0 = pt_wrap(i.x, per.x), x1 = pt_wrap(i.x + 1.0, per.x);
  int y0 = pt_wrap(i.y, per.y), y1 = pt_wrap(i.y + 1.0, per.y);
  float a = dot(pt_dir(pt_h2(x0, y0, seed)), f);
  float b = dot(pt_dir(pt_h2(x1, y0, seed)), f - vec2(1.0, 0.0));
  float c = dot(pt_dir(pt_h2(x0, y1, seed)), f - vec2(0.0, 1.0));
  float d = dot(pt_dir(pt_h2(x1, y1, seed)), f - 1.0);
  return 1.5 * mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
float pt_perlin3(vec3 p, vec3 per, uint seed) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 w = pt_quintic3(f);
  int x0 = pt_wrap(i.x, per.x), x1 = pt_wrap(i.x + 1.0, per.x);
  int y0 = pt_wrap(i.y, per.y), y1 = pt_wrap(i.y + 1.0, per.y);
  int z0 = pt_wrap(i.z, per.z), z1 = pt_wrap(i.z + 1.0, per.z);
  float a = mix(pt_g3(pt_h3(x0, y0, z0, seed), f), pt_g3(pt_h3(x1, y0, z0, seed), f - vec3(1.0, 0.0, 0.0)), w.x);
  float b = mix(pt_g3(pt_h3(x0, y1, z0, seed), f - vec3(0.0, 1.0, 0.0)), pt_g3(pt_h3(x1, y1, z0, seed), f - vec3(1.0, 1.0, 0.0)), w.x);
  float c = mix(pt_g3(pt_h3(x0, y0, z1, seed), f - vec3(0.0, 0.0, 1.0)), pt_g3(pt_h3(x1, y0, z1, seed), f - vec3(1.0, 0.0, 1.0)), w.x);
  float d = mix(pt_g3(pt_h3(x0, y1, z1, seed), f - vec3(0.0, 1.0, 1.0)), pt_g3(pt_h3(x1, y1, z1, seed), f - 1.0), w.x);
  return mix(mix(a, b, w.y), mix(c, d, w.y), w.z);
}
float pt_value2(vec2 p, vec2 per, uint seed) {
  vec2 i = floor(p);
  vec2 w = pt_quintic2(p - i);
  int x0 = pt_wrap(i.x, per.x), x1 = pt_wrap(i.x + 1.0, per.x);
  int y0 = pt_wrap(i.y, per.y), y1 = pt_wrap(i.y + 1.0, per.y);
  float v = mix(mix(pt_u(pt_h2(x0, y0, seed)), pt_u(pt_h2(x1, y0, seed)), w.x), mix(pt_u(pt_h2(x0, y1, seed)), pt_u(pt_h2(x1, y1, seed)), w.x), w.y);
  return v * 2.0 - 1.0;
}
float pt_value3(vec3 p, vec3 per, uint seed) {
  vec3 i = floor(p);
  vec3 w = pt_quintic3(p - i);
  int x0 = pt_wrap(i.x, per.x), x1 = pt_wrap(i.x + 1.0, per.x);
  int y0 = pt_wrap(i.y, per.y), y1 = pt_wrap(i.y + 1.0, per.y);
  int z0 = pt_wrap(i.z, per.z), z1 = pt_wrap(i.z + 1.0, per.z);
  float a = mix(mix(pt_u(pt_h3(x0, y0, z0, seed)), pt_u(pt_h3(x1, y0, z0, seed)), w.x), mix(pt_u(pt_h3(x0, y1, z0, seed)), pt_u(pt_h3(x1, y1, z0, seed)), w.x), w.y);
  float b = mix(mix(pt_u(pt_h3(x0, y0, z1, seed)), pt_u(pt_h3(x1, y0, z1, seed)), w.x), mix(pt_u(pt_h3(x0, y1, z1, seed)), pt_u(pt_h3(x1, y1, z1, seed)), w.x), w.y);
  return mix(a, b, w.z) * 2.0 - 1.0;
}
// Sheared simplex grid (Gustavson & McEwan 2022): rows offset by half a cell so an even period tiles.
float pt_simplex2(vec2 p, vec2 per0, uint seed) {
  vec2 per = vec2(per0.x, 2.0 * ceil(per0.y * 0.5));
  vec2 q = per0.y > 0.0 ? vec2(p.x, p.y * per.y / per0.y) : p;
  vec2 s = vec2(q.x + q.y * 0.5, q.y);
  vec2 i0 = floor(s);
  vec2 f0 = s - i0;
  vec2 o1 = f0.x > f0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  float n = 0.0;
  for (int k = 0; k < 3; k++) {
    vec2 i = k == 0 ? i0 : (k == 1 ? i0 + o1 : i0 + 1.0);
    vec2 v = vec2(i.x - i.y * 0.5, i.y);
    vec2 d = q - v;
    float w = max(0.8 - dot(d, d), 0.0);
    // hash the unsheared vertex; doubling x keeps it an integer
    uint h = pt_h2(pt_wrap(v.x * 2.0, per.x * 2.0), pt_wrap(v.y, per.y), seed);
    n += w * w * w * w * dot(pt_dir(h), d);
  }
  return 10.9 * n;
}
float pt_simplex3(vec3 p, vec3 per, uint seed) { // classic skewed grid; does not tile
  vec3 i = floor(p + (p.x + p.y + p.z) / 3.0);
  vec3 a = p - i + (i.x + i.y + i.z) / 6.0;
  vec3 g = step(a.yzx, a);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g, l.zxy);
  vec3 i2 = max(g, l.zxy);
  float n = 0.0;
  for (int k = 0; k < 4; k++) {
    vec3 o = k == 0 ? vec3(0.0) : (k == 1 ? i1 : (k == 2 ? i2 : vec3(1.0)));
    vec3 d = a - o + float(k) / 6.0;
    float w = max(0.6 - dot(d, d), 0.0);
    vec3 c = i + o;
    n += w * w * w * w * pt_g3(pt_h3(int(c.x), int(c.y), int(c.z), seed), d);
  }
  return 32.0 * n;
}
float pt_worley2(vec2 p, vec2 per, uint seed) { // signed F1 for use as a fractal basis: bright bumps
  vec2 i = floor(p);
  float m = 8.0;
  for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(float(x), float(y));
    uint h = pt_h2(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), seed);
    vec2 d = c + vec2(pt_u(h), pt_u(pt_mix(h))) - p;
    m = min(m, dot(d, d));
  } }
  return 1.0 - 2.2 * sqrt(m);
}
float pt_worley3(vec3 p, vec3 per, uint seed) {
  vec3 i = floor(p);
  float m = 8.0;
  for (int z = -1; z <= 1; z++) { for (int y = -1; y <= 1; y++) { for (int x = -1; x <= 1; x++) {
    vec3 c = i + vec3(float(x), float(y), float(z));
    uint h = pt_h3(pt_wrap(c.x, per.x), pt_wrap(c.y, per.y), pt_wrap(c.z, per.z), seed);
    uint h2 = pt_mix(h);
    vec3 d = c + vec3(pt_u(h), pt_u(h2), pt_u(pt_mix(h2))) - p;
    m = min(m, dot(d, d));
  } } }
  return 1.0 - 2.2 * sqrt(m);
}

// --- expression helpers (documented in HELPERS below) ---
float wrapf(float x, float y) { return x - y * floor(x / y); }
float saturate1(float x) { return clamp(x, 0.0, 1.0); }
float remap(float x, float a, float b, float c, float d) { return mix(c, d, clamp((x - a) / (b - a), 0.0, 1.0)); }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / max(k, 1e-5); return min(a, b) - h * h * k * 0.25; }
float smax(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / max(k, 1e-5); return max(a, b) + h * h * k * 0.25; }
float ridge(float x) { return 1.0 - abs(2.0 * x - 1.0); }
float tri(float x) { return 1.0 - abs(2.0 * (x - floor(x)) - 1.0); }
float pulse(float x, float c, float w, float soft) { return 1.0 - smoothstep(w, w + max(soft, 1e-5), abs(x - c)); }
float contrast(float x, float k) { return clamp((x - 0.5) * k + 0.5, 0.0, 1.0); }
float bias(float x, float b) { return x / ((1.0 / b - 2.0) * (1.0 - x) + 1.0); }
float terrace(float x, float n, float sharp) { float k = floor(x * n); float f = x * n - k; return (k + mix(f, smoothstep(0.0, 1.0, smoothstep(0.0, 1.0, f)), sharp)) / n; }
float rand(float x) { return pt_u(pt_mix(uint(int(x * 4093.0 + 0.5)))); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 overlay(vec3 a, vec3 b) { return mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(vec3(0.5), a)); }
vec3 screen(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - b); }
vec3 saturation(vec3 c, float s) { return max(mix(vec3(luma(c)), c, s), vec3(0.0)); }
vec3 hue(vec3 c, float turns) { // rotate about the grey axis
  float a = turns * TAU;
  vec3 k = vec3(0.57735027);
  float q = cos(a);
  return max(c * q + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - q), vec3(0.0));
}
vec3 palette(float t, vec3 a, vec3 b, vec3 c, vec3 d) { return a + b * cos(TAU * (c * t + d)); }
vec3 blackbody(float kelvin) { // Helland's fit to the Planckian locus, converted to linear RGB; peak 1
  float t = clamp(kelvin, 800.0, 20000.0) / 100.0;
  float r = t <= 66.0 ? 1.0 : 1.2929 * pow(t - 60.0, -0.1332);
  float g = t <= 66.0 ? 0.3901 * log(t) - 0.6318 : 1.1299 * pow(t - 60.0, -0.0755);
  float b = t >= 66.0 ? 1.0 : 0.5432 * log(max(t - 10.0, 0.01)) - 1.1963;
  return pow(clamp(vec3(r, g, b), vec3(0.0), vec3(1.0)), vec3(2.2));
}
vec2 rotate(vec2 p, float turns) { float a = turns * TAU; float c = cos(a); float s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
vec2 polar(vec2 p) { vec2 d = p - 0.5; return vec2(atan2(d.y, d.x) / TAU + 0.5, length(d) * 2.0); }

// --- simulation grids ---
int pt_in(int i, int n) { return (i + n) % n; }
// --- a small studio, for a finished colour without an engine ---
// Frame: x right, y in the direction of +v (down a picture whose first row is v = 0), z out of the surface.
vec3 pt_env(float up, float rough) { // bright soft box overhead, warm bounce below; roughness blurs it
  float t = up * 0.5 + 0.5;
  float box = 1.0 / (1.0 + exp(-(up - 0.45) / ((0.05 + rough * 0.9) * 0.35))) * (1.9 - rough * 0.9);
  float hz = up / (0.12 + rough);
  float hor = exp(-hz * hz) * 0.35;
  return vec3(0.16 + 0.22 * t + box * 0.62 + hor, 0.16 + 0.25 * t + box * 0.64 + hor * 0.95, 0.17 + 0.32 * t + box * 0.68 + hor * 0.85) * 0.75;
}
vec3 pt_display(vec3 lin) { // highlight roll-off (after Khronos PBR Neutral, without its toe), then sRGB encoding
  vec3 c = max(lin, vec3(0.0)) * 0.8;
  float peak = max(c.x, max(c.y, c.z));
  if (peak >= 0.76) {
    float np = 1.0 - 0.0576 / (peak - 0.52);
    float g = 1.0 - 1.0 / (0.15 * (peak - np) + 1.0);
    c = c * (np / peak) * (1.0 - g) + vec3(np * g);
  }
  c = clamp(c, vec3(0.0), vec3(1.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 pt_shade(vec3 albedo, vec3 n, float rough, float metal, float ao, vec3 emission, vec3 v, vec3 l) { // linear result
  float a = max(rough * rough, 0.004);
  vec3 h = normalize(l + v);
  float nl = max(dot(n, l), 0.0);
  float nv = max(dot(n, v), 0.001);
  float nh = max(dot(n, h), 0.0);
  float dd = nh * nh * (a * a - 1.0) + 1.0;
  float d = a * a / (3.14159265 * dd * dd);
  float g = 0.5 / (nl * sqrt(nv * nv * (1.0 - a * a) + a * a) + nv * sqrt(nl * nl * (1.0 - a * a) + a * a) + 0.00001);
  vec3 r = 2.0 * dot(n, v) * n - v;
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  vec3 f = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  vec3 diff = albedo * (1.0 - metal);
  vec3 gloss = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - nv, 5.0) * (1.0 - rough);
  return (diff / 3.14159265 * (1.0 - f) + d * g * f) * nl * 3.4 + diff * pt_env(-n.y, 1.0) * ao * 0.8 + pt_env(-r.y, rough) * gloss * ao + emission;
}
// A flat surface seen from above, lit from l: the colour to put on screen (sRGB, 0..1).
vec3 pt_lit(vec3 albedo, vec3 n, float rough, float metal, float ao, vec3 emission, vec3 l) {
  return pt_display(pt_shade(albedo, n, rough, metal, ao, emission, normalize(vec3(0.0, -0.12, 1.0)), normalize(l)));
}
// A globe under one sun, as a planet looks: no fill light (sRGB, 0..1). n and l are in the globe's own frame.
vec3 pt_lit_globe(vec3 albedo, vec3 n, vec3 emission, vec3 l) {
  return pt_display(albedo * (max(dot(n, normalize(l)), 0.0) * 1.5 + 0.006) + emission);
}
`;

// Replacements for the hashing kernels when integers are unavailable (hash: 'float'; AGSL, GLSL ES 1.00).
// A hash is a whole number below 4091^2, held in a float. Every intermediate value is a whole number below 2^24,
// so 32-bit floats compute it exactly and all targets still agree. Mixing is x -> x^3 mod 4091, a permutation
// because 3 does not divide 4090. The lattice repeats every 4091 cells.
export const FLOAT_HASH = /* glsl-like */ `
float pt_m(float x) { // x mod 4091; the correction makes it exact even where division is not
  float r = x - 4091.0 * floor(x / 4091.0);
  return r < 0.0 ? r + 4091.0 : (r >= 4091.0 ? r - 4091.0 : r);
}
float pt_cube(float x) { return pt_m(pt_m(x * x) * x); }
float pt_mix(float v) {
  float b = pt_m(v);
  float a = pt_m(floor((v - b) / 4091.0 + 0.5));
  float c = pt_cube(pt_m(a + pt_cube(pt_m(b + 1.0))));
  return c * 4091.0 + pt_cube(pt_m(b + c + 1.0));
}
float pt_h2(int x, int y, float seed) {
  float fx = pt_m(float(x));
  float fy = pt_m(float(y));
  float sb = pt_m(seed);
  float a = pt_cube(pt_m(pt_cube(pt_m(fx + floor(seed / 4091.0) + sb)) + fy + sb));
  return pt_cube(pt_m(a + fx * 3.0 + fy + 1.0)) * 4091.0 + a;
}
float pt_h3(int x, int y, int z, float seed) {
  float fx = pt_m(float(x));
  float fy = pt_m(float(y));
  float fz = pt_m(float(z));
  float sb = pt_m(seed);
  float a = pt_cube(pt_m(pt_cube(pt_m(pt_cube(pt_m(fx + floor(seed / 4091.0) + sb)) + fy + sb)) + fz));
  return pt_cube(pt_m(a + fx * 3.0 + fy + fz * 5.0 + 1.0)) * 4091.0 + a;
}
float pt_u(float h) { return (h + 0.5) / 16736281.0; }
float pt_g3(float h, vec3 d) {
  float g = h - 16.0 * floor(h / 16.0);
  float u = g < 8.0 ? d.x : d.y;
  float v = g < 4.0 ? d.y : (g == 12.0 || g == 14.0 ? d.x : d.z);
  float gh = floor(g * 0.5);
  return (g - 2.0 * gh < 0.5 ? u : -u) + (gh - 2.0 * floor(gh * 0.5) < 0.5 ? v : -v);
}
`;

// name -> one-line documentation, shown by `ptexture list --functions`
export const HELPERS = {
  wrapf: 'wrapf(x, y) floor-style modulo', saturate1: 'saturate1(x) clamp to 0..1', remap: 'remap(x, a, b, c, d) map a..b to c..d, clamped',
  smin: 'smin(a, b, k) smooth minimum', smax: 'smax(a, b, k) smooth maximum', ridge: 'ridge(x) 1 at x=0.5, 0 at 0 and 1', tri: 'tri(x) triangle wave, period 1',
  pulse: 'pulse(x, centre, halfWidth, softness) band', contrast: 'contrast(x, k) steepen around 0.5, clamped', bias: 'bias(x, b) Schlick bias',
  terrace: 'terrace(x, steps, sharp) strata', rand: 'rand(id) decorrelated random from a cell id', luma: 'luma(rgb)',
  overlay: 'overlay(a, b)', screen: 'screen(a, b)', saturation: 'saturation(rgb, s)', hue: 'hue(rgb, turns)',
  palette: 'palette(t, a, b, c, d) cosine palette (Quilez)', blackbody: 'blackbody(kelvin) emission colour',
  rotate: 'rotate(vec2, turns) breaks tiling unless a multiple of 0.25', polar: 'polar(uv) -> (angle 0..1, radius)',
};
