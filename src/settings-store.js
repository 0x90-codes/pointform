import { DEFAULT, validateSettings } from './model.js';

/**
 * A single validated settings owner. Renderers and controls see a stable,
 * enumerable read-only view; only the controller can publish a new snapshot.
 */
export function createSettingsStore(initial = DEFAULT) {
  let snapshot = Object.freeze(validateSettings(initial));
  let revision = 0;
  const state = {};
  for (const key of Object.keys(DEFAULT)) {
    Object.defineProperty(state, key, { enumerable: true, get: () => snapshot[key] });
  }
  Object.freeze(state);
  const replace = next => {
    const validated = validateSettings(next);
    if (Object.keys(DEFAULT).some(key => snapshot[key] !== validated[key])) {
      snapshot = Object.freeze(validated);
      revision++;
    }
    return snapshot;
  };
  return Object.freeze({
    state,
    get revision() { return revision; },
    snapshot: () => snapshot,
    replace,
    update: patch => replace({ ...snapshot, ...patch }),
  });
}
