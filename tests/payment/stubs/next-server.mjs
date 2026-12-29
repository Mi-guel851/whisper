/**
 * Double for next/server: the Next.js server runtime has no meaning outside
 * the framework, and the routes use three of its pieces — the request type
 * (plain Request covers it: routes read .text()/.json()/.headers),
 * NextResponse.json, and `after` for work deferred past the response.
 */
export class NextRequest extends Request {}

export class NextResponse extends Response {
  static json(body, init = {}) {
    return new NextResponse(JSON.stringify(body), {
      status: init.status ?? 200,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  }
}

/**
 * `after(callback)` — work that runs after the response is sent (Next 15+).
 * Outside the framework there is no request lifecycle, so the callback is run
 * immediately and its promise kept in `afterTasks` for the test to await: a
 * deferral must not turn into an unobserved promise, and a test must be able to
 * settle what the route deferred before asserting.
 */
export const afterTasks = [];

export function after(callback) {
  const task = Promise.resolve().then(callback).catch(() => {});
  afterTasks.push(task);
  return task;
}
