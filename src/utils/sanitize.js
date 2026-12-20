const SENSITIVE_PARAM = /token|key|secret|password|passwd|auth|signature|sig|session|cookie|credential/i;

export function sanitizeUrl(input) {
  try {
    const url = new URL(String(input));
    url.username = "";
    url.password = "";
    for (const name of [...url.searchParams.keys()]) {
      if (SENSITIVE_PARAM.test(name)) url.searchParams.set(name, "***");
    }
    return url.href;
  } catch {
    return undefined;
  }
}
