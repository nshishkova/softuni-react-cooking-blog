import { expireSession, getSession, saveSession } from "./session";

const baseUrl = "https://wdbphrvyoroyjmpwkelo.supabase.co";
const restUrl = `${baseUrl}/rest/v1`;
const authUrl = `${baseUrl}/auth/v1`;
const storageUrl = `${baseUrl}/storage/v1/object/images`;
const publicStorageUrl = `${baseUrl}/storage/v1/object/public/images`;

async function baseRequest(url, path = "/", method = "GET", data = null, opts = {}) {
    const accessToken = await getAccessToken();

    const options = {
        ...opts,
        headers: {
            ...opts.headers,
            apiKey: import.meta.env.VITE_API_KEY,
            Prefer: "return=representation",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
    };

    if (method !== "GET") {
        options.method = method;
    }

    if (data) {
        options.headers["Content-Type"] = options.headers["Content-Type"] || "application/json";
        options.body = data instanceof File ? data : JSON.stringify(data);
    }

    let response = await fetch(`${url}${path}`, options);

    // The token was rejected (e.g. expired while the tab was asleep): renew it and try once more
    if (response.status === 401 && accessToken) {
        const session = await refreshSession();

        if (session) {
            options.headers.Authorization = `Bearer ${session.access_token}`;
            response = await fetch(`${url}${path}`, options);
        }
    }

    if (!response.ok) {
        throw new Error(await getErrorMessage(response));
    }

    if (response.status === 204) {
        return null;
    }

    return response.json();
}

export default async function request(path = "/", method = "GET", data = null, opts = {}) {
    return baseRequest(restUrl, path, method, data, opts);
}

export const authRequest = async (path = "/", method = "GET", data = null, opts = {}) => {
    return baseRequest(authUrl, path, method, data, opts);
};

// Returns the public URL of a file in the "images" bucket.
export const getImageUrl = (fileName) => `${publicStorageUrl}/${fileName}`;

// Uploads a file to the "images" bucket and returns its public URL.
export const storageRequest = async (fileName, file) => {
    await baseRequest(storageUrl, `/${fileName}`, "POST", file, {
        headers: {
            'Content-Type': file.type || "application/octet-stream",
        }
    });

    return getImageUrl(fileName);
};

// Supabase returns errors as JSON with different field names depending on the service.
async function getErrorMessage(response) {
    try {
        const body = await response.json();

        return body.msg || body.message || body.error_description || body.error || `HTTP error! status: ${response.status}`;
    } catch {
        return `HTTP error! status: ${response.status}`;
    }
}

// The Supabase login token is valid for about one hour. With the refresh token from the login,
// we get a new one shortly before it runs out, so the user stays logged in.
const refreshMargin = 60; // seconds before the token expires

// Returns a valid login token, or null for guests
export async function getAccessToken() {
    const session = getSession();

    if (!session?.access_token) {
        return null;
    }

    const now = Date.now() / 1000;
    const isAboutToExpire = session.expires_at && now > session.expires_at - refreshMargin;

    if (!isAboutToExpire) {
        return session.access_token;
    }

    const newSession = await refreshSession();

    return newSession?.access_token ?? null;
}

// When several requests need a new token at the same time, they share one refresh request
let refreshPromise = null;

export function refreshSession() {
    if (!refreshPromise) {
        refreshPromise = requestNewSession().finally(() => {
            refreshPromise = null;
        });
    }

    return refreshPromise;
}

async function requestNewSession() {
    const session = getSession();

    if (!session?.refresh_token) {
        expireSession();
        return null;
    }

    try {
        const response = await fetch(`${authUrl}/token?grant_type=refresh_token`, {
            method: "POST",
            headers: {
                apiKey: import.meta.env.VITE_API_KEY,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ refresh_token: session.refresh_token }),
        });

        if (!response.ok) {
            // Supabase says the login can't be renewed (e.g. logged out elsewhere): log out here too.
            // Server errors (5xx) are temporary, so the user stays logged in.
            if (response.status < 500) {
                expireSession();
            }

            return null;
        }

        const newSession = await response.json();
        saveSession(newSession);

        return newSession;
    } catch {
        // No internet: keep the login, the request will show its usual error
        return null;
    }
}
