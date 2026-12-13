import test from "node:test";
import assert from "node:assert/strict";
import {safePath,repoPath,cnb,agent,redact,jsonLimited} from "../src/cnb.mjs";

test("path encoding and traversal rejection",()=>{
  assert.equal(repoPath("group/nested/repo"),"group/nested/repo");
  assert.equal(safePath("a b/c"),"a%20b/c");
  for(const p of ["../x","a/../x","a/%2e%2e","a//b","a/\\b","a?b","a/#b"]) assert.throws(()=>safePath(p));
  assert.throws(()=>repoPath("a/-/b"));
});
test("CNB credentials only reach fixed origin; redirects disabled",async()=>{
  const value=await cnb({CNB_TOKEN:"test"},"/workspace/list",{query:{page:1}},async(url,init)=>{
    assert.equal(url.href,"https://api.cnb.cool/workspace/list?page=1");
    assert.equal(init.headers.Authorization,"Bearer test");
    assert.equal(init.redirect,"error");
    return Response.json({list:[{sn:"123",ssh:"hidden"}]});
  });
  assert.deepEqual(value,{list:[{sn:"123"}]});
  await assert.rejects(cnb({CNB_TOKEN:"test"},"//evil.test"));
});
test("response limit",async()=>{await assert.rejects(jsonLimited(new Response("12345"),4));});
test("agent requires fixed CNB HTTPS origin and secret",async()=>{
  for(const url of ["http://test.cnb.run","https://cnb.run.evil.test","https://test.cnb.run/foo"]) await assert.rejects(agent({AGENT_URL:url,AGENT_TOKEN:"a".repeat(32)},"status",{}));
  const data=await agent({AGENT_URL:"https://demo.cnb.run",AGENT_TOKEN:"a".repeat(32)},"status",{},async(url,init)=>{
    assert.equal(url.href,"https://demo.cnb.run/rpc");
    assert.equal(init.redirect,"error");
    return Response.json({ok:true});
  });
  assert.deepEqual(data,{ok:true});
});
test("redact nested connection details",()=>assert.deepEqual(redact({url:"x",remoteSsh:"y",result:{password:"secret",name:"repo"}}),{result:{name:"repo"}}));
