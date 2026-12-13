import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { authorize, metadata, resource } from "./auth.mjs";
import { cnb, agent, repoPath, safePath, segment } from "./cnb.mjs";

const version = "0.1.1";
const str = z.string().min(1).max(1024);
const pagination = {page:z.number().int().min(1).default(1),page_size:z.number().int().min(1).max(100).default(20)};
const path = z.string().min(1).max(1024);
const session = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const job = z.string().regex(/^[a-f0-9]{32}$/);
const cmd = z.string().min(1).max(12000);
const result = data => ({content:[{type:"text",text:JSON.stringify(data)}]});
const failed = error => ({isError:true,content:[{type:"text",text:error instanceof Error ? error.message : "Tool failed"}]});

export function createServer(env) {
  const server = new McpServer({name:"OpenaiMCP-CNB",version});
  function tool(name, description, shape, run, {write=false, destructive=false}={}) {
    if (write && env.ENABLE_WRITES !== "true") return;
    server.registerTool(name,{description,inputSchema:z.object(shape),annotations:{readOnlyHint:!write,destructiveHint:destructive,idempotentHint:!write,openWorldHint:true}},async args=>{
      try { return result(await run(args)); } catch(e) { return failed(e); }
    });
  }
  tool("cnb_repositories","List repositories accessible to the configured CNB account.",pagination,a=>cnb(env,"/user/repos",{query:a}));
  tool("cnb_groups","List CNB organizations for the configured account.",pagination,a=>cnb(env,"/user/groups",{query:a}));
  tool("cnb_quota","Get current monthly CNB organization resource quotas.",{slug:str},a=>cnb(env,"/"+safePath(a.slug)+"/-/charge/quota"));
  tool("cnb_branches","List repository branches.",{repo:str,...pagination},({repo,...query})=>cnb(env,"/"+repoPath(repo)+"/-/git/branches",{query}));
  tool("cnb_default_branch","Read repository default branch.",{repo:str},a=>cnb(env,"/"+repoPath(a.repo)+"/-/git/head"));
  tool("cnb_commits","List commits in a repository.",{repo:str,sha:str.optional(),...pagination},({repo,...query})=>cnb(env,"/"+repoPath(repo)+"/-/git/commits",{query}));
  tool("cnb_contents","Read repository file contents or list directory entries, optionally at a branch or commit. Files are returned as base64.",{repo:str,path:str.optional(),ref:str.optional()},({repo,path,ref})=>cnb(env,"/"+repoPath(repo)+"/-/git/contents"+(path?"/"+safePath(path):""),{query:{ref}}));
  tool("cnb_issue_create","Create an issue in a CNB repository.",{repo:str,title:z.string().min(1).max(256),body:z.string().max(30000).optional()},({repo,...body})=>cnb(env,"/"+repoPath(repo)+"/-/issues",{method:"POST",body}),{write:true});
  tool("cnb_issue_comment","Post a comment to an issue.",{repo:str,number:z.number().int().positive(),body:z.string().min(1).max(30000)},({repo,number,body})=>cnb(env,"/"+repoPath(repo)+"/-/issues/"+number+"/comments",{method:"POST",body:{body}}),{write:true});
  tool("cnb_pull_create","Create a pull request from an existing source branch to a target branch.",{repo:str,title:z.string().min(1).max(256),body:z.string().max(30000).optional(),head:str,base:str,head_repo:str.optional()},({repo,...body})=>cnb(env,"/"+repoPath(repo)+"/-/pulls",{method:"POST",body}),{write:true});
  tool("cnb_pull_comment","Post a comment to a pull request.",{repo:str,number:z.number().int().positive(),body:z.string().min(1).max(30000)},({repo,number,body})=>cnb(env,"/"+repoPath(repo)+"/-/pulls/"+number+"/comments",{method:"POST",body:{body}}),{write:true});
  tool("cnb_issue_list","List repository issues with optional keyword search.",{repo:str,...pagination,keyword:str.optional()},({repo,...query})=>cnb(env,"/"+repoPath(repo)+"/-/issues",{query}));
  tool("cnb_issue_comments","Read issue comments.",{repo:str,number:z.number().int().positive(),...pagination},({repo,number,...query})=>cnb(env,"/"+repoPath(repo)+"/-/issues/"+number+"/comments",{query}));
  tool("cnb_pull_list","List pull requests.",{repo:str,...pagination,state:z.enum(["open","closed","all"]).optional()},({repo,...query})=>cnb(env,"/"+repoPath(repo)+"/-/pulls",{query}));
  tool("cnb_pull_get","Read a pull request.",{repo:str,number:z.number().int().positive()},({repo,number})=>cnb(env,"/"+repoPath(repo)+"/-/pulls/"+number));
  tool("cnb_pull_commits","List commits in a pull request.",{repo:str,number:z.number().int().positive(),...pagination},({repo,number,...query})=>cnb(env,"/"+repoPath(repo)+"/-/pulls/"+number+"/commits",{query}));
  tool("cnb_pull_comments","Read pull request comments.",{repo:str,number:z.number().int().positive(),...pagination},({repo,number,...query})=>cnb(env,"/"+repoPath(repo)+"/-/pulls/"+number+"/comments",{query}));
  tool("cnb_issue_get","Read a CNB issue by number.",{repo:str,number:z.number().int().positive()},a=>cnb(env,"/"+repoPath(a.repo)+"/-/issues/"+a.number));
  tool("cnb_pull_files","Read changed files for a CNB pull request.",{repo:str,number:z.number().int().positive(),...pagination},({repo,number,...query})=>cnb(env,"/"+repoPath(repo)+"/-/pulls/"+number+"/files",{query}));
  tool("workspace_list","List CNB workspaces, optionally filtered by repository and status.",{...pagination,slug:str.optional(),status:z.enum(["running","closed"]).optional(),branch:str.optional()},a=>cnb(env,"/workspace/list",{query:a}));
  tool("workspace_detail","Query workspace details. Connection credentials and links are deliberately withheld.",{repo:str,sn:str},async a=>{
    const detail=await cnb(env,"/"+repoPath(a.repo)+"/-/workspace/detail/"+segment(a.sn));
    return {repo:a.repo,sn:a.sn,detail_available:detail !== null};
  });
  tool("workspace_start","Start or reopen a CNB workspace. May consume CNB compute quota.",{repo:str,branch:str},a=>cnb(env,"/"+repoPath(a.repo)+"/-/workspace/start",{method:"POST",body:{branch:a.branch}}),{write:true});
  tool("workspace_stop","Stop a CNB workspace. Running jobs and unsaved files may be lost.",{sn:str},a=>cnb(env,"/workspace/stop",{method:"POST",body:{sn:a.sn}}),{write:true,destructive:true});
  tool("workspace_delete","Delete a CNB workspace and its associated resources. Irreversible.",{sn:str},a=>cnb(env,"/workspace/delete",{method:"POST",body:{sn:a.sn}}),{write:true,destructive:true});
  if (env.AGENT_URL && env.AGENT_TOKEN) {
    const a = (action,args)=>agent(env,action,args);
    tool("terminal_status","Check the configured CNB workspace agent and available tools.",{},v=>a("status",v));
    tool("terminal_execute","Start a Bash job in the configured CNB workspace. Returns job ID; poll terminal_job_read for output. Requires write mode.",{command:cmd,cwd:path.default(".")},v=>a("execute",v),{write:true,destructive:true});
    tool("terminal_job_read","Read job exit status and bounded output from a byte offset.",{job_id:job,offset:z.number().int().min(0).max(100000000).default(0)},v=>a("job_read",v));
    tool("terminal_job_cancel","Terminate a running job.",{job_id:job},v=>a("job_cancel",v),{write:true,destructive:true});
    tool("filesystem_list","List a directory relative to the workspace root.",{path:path.default(".")},v=>a("list",v));
    tool("filesystem_read","Read up to 128 KiB of a file as base64, with byte offset.",{path,offset:z.number().int().min(0).max(1000000000).default(0)},v=>a("read",v));
    tool("filesystem_write","Write base64 file data (up to 128 KiB per call). Set append only for intentional chunked uploads.",{path,data:z.string().max(174764),append:z.boolean().default(false)},v=>a("write",v),{write:true,destructive:true});
    tool("terminal_create","Create a named persistent tmux terminal inside the configured workspace.",{session,cwd:path.default(".")},v=>a("terminal_create",v),{write:true});
    tool("terminal_send","Send a command to a named tmux terminal.",{session,command:cmd},v=>a("terminal_send",v),{write:true,destructive:true});
    tool("terminal_read","Read the latest tmux pane output.",{session},v=>a("terminal_read",v));
    tool("terminal_list","List persistent tmux terminal sessions.",{},v=>a("terminal_list",v));
    tool("terminal_interrupt","Send Ctrl-C to a named tmux terminal.",{session},v=>a("terminal_interrupt",v),{write:true,destructive:true});
    tool("terminal_close","Close a named tmux terminal and its running processes.",{session},v=>a("terminal_close",v),{write:true,destructive:true});
  }
  return server;
}

function response(data,status=200,headers={}) {
  return Response.json(data,{status,headers:{"Cache-Control":"no-store",...headers}});
}
export default {
  async fetch(request,env,ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") return response({service:"OpenaiMCP-CNB",version,status:"ok"});
    let r;
    try {r=resource(env);} catch {return response({error:"Service not configured"},503);}
    if (url.origin !== r.origin) return response({error:"Unexpected host"},400);
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp" || url.pathname === "/.well-known/oauth-protected-resource") {
      if (env.AUTH_MODE !== "oauth" || !env.OAUTH_ISSUER) return response({error:"Not found"},404);
      return request.method === "GET" ? response(metadata(env)) : response({error:"Method not allowed"},405);
    }
    if (url.pathname !== "/mcp") return response({error:"Not found"},404);
    if (!await authorize(request,env)) return response({error:"Unauthorized"},401,{"WWW-Authenticate":env.AUTH_MODE==="oauth" ? 'Bearer resource_metadata="'+r.origin+'/.well-known/oauth-protected-resource/mcp", scope="cnb.mcp"' : "Bearer"});
    if (!env.CNB_TOKEN) return response({error:"CNB credential not configured"},503);
    try {
      const res=await createMcpHandler(()=>createServer(env),{route:"/mcp",corsOptions:false,allowedHostnames:[r.hostname],responseMode:"auto"})(request,env,ctx);
      const headers=new Headers(res.headers);headers.set("Cache-Control","no-store");
      return new Response(res.body,{status:res.status,headers});
    } catch {return response({error:"MCP request failed"},500);}
  }
};
