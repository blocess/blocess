import { beforeAll, describe, expect, test } from "vitest";
import { SignJWT, exportJWK, generateKeyPair, createLocalJWKSet, type JWTVerifyGetKey } from "jose";
import { authenticate, type AuthEnv } from "../src/worker/auth.ts";

const TEAM = "example.cloudflareaccess.com";
const AUD = "aud-tag";
const env: AuthEnv = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, EDITOR_EMAILS: "Editor@example.com, second@example.com" };

let keys: JWTVerifyGetKey;
let sign: (claims: Record<string, unknown>, options?: { issuer?: string; audience?: string; expiresIn?: string }) => Promise<string>;
let signWithOtherKey: typeof sign;

beforeAll(async () => {
  const make = async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const signer: typeof sign = (claims, options = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(options.issuer ?? `https://${TEAM}`)
        .setAudience(options.audience ?? AUD)
        .setIssuedAt()
        .setExpirationTime(options.expiresIn ?? "5m")
        .sign(privateKey);
    return { publicKey, signer };
  };
  const real = await make();
  const other = await make();
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(real.publicKey)), kid: "k1", alg: "RS256" }] });
  sign = real.signer;
  signWithOtherKey = other.signer;
});

const request = (token?: string, url = "https://blocess.example.com/api/me") =>
  new Request(url, token ? { headers: { "Cf-Access-Jwt-Assertion": token } } : {});
const run = (token?: string, overrides: AuthEnv = {}, url?: string) =>
  authenticate(request(token, url), { ...env, ...overrides }, (domain) => {
    expect(domain).toBe(TEAM);
    return keys;
  });

describe("Cloudflare Access の JWT", () => {
  test("正しい JWT なら email を取り出し、編集者かどうかを大文字小文字を区別せずに決める", async () => {
    expect(await run(await sign({ email: "editor@example.com" }))).toEqual({ email: "editor@example.com", canEdit: true });
    expect(await run(await sign({ email: "SECOND@example.com" }))).toEqual({ email: "second@example.com", canEdit: true });
    expect(await run(await sign({ email: "viewer@example.com" }))).toEqual({ email: "viewer@example.com", canEdit: false });
  });

  test("JWT がない、署名・発行元・宛先が違う、期限切れ、email がない場合は通さない", async () => {
    expect(await run()).toBeNull();
    expect(await run("abc.def.ghi")).toBeNull();
    expect(await run(await signWithOtherKey({ email: "editor@example.com" }))).toBeNull();
    expect(await run(await sign({ email: "editor@example.com" }, { issuer: "https://other.cloudflareaccess.com" }))).toBeNull();
    expect(await run(await sign({ email: "editor@example.com" }, { audience: "other-aud" }))).toBeNull();
    expect(await run(await sign({ email: "editor@example.com" }, { expiresIn: "-1m" }))).toBeNull();
    expect(await run(await sign({ sub: "service-token" }))).toBeNull();
  });

  test("service token は Client ID で見分け、EDITOR_SERVICE_TOKENS にあるものだけが編集できる", async () => {
    const tokens = { EDITOR_SERVICE_TOKENS: "Agent.access, other.access" };
    expect(await run(await sign({ common_name: "agent.access", sub: "" }), tokens)).toEqual({ email: "agent.access", canEdit: true });
    expect(await run(await sign({ common_name: "reader.access", sub: "" }), tokens)).toEqual({ email: "reader.access", canEdit: false });
    // 設定が無ければ、どの service token も読むだけ
    expect(await run(await sign({ common_name: "agent.access", sub: "" }))).toEqual({ email: "agent.access", canEdit: false });
    // 編集者の email と同じ文字の Client ID でも、編集者にはならない
    expect(await run(await sign({ common_name: "editor@example.com", sub: "" }))).toEqual({ email: "editor@example.com", canEdit: false });
    expect(await run(await signWithOtherKey({ common_name: "agent.access" }), tokens)).toBeNull();
  });

  test("AUD が設定されていなければ、誰も通さない", async () => {
    expect(await run(await sign({ email: "editor@example.com" }), { ACCESS_AUD: "" })).toBeNull();
  });
});

describe("手元で動かすときの利用者", () => {
  const dev: AuthEnv = { ACCESS_TEAM_DOMAIN: "", DEV_USER_EMAIL: "editor@example.com" };
  test("localhost なら DEV_USER_EMAIL の人として扱う", async () => {
    expect(await run(undefined, dev, "http://localhost:5184/api/me")).toEqual({ email: "editor@example.com", canEdit: true });
    expect(await run(undefined, dev, "http://127.0.0.1:5184/api/me")).toEqual({ email: "editor@example.com", canEdit: true });
  });
  test("localhost でなければ、DEV_USER_EMAIL があっても通さない", async () => {
    expect(await run(undefined, dev)).toBeNull();
  });
  test("ACCESS_TEAM_DOMAIN があるときは、DEV_USER_EMAIL を使わない", async () => {
    expect(await run(undefined, { DEV_USER_EMAIL: "editor@example.com" }, "http://localhost:5184/api/me")).toBeNull();
  });
  test("何も設定がなければ通さない", async () => {
    expect(await run(undefined, { ACCESS_TEAM_DOMAIN: "", DEV_USER_EMAIL: "" }, "http://localhost/api/me")).toBeNull();
  });
});
