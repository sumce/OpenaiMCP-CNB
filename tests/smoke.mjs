// Runs against the actual local Worker, not a live CNB account.
import assert from "node:assert/strict";
const base="http://127.0.0.1:8787";
const token="local-integration-test-only-0123456789";
const headers={"Content-Type":"application/json","Accept":"application/json, text/event-stream","Authorization":"Bearer "+token};
async function rpc(message,version) {
  const response=await fetch(base+"/mcp",{method:"POST",headers:{...headers,...(version?{"MCP-Protocol-Version":version}:{})},body:JSON.stringify(message)});
  const body=await response.text();
  assert.ok(response.ok,body);
  if(!body)return null;
  if(response.headers.get("content-type")?.includes("text/event-stream")){
    const line=body.split("\n").find(x=>x.startsWith("data: "));
    assert.ok(line,body);
    return JSON.parse(line.slice(6));
  }
  return JSON.parse(body);
}
for(let n=0;n<60;n++){
  try{if((await fetch(base+"/health")).ok)break;}catch{}
  await new Promise(r=>setTimeout(r,500));
}
assert.equal((await fetch(base+"/health")).status,200);
assert.equal((await fetch(base+"/mcp",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})).status,401);
const init=await rpc({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"ci-smoke",version:"1.0.0"}}});
assert.ok(init.result?.protocolVersion,JSON.stringify(init));
const v=init.result.protocolVersion;
await rpc({jsonrpc:"2.0",method:"notifications/initialized"},v);
const list=await rpc({jsonrpc:"2.0",id:2,method:"tools/list",params:{}},v);
assert.ok(Array.isArray(list.result?.tools),JSON.stringify(list));
const names=list.result.tools.map(x=>x.name);
assert.ok(names.includes("workspace_list"));
assert.ok(names.includes("cnb_branches"));
assert.ok(names.includes("cnb_contents"));
assert.ok(!names.includes("cnb_issue_create"));
assert.ok(!names.includes("workspace_delete"));
assert.ok(!names.includes("terminal_execute"));
console.log("MCP smoke passed:",names.length,"read-only tools");
