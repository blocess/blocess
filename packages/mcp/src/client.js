/** blocess の HTTP API の呼び出し。 */

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   */
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * @typedef {object} ClientOptions
 * @property {string} url blocess の URL (例: http://127.0.0.1:5184)
 * @property {string} [clientId] Cloudflare Access の service token の Client ID
 * @property {string} [clientSecret] Cloudflare Access の service token の Client Secret
 * @property {typeof fetch} [fetch] test 用の差し替え
 */

/** @param {ClientOptions} options */
export function createClient(options) {
  const base = new URL(options.url);
  if (base.protocol !== "http:" && base.protocol !== "https:") {
    throw new Error(`BLOCESS_URL は http か https の URL にしてください: ${options.url}`);
  }
  const hasId = Boolean(options.clientId);
  const hasSecret = Boolean(options.clientSecret);
  if (hasId !== hasSecret) {
    throw new Error("service token は、Client ID と Client Secret の両方を指定してください");
  }
  // secret を暗号化されない通信に載せない (手元の server は除く)
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (hasSecret && base.protocol !== "https:" && !local) {
    throw new Error("service token を使うときは、https の URL を指定してください");
  }
  const doFetch = options.fetch ?? fetch;
  const origin = base.origin;

  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   */
  async function call(method, path, body) {
    /** @type {Record<string, string>} */
    const headers = { Accept: "application/json" };
    if (hasId) {
      headers["CF-Access-Client-Id"] = /** @type {string} */ (options.clientId);
      headers["CF-Access-Client-Secret"] = /** @type {string} */ (options.clientSecret);
    }
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await doFetch(`${origin}${path}`, {
        method,
        headers,
        // Access の login 画面への redirect を追わない (HTML を JSON として読もうとして分かりにくい失敗になるため)
        redirect: "manual",
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new ApiError(0, "unreachable", `${origin} に接続できません: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.status >= 300 && response.status < 400) {
      throw new ApiError(
        response.status,
        "unauthorized",
        "Cloudflare Access の login 画面に転送されました。service token の指定と、Access の policy (Service Auth) を確かめてください",
      );
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiError(response.status, data?.error ?? "unknown", data?.message ?? `失敗しました (${response.status})`);
    }
    return data;
  }

  /** @param {string} id */
  const path = (id) => `/api/diagrams/${encodeURIComponent(id)}`;

  return {
    origin,
    /** 図を画面で開く URL @param {string} id */
    viewUrl: (id) => `${origin}/#/d/${encodeURIComponent(id)}`,
    me: () => call("GET", "/api/me"),
    list: () => call("GET", "/api/diagrams"),
    /** @param {string} name */
    create: (name) => call("POST", "/api/diagrams", { name }),
    /** @param {string} id */
    outline: (id) => call("GET", `${path(id)}/outline`),
    /** @param {string} id @param {unknown[]} commands */
    commands: (id, commands) => call("POST", `${path(id)}/commands`, { commands }),
  };
}

/** @typedef {ReturnType<typeof createClient>} Client */
