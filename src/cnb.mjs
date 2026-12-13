const BASE = "https://api.cnb.cool";

export function safePath(value) {
  if (typeof value !== "string" || value.length > 1024 || !value.split("/").every(s => s && s !== "." && s !== ".." && !/[\\%?#\x00-\x1f\x7f]/.test(s))) {
    throw new Error("Invalid path");
  }
  return value.split("/").map(encodeURIComponent).join("/");
}

export function repoPath(value) {
  if (!value.includes("/") || value.endsWith(".git") || value.split("/").includes("-")) throw new Error("Use full CNB repository path without .git");
  return safePath(value);
}

export function segment(value) {
  if (value.includes("/")) throw new Error("Invalid identifier");
  return safePath(value);
}

export async function jsonLimited(response, max = 512 * 1024) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); throw new Error("Response too large; narrow the query or use pagination"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
  return size ? JSON.parse(new TextDecoder().decode(bytes)) : null;
}

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/(token|secret|password|ssh|credential|authorization|cookie|webide|url|cursor|vscode|windsurf|jetbrains|codebuddy|qoder|antigravity|trae)/i.test(key))
    .map(([key,val]) => [key,redact(val)]));
  return value;
}

export async function cnb(env, path, { method = "GET", query = {}, body } = {}, fetcher = fetch) {
  if (!env.CNB_TOKEN) throw new Error("CNB credential is not configured");
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid API path");
  const url = new URL(BASE + path);
  if (url.origin !== BASE) throw new Error("Invalid API origin");
  for (const [key,value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key,String(value));
  const response = await fetcher(url, {
    method, redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { Authorization: "Bearer " + env.CNB_TOKEN, Accept: "application/vnd.cnb.api+json", ...(body ? {"Content-Type":"application/json"} : {}) },
    ...(body ? {body:JSON.stringify(body)} : {}),
  });
  if (!response.ok) throw new Error("CNB API HTTP " + response.status);
  const data = await jsonLimited(response);
  if (data && typeof data === "object" && typeof data.errcode === "number" && data.errcode !== 0) throw new Error("CNB API error code "+data.errcode);
  if (path === "/workspace/delete" && data?.code !== 0) throw new Error("CNB workspace deletion failed");
  return redact(data);
}

export async function agent(env, action, args, fetcher = fetch) {
  if (!env.AGENT_URL || !env.AGENT_TOKEN || env.AGENT_TOKEN.length < 32) throw new Error("Workspace agent is not configured");
  const url = new URL(env.AGENT_URL);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".cnb.run") || url.username || url.password || url.search || url.hash || url.port || url.pathname !== "/") throw new Error("AGENT_URL must be a configured HTTPS cnb.run origin");
  const response = await fetcher(new URL("/rpc",url),{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
    headers:{Authorization:"Bearer "+env.AGENT_TOKEN,"Content-Type":"application/json"},
    body:JSON.stringify({action,args}),
  });
  if (!response.ok) throw new Error("Workspace agent HTTP "+response.status);
  return await jsonLimited(response);
}
