#!/usr/bin/env python3
"""Single-owner CNB workspace bridge. Never expose to untrusted users."""
import base64
import hmac
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(os.environ.get("WORKSPACE_ROOT", "/workspace")).resolve()
TOKEN = os.environ.get("AGENT_TOKEN", "")
LIMIT = 128 * 1024
LOG_LIMIT = 4 * 1024 * 1024
JOBS = {}
LOCK = threading.Lock()
LOGDIR = Path(tempfile.mkdtemp(prefix="cnb-mcp-"))
CHILD_ENV = dict(os.environ)
CHILD_ENV.pop("AGENT_TOKEN", None)

def local_path(value):
    if not isinstance(value, str) or not value or Path(value).is_absolute():
        raise ValueError("Relative workspace path required")
    p = (ROOT / value).resolve()
    if not p.is_relative_to(ROOT):
        raise ValueError("Outside workspace")
    return p

def tmux(*args, check=True):
    return subprocess.run(["tmux", "-L", "openaimcp-cnb", *args], env=CHILD_ENV,
                          capture_output=True, text=True, timeout=5, check=check)

def session_name(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,48}", value):
        raise ValueError("Invalid session")
    return value

def command(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 12000 or "\0" in value:
        raise ValueError("Invalid command")
    return value

def offset(value):
    if type(value) is not int or not 0 <= value <= 1000000000:
        raise ValueError("Invalid offset")
    return value

def read_chunk(file, pos, size=LIMIT):
    with file.open("rb") as f:
        f.seek(pos)
        data = f.read(size)
        more = bool(f.read(1))
    return {"data": base64.b64encode(data).decode(), "next_offset": pos+len(data), "more": more}

def drain_log(proc, log, done, truncated):
    """Bound captured logs without limiting build artifacts created by the job."""
    remaining = LOG_LIMIT
    try:
        with log.open("wb", buffering=0) as f, proc.stdout:
            while True:
                data = proc.stdout.read1(65536)
                if not data:
                    break
                if len(data) > remaining:
                    truncated.set()
                if remaining:
                    chunk = data[:remaining]
                    f.write(chunk)
                    remaining -= len(chunk)
    finally:
        done.set()

def handle(action, a):
    if action == "status":
        return {"workspace": str(ROOT), "tmux": bool(shutil.which("tmux")), "bash": bool(shutil.which("bash")), "git": bool(shutil.which("git"))}
    if action == "list":
        p = local_path(a.get("path", "."))
        items = []
        for i, item in enumerate(p.iterdir()):
            if i >= 200:
                return {"items": items, "truncated": True}
            items.append({"name": item.name, "directory": item.is_dir(), "symlink": item.is_symlink()})
        return {"items": items, "truncated": False}
    if action == "read":
        return read_chunk(local_path(a["path"]), offset(a.get("offset",0)))
    if action == "write":
        p = local_path(a["path"])
        data = base64.b64decode(a["data"], validate=True)
        if len(data) > LIMIT:
            raise ValueError("File chunk exceeds 128 KiB")
        if type(a.get("append",False)) is not bool:
            raise ValueError("Invalid append flag")
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("ab" if a.get("append",False) else "wb") as f:
            f.write(data)
        return {"bytes_written":len(data)}
    if action == "execute":
        cmd = command(a["command"])
        cwd = local_path(a.get("cwd","."))
        with LOCK:
            if len(JOBS) >= 32:
                # Evict oldest completed jobs, not active jobs.
                for key,(proc,log,done,truncated) in list(JOBS.items()):
                    if proc.poll() is not None and done.is_set():
                        log.unlink(missing_ok=True)
                        del JOBS[key]
                        break
                else:
                    raise ValueError("Job capacity reached")
            ident = uuid.uuid4().hex
            log = LOGDIR / ident
            log.touch()
            done, truncated = threading.Event(), threading.Event()
            proc = subprocess.Popen(["timeout","-k","5s","900s","bash","-lc",cmd],
                         cwd=cwd,env=CHILD_ENV,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,start_new_session=True)
            JOBS[ident] = (proc,log,done,truncated)
            threading.Thread(target=drain_log,args=(proc,log,done,truncated),daemon=True).start()
        return {"job_id":ident,"pid":proc.pid}
    if action in ("job_read","job_cancel"):
        with LOCK:
            ident = a.get("job_id")
            if ident not in JOBS:
                raise ValueError("Unknown or expired job")
            proc,log,done,truncated = JOBS[ident]
            if action == "job_cancel":
                if proc.poll() is None:
                    try:
                        os.killpg(proc.pid,signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                return {"job_id":ident,"exit_code":proc.poll(),"termination_requested":True}
            pos = offset(a.get("offset",0))
            with log.open("rb") as f:
                f.seek(pos)
                data = f.read(48*1024)
                more = bool(f.read(1))
            return {"job_id":ident,"exit_code":proc.poll() if done.is_set() else None,"output":data.decode("utf-8","replace"),"next_offset":pos+len(data),"more":more,"output_truncated":truncated.is_set()}
    if action == "terminal_list":
        r = tmux("list-sessions","-F","#{session_name}",check=False)
        return {"sessions":r.stdout.splitlines() if r.returncode==0 else []}
    if action.startswith("terminal_"):
        s = session_name(a.get("session"))
        target = "="+s
        if action == "terminal_create":
            tmux("new-session","-d","-s",s,"-c",str(local_path(a.get("cwd","."))))
        elif action == "terminal_send":
            tmux("send-keys","-t",target,"-l","--",command(a["command"]))
            tmux("send-keys","-t",target,"Enter")
        elif action == "terminal_read":
            r = tmux("capture-pane","-p","-t",target,"-S","-200")
            return {"output":r.stdout[-48000:]}
        elif action == "terminal_interrupt":
            tmux("send-keys","-t",target,"C-c")
        elif action == "terminal_close":
            tmux("kill-session","-t",target)
        else:
            raise ValueError("Unknown action")
        return {"session":s,"ok":True}
    raise ValueError("Unknown action")

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # Do not log request data or credentials.

    def reply(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        self.connection.settimeout(10)
        if self.path != "/rpc":
            return self.reply(404,{"error":"Not found"})
        if len(TOKEN) < 32 or not hmac.compare_digest(self.headers.get("Authorization","").encode(),("Bearer "+TOKEN).encode()):
            return self.reply(401,{"error":"Unauthorized"})
        try:
            n = int(self.headers.get("Content-Length","0"))
            if not 1 <= n <= 256*1024:
                return self.reply(413,{"error":"Invalid request size"})
            obj = json.loads(self.rfile.read(n))
            if not isinstance(obj,dict) or not isinstance(obj.get("action"),str) or not isinstance(obj.get("args"),dict):
                raise ValueError("Invalid RPC")
            return self.reply(200,handle(obj["action"],obj["args"]))
        except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
            return self.reply(400,{"error":"Invalid request or action failed"})

if __name__ == "__main__":
    if len(TOKEN) < 32:
        raise SystemExit("Set AGENT_TOKEN to a random secret of at least 32 characters")
    if not ROOT.is_dir():
        raise SystemExit("WORKSPACE_ROOT must be an existing directory")
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("AGENT_PORT","8765"))), Handler).serve_forever()
