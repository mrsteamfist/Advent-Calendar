/**
 * Sign-in end to end: Google and Sign in with Apple against a mock OpenID
 * provider (real HTTP, real signed ID tokens, PKCE and client-secret checks),
 * through the real Express app and sessions on in-memory Postgres (PGlite).
 * No request leaves the machine. Replit sign-in itself needs replit.com and
 * isn't exercised here beyond keeping its routes, user ids and sessions.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const SESSION_SECRET = "auth-test-session-secret";
type Json = Record<string, any>;

let pglite: PGlite;
let socketServer: PGLiteSocketServer;
let httpServer: Server;
let baseUrl: string;
let closePool: () => Promise<void>;
let resetDiscovery: () => void;
let waitForGeneration: (calendarId: string) => Promise<void>;

// ---------------------------------------------------------------- mock IdP

const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

type Grant = {
  sub: string;
  email?: string;
  name?: string;
  nonce: string;
  redirectUri: string;
  codeChallenge?: string;
  /** Issue the ID token with a different nonce (attack simulation). */
  wrongNonce?: boolean;
};

/** A minimal OpenID provider: discovery, JWKS and a checking token endpoint. */
class MockIdP {
  issuer = "";
  codes = new Map<string, Grant>();
  tokenRequests: URLSearchParams[] = [];
  private server!: Server;
  private keys = generateKeyPairSync("rsa", { modulusLength: 2048 });

  constructor(
    private clientId: string,
    private checkClient: (params: URLSearchParams) => string | null,
  ) {}

  async start() {
    this.server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", this.issuer);
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === "/.well-known/openid-configuration") {
        return send(200, {
          issuer: this.issuer,
          authorization_endpoint: `${this.issuer}/authorize`,
          token_endpoint: `${this.issuer}/token`,
          jwks_uri: `${this.issuer}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          code_challenge_methods_supported: ["S256"],
        });
      }
      if (url.pathname === "/jwks") {
        const jwk = this.keys.publicKey.export({ format: "jwk" });
        return send(200, { keys: [{ ...jwk, kid: "test-key", alg: "RS256", use: "sig" }] });
      }
      if (url.pathname === "/token" && req.method === "POST") {
        let raw = "";
        req.on("data", (chunk) => (raw += chunk));
        req.on("end", () => {
          const params = new URLSearchParams(raw);
          this.tokenRequests.push(params);
          const fail = (error: string) => send(400, { error });
          const clientProblem = this.checkClient(params);
          if (clientProblem) return fail(clientProblem);
          const grant = this.codes.get(params.get("code") ?? "");
          this.codes.delete(params.get("code") ?? ""); // single use
          if (!grant) return fail("invalid_grant");
          if (params.get("redirect_uri") !== grant.redirectUri) return fail("redirect_uri_mismatch");
          if (grant.codeChallenge) {
            const verifier = params.get("code_verifier") ?? "";
            if (b64url(createHash("sha256").update(verifier).digest()) !== grant.codeChallenge) {
              return fail("invalid_grant: PKCE");
            }
          }
          const now = Math.floor(Date.now() / 1000);
          send(200, {
            access_token: "mock-access-token",
            token_type: "Bearer",
            expires_in: 300,
            id_token: this.idToken({
              iss: this.issuer,
              aud: this.clientId,
              sub: grant.sub,
              iat: now,
              exp: now + 300,
              nonce: grant.wrongNonce ? "not-the-nonce" : grant.nonce,
              ...(grant.email ? { email: grant.email } : {}),
              ...(grant.name ? { name: grant.name } : {}),
            }),
          });
        });
        return;
      }
      send(404, { error: "not_found" });
    });
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  idToken(claims: Json) {
    const header = b64url(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" }));
    const payload = b64url(JSON.stringify(claims));
    const signature = sign("sha256", Buffer.from(`${header}.${payload}`), this.keys.privateKey);
    return `${header}.${payload}.${b64url(signature)}`;
  }

  stop() {
    return new Promise((resolve) => this.server.close(resolve));
  }
}

const GOOGLE_CLIENT_ID = "google-client.apps.example";
const GOOGLE_CLIENT_SECRET = "google-secret";
const APPLE_SERVICES_ID = "com.example.daybyday.web";
const APPLE_TEAM_ID = "TEAMID1234";
const APPLE_KEY_ID = "KEYID56789";
const appleKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });

/** Verify Apple's client secret the way Apple does: ES256, iss/sub/aud/exp/kid. */
function checkAppleClientSecret(params: URLSearchParams, issuer: () => string, publicKey: KeyObject) {
  if (params.get("client_id") !== APPLE_SERVICES_ID) return "invalid_client: id";
  const [h, p, s] = (params.get("client_secret") ?? "").split(".");
  if (!h || !p || !s) return "invalid_client: not a JWT";
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  const ok = verify(
    "sha256",
    Buffer.from(`${h}.${p}`),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(s, "base64url"),
  );
  if (!ok) return "invalid_client: signature";
  if (header.alg !== "ES256" || header.kid !== APPLE_KEY_ID) return "invalid_client: header";
  if (claims.iss !== APPLE_TEAM_ID || claims.sub !== APPLE_SERVICES_ID) return "invalid_client: iss/sub";
  if (claims.aud !== issuer()) return "invalid_client: aud";
  const now = Math.floor(Date.now() / 1000);
  if (!(claims.exp > now && claims.exp - claims.iat <= 300)) return "invalid_client: exp";
  return null;
}

let google: MockIdP;
let apple: MockIdP;

// ---------------------------------------------------------------- helpers

async function applySchema(db: PGlite) {
  const { generateDrizzleJson, generateMigration } = await import("drizzle-kit/api");
  const schema = await import("@workspace/db/schema");
  const statements = await generateMigration(
    generateDrizzleJson({}),
    generateDrizzleJson(schema as Record<string, unknown>),
  );
  for (const statement of statements) await db.exec(statement);
}

/** A tiny cookie jar: name -> value, plus the raw Set-Cookie lines seen. */
class Jar {
  cookies = new Map<string, string>();
  lastSetCookies: string[] = [];
  take(res: Response) {
    this.lastSetCookies = res.headers.getSetCookie();
    for (const line of this.lastSetCookies) {
      const [pair] = line.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!value || /Expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header(only?: string[]) {
    return [...this.cookies]
      .filter(([name]) => !only || only.includes(name))
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
}

async function request(
  method: string,
  path: string,
  jar: Jar,
  options: { body?: URLSearchParams; cookies?: string[] } = {},
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    redirect: "manual",
    headers: {
      cookie: jar.header(options.cookies),
      ...(options.body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: options.body?.toString(),
  });
  jar.take(res);
  return res;
}

async function me(jar: Jar) {
  const res = await request("GET", "/api/me", jar);
  return { status: res.status, body: res.status === 200 ? ((await res.json()) as Json) : null };
}

/** Start sign-in; returns the provider URL's parameters. */
async function startSignIn(provider: "google" | "apple", jar: Jar, returnTo = "/dashboard") {
  const res = await request("GET", `/api/auth/${provider}/login?returnTo=${encodeURIComponent(returnTo)}`, jar);
  assert.equal(res.status, 302, await res.text());
  const location = new URL(res.headers.get("location")!);
  return { location, params: location.searchParams };
}

/** The provider "authenticates" the user and hands back a code. */
function issueCode(idp: MockIdP, params: URLSearchParams, grant: Partial<Grant> & { sub: string }) {
  const code = randomUUID();
  idp.codes.set(code, {
    nonce: params.get("nonce")!,
    redirectUri: params.get("redirect_uri")!,
    codeChallenge: params.get("code_challenge") ?? undefined,
    ...grant,
  });
  return code;
}

async function googleSignIn(jar: Jar, grant: Partial<Grant> & { sub: string }) {
  const { params } = await startSignIn("google", jar);
  const code = issueCode(google, params, grant);
  return request(
    "GET",
    `/api/auth/google/callback?code=${code}&state=${params.get("state")}`,
    jar,
  );
}

async function appleSignIn(
  jar: Jar,
  grant: Partial<Grant> & { sub: string },
  user?: Json,
) {
  const { params } = await startSignIn("apple", jar);
  const code = issueCode(apple, params, grant);
  const body = new URLSearchParams({ code, state: params.get("state")! });
  if (user) body.set("user", JSON.stringify(user));
  // A cross-site form POST: the Lax session cookie is not sent, only the
  // SameSite=None transaction cookie.
  return request("POST", "/api/auth/apple/callback", jar, {
    body,
    cookies: ["dbd.apple_tx"],
  });
}

/** A session made the way express-session stores it (existing Replit users). */
async function replitStyleSession(userId: string) {
  await pglite.query(
    "insert into users (id, display_name) values ($1, 'Replit person') on conflict do nothing",
    [userId],
  );
  const sid = randomUUID();
  const expires = new Date(Date.now() + 3_600_000);
  await pglite.query("insert into sessions (sid, sess, expire) values ($1, $2, $3)", [
    sid,
    JSON.stringify({
      cookie: { originalMaxAge: 3_600_000, expires: expires.toISOString(), httpOnly: true, path: "/", sameSite: "lax" },
      userId,
    }),
    expires,
  ]);
  const signature = createHmac("sha256", SESSION_SECRET).update(sid).digest("base64").replace(/=+$/, "");
  const jar = new Jar();
  jar.cookies.set("dbd.sid", encodeURIComponent(`s:${sid}.${signature}`));
  return jar;
}

// ---------------------------------------------------------------- setup

before(async () => {
  google = new MockIdP(GOOGLE_CLIENT_ID, (params) =>
    params.get("client_id") === GOOGLE_CLIENT_ID && params.get("client_secret") === GOOGLE_CLIENT_SECRET
      ? null
      : "invalid_client",
  );
  apple = new MockIdP(APPLE_SERVICES_ID, (params) =>
    checkAppleClientSecret(params, () => apple.issuer, appleKeys.publicKey),
  );
  await google.start();
  await apple.start();

  pglite = await PGlite.create();
  await applySchema(pglite);
  socketServer = new PGLiteSocketServer({ db: pglite, host: "127.0.0.1", port: 0, maxConnections: 10 });
  await socketServer.start();

  process.env["DATABASE_URL"] = `postgresql://postgres:postgres@${socketServer.getServerConn()}/postgres?sslmode=disable`;
  process.env["DATABASE_POOL_MAX"] = "1";
  process.env["SESSION_SECRET"] = SESSION_SECRET;
  process.env["LOG_LEVEL"] = "silent";
  delete process.env["REPL_ID"];
  process.env["GOOGLE_OAUTH_CLIENT_ID"] = GOOGLE_CLIENT_ID;
  process.env["GOOGLE_OAUTH_CLIENT_SECRET"] = GOOGLE_CLIENT_SECRET;
  process.env["GOOGLE_ISSUER_URL"] = google.issuer;
  process.env["APPLE_SIGNIN_SERVICES_ID"] = APPLE_SERVICES_ID;
  process.env["APPLE_SIGNIN_TEAM_ID"] = APPLE_TEAM_ID;
  process.env["APPLE_SIGNIN_KEY_ID"] = APPLE_KEY_ID;
  // Stored the way Replit Secrets often hold a PEM: one line, literal "\n".
  process.env["APPLE_SIGNIN_PRIVATE_KEY"] = (
    appleKeys.privateKey.export({ format: "pem", type: "pkcs8" }) as string
  ).replace(/\n/g, "\\n");
  process.env["APPLE_ISSUER_URL"] = apple.issuer;

  const { default: app } = await import("./app.ts");
  const { pool } = await import("@workspace/db");
  const providers = await import("./lib/oauthProviders.ts");
  const moderation = await import("./lib/moderation.ts");
  const generation = await import("./lib/calendarGeneration.ts");
  closePool = () => pool.end();
  resetDiscovery = providers.resetProviderDiscoveryForTests;
  waitForGeneration = generation.waitForCalendarGeneration;
  // No AI here: moderation passes everything; the preview fails fast
  // ("AI generation isn't set up"), which is fine for ownership checks.
  moderation.setModerationEvaluatorForTests(async () => ({
    nsfw: 0,
    inappropriateLanguage: 0,
    dangerous: 0,
  }));
  delete process.env["AI_INTEGRATIONS_OPENAI_BASE_URL"];
  delete process.env["AI_INTEGRATIONS_OPENAI_API_KEY"];

  httpServer = await new Promise<Server>((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer?.close(resolve));
  await closePool?.();
  await socketServer?.stop();
  await pglite?.close();
  await google?.stop();
  await apple?.stop();
});

// ---------------------------------------------------------------- tests

describe("sign-in providers", () => {
  it("lists only configured providers, Replit first when it is set up", async () => {
    const list = async () =>
      ((await (await fetch(`${baseUrl}/api/auth/providers`)).json()) as Json).providers.map(
        (p: Json) => p.id,
      );
    assert.deepEqual(await list(), ["google", "apple"]);

    process.env["REPL_ID"] = "test-repl-id";
    assert.deepEqual(await list(), ["replit", "google", "apple"]);
    delete process.env["REPL_ID"];

    const secret = process.env["GOOGLE_OAUTH_CLIENT_SECRET"];
    delete process.env["GOOGLE_OAUTH_CLIENT_SECRET"];
    try {
      assert.deepEqual(await list(), ["apple"], "a half-configured provider is hidden");
      const res = await fetch(`${baseUrl}/api/auth/google/login`, { redirect: "manual" });
      assert.equal(res.status, 404);
    } finally {
      process.env["GOOGLE_OAUTH_CLIENT_SECRET"] = secret;
    }
    assert.equal((await fetch(`${baseUrl}/api/auth/github/login`, { redirect: "manual" })).status, 404);
  });

  it("signs in with Google using PKCE, state and nonce, as its own account", async () => {
    const jar = new Jar();
    const { location, params } = await startSignIn("google", jar, "/calendar/abc");
    assert.equal(location.origin + location.pathname, `${google.issuer}/authorize`);
    assert.equal(params.get("client_id"), GOOGLE_CLIENT_ID);
    assert.equal(params.get("code_challenge_method"), "S256");
    assert.ok(params.get("code_challenge"));
    assert.ok(params.get("state"));
    assert.ok(params.get("nonce"));
    assert.equal(params.get("redirect_uri"), `${baseUrl}/api/auth/google/callback`);
    assert.match(params.get("scope")!, /openid/);

    const code = issueCode(google, params, { sub: "g-111", email: "ada@example.com", name: "Ada Lovelace" });
    const before = jar.cookies.get("dbd.sid");
    const res = await request("GET", `/api/auth/google/callback?code=${code}&state=${params.get("state")}`, jar);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/calendar/abc");
    assert.notEqual(jar.cookies.get("dbd.sid"), before, "a fresh session id (no fixation)");
    const tokenRequest = google.tokenRequests.at(-1)!;
    assert.ok(tokenRequest.get("code_verifier"), "PKCE verifier sent and checked");

    const account = await me(jar);
    assert.equal(account.status, 200);
    assert.equal(account.body!.id, "google:g-111");
    assert.equal(account.body!.displayName, "Ada Lovelace");
    assert.equal(account.body!.email, "ada@example.com");
  });

  it("rejects a Google callback with the wrong state, a replay, or the wrong nonce", async () => {
    // Wrong state.
    let jar = new Jar();
    let { params } = await startSignIn("google", jar);
    let code = issueCode(google, params, { sub: "g-bad" });
    let res = await request("GET", `/api/auth/google/callback?code=${code}&state=forged`, jar);
    assert.equal(res.headers.get("location"), "/?signin=failed");
    assert.equal((await me(jar)).status, 401);

    // Replay: the same callback twice; the attempt is used up the first time.
    jar = new Jar();
    ({ params } = await startSignIn("google", jar));
    code = issueCode(google, params, { sub: "g-replay" });
    const callback = `/api/auth/google/callback?code=${code}&state=${params.get("state")}`;
    const first = await request("GET", callback, jar);
    assert.equal(first.headers.get("location"), "/dashboard");
    const attacker = new Jar();
    res = await request("GET", callback, attacker);
    assert.equal(res.headers.get("location"), "/?signin=failed");
    assert.equal((await me(attacker)).status, 401);

    // ID token minted for a different nonce.
    jar = new Jar();
    ({ params } = await startSignIn("google", jar));
    code = issueCode(google, params, { sub: "g-nonce", wrongNonce: true });
    res = await request("GET", `/api/auth/google/callback?code=${code}&state=${params.get("state")}`, jar);
    assert.equal(res.headers.get("location"), "/?signin=failed");
    assert.equal((await me(jar)).status, 401);

    const { rows } = await pglite.query("select id from users where id in ('google:g-bad', 'google:g-nonce')");
    assert.equal(rows.length, 0, "no account made for failed sign-ins");
  });

  it("signs in with Apple via form_post, a signed client secret and a one-time cookie", async () => {
    const jar = new Jar();
    const { params } = await startSignIn("apple", jar, "/create");
    assert.equal(params.get("response_mode"), "form_post");
    assert.equal(params.get("scope"), "name email");
    assert.ok(params.get("state") && params.get("nonce"));
    assert.equal(params.get("redirect_uri"), `${baseUrl}/api/auth/apple/callback`);
    const txCookie = jar.lastSetCookies.find((c) => c.startsWith("dbd.apple_tx="))!;
    assert.match(txCookie, /HttpOnly/);
    assert.match(txCookie, /Secure/);
    assert.match(txCookie, /SameSite=None/);
    assert.match(txCookie, /Path=\/api\/auth\/apple/);

    const code = issueCode(apple, params, { sub: "001234.abcd", email: "x7q@privaterelay.appleid.com" });
    const res = await request("POST", "/api/auth/apple/callback", jar, {
      body: new URLSearchParams({
        code,
        state: params.get("state")!,
        user: JSON.stringify({ name: { firstName: "Grace", lastName: "Hopper" } }),
      }),
      cookies: ["dbd.apple_tx"],
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/create");
    assert.ok(!jar.cookies.has("dbd.apple_tx"), "the transaction cookie is cleared");
    const account = await me(jar);
    assert.equal(account.body!.id, "apple:001234.abcd");
    assert.equal(account.body!.displayName, "Grace Hopper");

    // Later sign-ins don't include the name; it is kept.
    const again = new Jar();
    await appleSignIn(again, { sub: "001234.abcd" });
    assert.equal((await me(again)).body!.displayName, "Grace Hopper");
  });

  it("rejects an Apple callback with a tampered or missing transaction cookie", async () => {
    const jar = new Jar();
    const { params } = await startSignIn("apple", jar);
    const code = issueCode(apple, params, { sub: "apple-tamper" });
    const value = jar.cookies.get("dbd.apple_tx")!;
    jar.cookies.set("dbd.apple_tx", value.slice(0, -3) + (value.endsWith("A") ? "BBB" : "AAA"));
    let res = await request("POST", "/api/auth/apple/callback", jar, {
      body: new URLSearchParams({ code, state: params.get("state")! }),
      cookies: ["dbd.apple_tx"],
    });
    assert.equal(res.headers.get("location"), "/?signin=failed");

    const noCookie = new Jar();
    res = await request("POST", "/api/auth/apple/callback", noCookie, {
      body: new URLSearchParams({ code: "whatever", state: params.get("state")! }),
    });
    assert.equal(res.headers.get("location"), "/?signin=failed");
    assert.equal((await me(noCookie)).status, 401);
  });

  it("never links accounts by email, Apple relay included", async () => {
    const viaGoogle = new Jar();
    await googleSignIn(viaGoogle, { sub: "g-shared", email: "sam@example.com", name: "Sam" });
    const viaApple = new Jar();
    await appleSignIn(viaApple, { sub: "apple-shared", email: "sam@example.com" });
    const g = (await me(viaGoogle)).body!;
    const a = (await me(viaApple)).body!;
    assert.equal(g.id, "google:g-shared");
    assert.equal(a.id, "apple:apple-shared");

    // A calendar made with one is invisible to the other.
    const created = await fetch(`${baseUrl}/api/calendars`, {
      method: "POST",
      headers: { cookie: viaGoogle.header(), "content-type": "application/json" },
      body: JSON.stringify({ title: "Mine", goal: "Mine", type: "prompt", theme: { name: "Pine & paper" }, dayCount: 12 }),
    });
    assert.equal(created.status, 201);
    const id = ((await created.json()) as Json).id;
    await waitForGeneration(id);
    const other = await fetch(`${baseUrl}/api/calendars/${id}`, { headers: { cookie: viaApple.header() } });
    assert.equal(other.status, 404);
  });

  it("keeps existing Replit users, sessions and calendar ownership", async () => {
    const jar = await replitStyleSession("40123456");
    const account = await me(jar);
    assert.equal(account.status, 200);
    assert.equal(account.body!.id, "40123456", "Replit ids are unchanged");
    await pglite.query(
      `insert into calendars (owner_id, title, goal, type, theme) values ('40123456', 'Old', 'Old', 'quiz', '{"name":"x"}')`,
    );
    const list = await fetch(`${baseUrl}/api/calendars`, { headers: { cookie: jar.header() } });
    assert.deepEqual(((await list.json()) as Json[]).map((c) => c.title), ["Old"]);
    // Replit's own routes are still there.
    assert.equal((await fetch(`${baseUrl}/api/login`, { redirect: "manual" })).status, 503, "needs REPL_ID");
  });

  it("signs a Google session out locally, without Replit's end-session page", async () => {
    const jar = new Jar();
    await googleSignIn(jar, { sub: "g-logout" });
    assert.equal((await me(jar)).status, 200);
    const res = await request("GET", "/api/logout", jar);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/");
    assert.equal((await me(jar)).status, 401);
  });

  it("reports a provider that can't be reached instead of crashing", async () => {
    const issuer = process.env["GOOGLE_ISSUER_URL"];
    process.env["GOOGLE_ISSUER_URL"] = "http://127.0.0.1:9/unreachable";
    resetDiscovery();
    try {
      const res = await fetch(`${baseUrl}/api/auth/google/login`, { redirect: "manual" });
      assert.equal(res.status, 503);
    } finally {
      process.env["GOOGLE_ISSUER_URL"] = issuer;
      resetDiscovery();
    }
  });
});
