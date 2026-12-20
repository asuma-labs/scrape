export function normalizeHeaders(init) {
  const out = {};
  if (!init) return out;
  let entries;
  if (Array.isArray(init)) entries = init;
  else if (typeof init.entries === "function") entries = init.entries();
  else entries = Object.entries(init);
  for (const [name, value] of entries) {
    if (value === undefined || value === null) continue;
    out[String(name).toLowerCase()] = String(value);
  }
  return out;
}

export function mergeHeaders(...layers) {
  return Object.assign({}, ...layers.map(normalizeHeaders));
}
