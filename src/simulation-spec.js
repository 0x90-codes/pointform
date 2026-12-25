// Shared numerical policy for the JS and GLSL implementations. Use the same
// bounded timestep and integer hash in both, not a driver-dependent sin hash.
export const SIM = Object.freeze({
  step: 1 / 60,
  maxFrame: 0.05,
  flowDepth: 0.7,
  flatDepth: 0.22,
  flowMotion: 3.7,
  normalMotion: 0.34,
  pointerMin: 0.003,
  shockDuration: 1.55,
  shockSpeed: 1.42,
  shockWidth: 0.11,
});

export function elevation(mode) {
  return mode === 'particles' ? SIM.flatDepth : mode === 'flow' ? SIM.flowDepth : 1;
}

export function particleRandom(index, seed) {
  let n = (index + Math.imul(seed >>> 0, 747796405)) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d) >>> 0;
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b) >>> 0;
  n = (n ^ (n >>> 16)) >>> 0;
  return (n >>> 8) / 16777216 * 2 - 1;
}

export function makeParticleRandoms(count, seed) {
  const result = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    result[i * 3] = particleRandom(i + 1, seed);
    result[i * 3 + 1] = particleRandom(i + 21, seed);
    result[i * 3 + 2] = particleRandom(i + 93, seed);
  }
  return result;
}

export function initialPositions(points, settings, previous = null) {
  const count = points.length / 6;
  const result = new Float32Array(points.length);
  for (let i = 0; i < count; i++) {
    const j = i * 6;
    if (previous?.length) {
      const oldCount = previous.length / 6;
      const old = Math.min(oldCount - 1, Math.floor(i / count * oldCount)) * 6;
      result.set(previous.subarray(old, old + 3), j);
    } else {
      result[j] = points[j];
      result[j + 1] = points[j + 1];
      result[j + 2] = points[j + 2] * settings.depth * elevation(settings.mode);
    }
  }
  return result;
}

export function frameSubsteps(dt, speed) {
  const elapsed = Math.min(SIM.maxFrame, Math.max(0, dt)) * speed;
  const count = Math.max(1, Math.ceil(elapsed / SIM.step));
  return { count, dt: elapsed / count };
}

// GLfloat literals must include a decimal point; all shared constants are
// small finite decimal numbers. Interpolation here is only from static SIM.
export const glFloat = value => Number.isInteger(value) ? value.toFixed(1) : String(value);
