/**
 * 利用者の特定。Cloudflare Access が付ける JWT (Cf-Access-Jwt-Assertion) を検証する。
 * 検証できなければ null を返し、呼び出し側が 401 にする。
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface AuthEnv {
  /** 例: example.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access の application の AUD tag */
  ACCESS_AUD?: string;
  /** 編集できる人の email。複数ならカンマ区切り。 */
  EDITOR_EMAILS?: string;
  /** 編集できる service token の Client ID (CF-Access-Client-Id)。複数ならカンマ区切り。 */
  EDITOR_SERVICE_TOKENS?: string;
  /** 手元で動かすときの利用者。ACCESS_TEAM_DOMAIN が空で、localhost のときだけ使う。 */
  DEV_USER_EMAIL?: string;
}

export interface User {
  /** 人なら email、service token なら Client ID */
  email: string;
  canEdit: boolean;
}

/** team domain から、JWT の署名を確かめる鍵の取得方法を返す。test では差し替える。 */
export type KeyResolver = (teamDomain: string) => JWTVerifyGetKey;

const remoteKeys = new Map<string, JWTVerifyGetKey>();

export const remoteKeyResolver: KeyResolver = (teamDomain) => {
  let keys = remoteKeys.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    remoteKeys.set(teamDomain, keys);
  }
  return keys;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const list = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== "");

function toUser(email: string, env: AuthEnv): User {
  const normalized = email.trim().toLowerCase();
  return { email: normalized, canEdit: list(env.EDITOR_EMAILS).includes(normalized) };
}

/**
 * service token (人ではなく program) の利用者。JWT に email は無く、common_name に Client ID が入る。
 * Access の policy を通っていれば読める。編集できるのは EDITOR_SERVICE_TOKENS にある Client ID だけ。
 */
function toServiceUser(clientId: string, env: AuthEnv): User {
  const normalized = clientId.trim().toLowerCase();
  return { email: normalized, canEdit: list(env.EDITOR_SERVICE_TOKENS).includes(normalized) };
}

export async function authenticate(request: Request, env: AuthEnv, resolveKey: KeyResolver): Promise<User | null> {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN ?? "").trim();
  if (teamDomain === "") {
    const devEmail = (env.DEV_USER_EMAIL ?? "").trim();
    if (devEmail !== "" && LOCAL_HOSTS.has(new URL(request.url).hostname)) return toUser(devEmail, env);
    return null;
  }
  const audience = (env.ACCESS_AUD ?? "").trim();
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (audience === "" || !token) return null;
  try {
    const { payload } = await jwtVerify(token, resolveKey(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience,
      algorithms: ["RS256"],
    });
    const email = payload.email;
    if (typeof email === "string" && email.trim() !== "") return toUser(email, env);
    const clientId = payload.common_name;
    if (typeof clientId === "string" && clientId.trim() !== "") return toServiceUser(clientId, env);
    return null;
  } catch {
    return null;
  }
}
