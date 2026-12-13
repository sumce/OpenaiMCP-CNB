import test from "node:test";
import assert from "node:assert/strict";
import {authorize,resource,metadata} from "../src/auth.mjs";
const token="t".repeat(48);
const env={AUTH_MODE:"dev",MCP_RESOURCE:"http://localhost:8787/mcp",MCP_DEV_TOKEN:token};
const req=(url,t)=>new Request(url,{headers:t?{Authorization:"Bearer "+t}:{}});
test("dev tokens are accepted only at loopback and never on public hosts",async()=>{
  assert.equal(await authorize(req("http://localhost:8787/mcp",token),env),true);
  assert.equal(await authorize(req("https://public.example/mcp",token),env),false);
  assert.equal(await authorize(req(env.MCP_RESOURCE,"wrong"),env),false);
  assert.equal(await authorize(req(env.MCP_RESOURCE),env),false);
});
test("OAuth resource is HTTPS and scoped to MCP",()=>{
  assert.throws(()=>resource({...env,AUTH_MODE:"oauth"}));
  assert.throws(()=>resource({...env,MCP_RESOURCE:"https://example.com/mcp?token=abc"}));
  const oauth={AUTH_MODE:"oauth",MCP_RESOURCE:"https://example.com/mcp",OAUTH_ISSUER:"https://issuer.example/"};
  assert.deepEqual(metadata(oauth),{resource:oauth.MCP_RESOURCE,authorization_servers:[oauth.OAUTH_ISSUER],bearer_methods_supported:["header"],scopes_supported:["cnb.mcp"]});
});
test("incomplete OAuth config fails closed",async()=>assert.equal(await authorize(req("https://example.com/mcp",token),{AUTH_MODE:"oauth"}),false));
