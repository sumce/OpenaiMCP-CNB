import { createRemoteJWKSet, jwtVerify } from "jose";

export function resource(env) {
  const u = new URL(env.MCP_RESOURCE);
  const local = env.AUTH_MODE === "dev" && u.protocol === "http:" && ["localhost","127.0.0.1"].includes(u.hostname);
  if ((!local && u.protocol !== "https:") || u.pathname !== "/mcp" || u.search || u.hash || u.username || u.password) throw new Error("Invalid MCP_RESOURCE");
  return u;
}

export function metadata(env) {
  return {
    resource: resource(env).href,
    authorization_servers: [env.OAUTH_ISSUER],
    bearer_methods_supported: ["header"],
    scopes_supported: ["cnb.mcp"],
  };
}

export function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function authorize(request, env) {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get("Authorization") || "")?.[1];
  if (!token || token.length > 16000) return false;
  if (env.AUTH_MODE === "dev") {
    if (!["localhost","127.0.0.1"].includes(new URL(request.url).hostname)) return false;
    return typeof env.MCP_DEV_TOKEN === "string" && env.MCP_DEV_TOKEN.length >= 32 && constantTimeEqual(token, env.MCP_DEV_TOKEN);
  }
  if (env.AUTH_MODE !== "oauth" || !env.OAUTH_ISSUER || !env.OAUTH_JWKS_URL || !env.OAUTH_SUBJECT) return false;
  try {
    const issuer = new URL(env.OAUTH_ISSUER);
    const jwks = new URL(env.OAUTH_JWKS_URL);
    if (issuer.protocol !== "https:" || jwks.protocol !== "https:") return false;
    const { payload } = await jwtVerify(token, createRemoteJWKSet(jwks, { timeoutDuration: 5000 }), {
      issuer: env.OAUTH_ISSUER, audience: resource(env).href,
      subject: env.OAUTH_SUBJECT, requiredClaims: ["exp", "sub", "iat"],
      algorithms: ["RS256", "ES256"], clockTolerance: 5,
    });
    return typeof payload.scope === "string" && payload.scope.split(/\s+/).includes("cnb.mcp");
  } catch { return false; }
}
