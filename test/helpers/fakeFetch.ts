/*

Test stand-in for `fetch`: records every call and answers with the given handler,
so Volvo code is tested without touching the network.

*/

export interface FakeCall {
    url: string;
    method: string;
    headers: Headers;
    body: string;
    signal?: AbortSignal;
}

// Handler that never answers, like a hung server: it only rejects when the caller aborts, as real fetch does.
export function hang(call: FakeCall): Promise<Response> {
    return new Promise((_, reject) => {
        call.signal?.addEventListener('abort', () => reject(call.signal?.reason));
    });
}

export function fakeFetch(handler: (call: FakeCall) => Response | Promise<Response>): {
    fetchFn: typeof fetch;
    calls: FakeCall[];
} {
    const calls: FakeCall[] = [];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
        let url: string;
        if (typeof input === 'string') {
            url = input;
        } else if (input instanceof URL) {
            url = input.toString();
        } else {
            url = input.url;
        }
        const call: FakeCall = {
            url,
            method: init?.method ?? 'GET',
            headers: new Headers(init?.headers),
            body: init?.body === undefined || init.body === null ? '' : String(init.body),
            signal: init?.signal ?? undefined,
        };
        calls.push(call);
        return handler(call);
    }) as typeof fetch;
    return { fetchFn, calls };
}

export function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
