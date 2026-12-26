// The App's server as a test's person reaches it: a request that brings the server's key also carries
// the session of a browser that key signed in, since the key alone approves and answers nothing.

type Handle = (request: Request) => Promise<Response>

export function signedIn(handle: Handle, token: string): Handle {
  let session: Promise<string> | undefined
  const signIn = async ({ url, headers }: Request) => {
    const own = { host: headers.get("host") ?? "", "x-qualitylayer-token": token }
    const target = new URL("/api/session", url)
    const answer = await handle(new Request(target, { method: "POST", headers: own }))
    return answer.headers.get("set-cookie")?.split(";")[0] ?? ""
  }
  return async (request) => {
    if (request.headers.get("x-qualitylayer-token") !== token || request.headers.has("cookie"))
      return handle(request)
    session ??= signIn(request)
    const headers = new Headers(request.headers)
    headers.set("cookie", await session)
    return handle(new Request(request, { headers }))
  }
}
