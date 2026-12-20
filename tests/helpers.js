function abortError() {
  return new DOMException("The operation was aborted", "AbortError");
}

export function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init
  });
}

export function createMockFetch(handler) {
  const calls = [];
  const mock = (url, init = {}) => {
    const call = {
      url: String(url),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: init.body,
      signal: init.signal
    };
    calls.push(call);
    return new Promise((resolve, reject) => {
      if (init.signal?.aborted) return reject(abortError());
      init.signal?.addEventListener("abort", () => reject(abortError()), { once: true });
      Promise.resolve()
        .then(() => handler(call, calls.length))
        .then(resolve, reject);
    });
  };
  mock.calls = calls;
  return mock;
}

export async function cheerioAvailable() {
  try {
    await import("cheerio");
    return true;
  } catch {
    return false;
  }
}
