// Disposable test provider. It signs the subject entered on its form and must only be exposed on loopback.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";

const issuer = "http://127.0.0.1:18098";
const clientId = "astrolabe-e2e";
const clientSecret = "e2e-only-not-a-secret";
const clientAuthorization = "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
const redirectUri = "http://localhost:18086/api/v1/login/sso/callback";
const authorizationFields = ["client_id", "redirect_uri", "state", "nonce", "code_challenge", "code_challenge_method", "response_type"];
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = "e2e-signing-key";
const codes = new Map();

function respond(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}

function escapeHtml(text) {
  const escaped = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return text.replace(/[&<>"']/g, (char) => escaped[char]);
}

function signInPage(params) {
  const fields = authorizationFields.map((field) =>
    `<input type="hidden" name="${field}" value="${escapeHtml(params.get(field) ?? "")}">`
  ).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Stub identity provider</title>
  <h1>Stub identity provider</h1>
  <form method="get" action="/authorize/complete">
    ${fields}
    <label>Subject <input name="subject" required maxlength="255"></label>
    <button>Continue</button>
  </form></html>`;
}

function validAuthorization(params) {
  return params.get("client_id") === clientId && params.get("redirect_uri") === redirectUri &&
    params.get("response_type") === "code" && params.get("code_challenge_method") === "S256" &&
    Boolean(params.get("state") && params.get("nonce") && params.get("code_challenge"));
}

function completeAuthorization(res, params) {
  const sub = params.get("subject");
  if (!sub || !/^[!-~]{1,255}$/.test(sub)) return respond(res, 400, { error: "invalid_request" });
  const now = Date.now();
  for (const [code, row] of codes) if (row.expiry <= now) codes.delete(code);
  if (codes.size >= 1000) return respond(res, 503, { error: "temporarily_unavailable" });

  const code = randomBytes(24).toString("base64url");
  codes.set(code, { sub, nonce: params.get("nonce"), challenge: params.get("code_challenge"), expiry: now + 60_000 });
  const callback = new URL(redirectUri);
  callback.searchParams.set("state", params.get("state"));
  callback.searchParams.set("code", code);
  res.writeHead(302, { Location: callback.href, "Cache-Control": "no-store" }).end();
}

function idToken({ sub, nonce }) {
  const iat = Math.floor(Date.now() / 1000);
  const claims = { iss: issuer, sub, nonce, aud: clientId, iat, exp: iat + 120 };
  const b64json = (input) => Buffer.from(JSON.stringify(input)).toString("base64url");
  const payload = `${b64json({ alg: "RS256", kid, typ: "JWT" })}.${b64json(claims)}`;
  return `${payload}.${sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url")}`;
}

async function exchange(req, res) {
  if (req.headers.authorization !== clientAuthorization) {
    return respond(res, 401, { error: "invalid_client" });
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) return respond(res, 400, { error: "invalid_request" });
  }
  const params = new URLSearchParams(body);
  const code = params.get("code");
  const row = codes.get(code);
  codes.delete(code);
  const challenge = createHash("sha256").update(params.get("code_verifier") ?? "").digest("base64url");
  if (!row || row.expiry <= Date.now() || challenge !== row.challenge || params.get("redirect_uri") !== redirectUri ||
      params.get("grant_type") !== "authorization_code") return respond(res, 400, { error: "invalid_grant" });
  return respond(res, 200, { id_token: idToken(row), token_type: "Bearer", access_token: "unused-test-token" });
}

createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, issuer);
  if (req.method === "GET" && pathname === "/.well-known/openid-configuration") {
    return respond(res, 200, {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
      response_types_supported: ["code"],
      id_token_signing_alg_values_supported: ["RS256"],
    });
  }
  if (req.method === "GET" && pathname === "/jwks") {
    return respond(res, 200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" }] });
  }
  if (req.method === "GET" && ["/authorize", "/authorize/complete"].includes(pathname)) {
    if (!validAuthorization(searchParams)) return respond(res, 400, { error: "invalid_request" });
    if (pathname === "/authorize") return respond(res, 200, signInPage(searchParams), "text/html; charset=utf-8");
    return completeAuthorization(res, searchParams);
  }
  if (req.method === "POST" && pathname === "/token") return exchange(req, res);
  return respond(res, 404, { error: "not_found" });
}).listen(18098, "0.0.0.0");
