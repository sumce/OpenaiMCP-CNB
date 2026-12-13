import base64
import importlib.util
import os
import tempfile
import time
import unittest
from pathlib import Path

class AgentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["WORKSPACE_ROOT"] = self.tmp.name
        spec = importlib.util.spec_from_file_location("workspace_agent", Path(__file__).resolve().parents[1]/"agent/workspace_agent.py")
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def tearDown(self):
        self.tmp.cleanup()

    def test_file_roundtrip(self):
        data = base64.b64encode(b"hello").decode()
        self.mod.handle("write",{"path":"a/b.txt","data":data})
        self.assertEqual(self.mod.handle("read",{"path":"a/b.txt"})["data"],data)
        self.assertEqual(self.mod.handle("list",{"path":"a"})["items"][0]["name"],"b.txt")

    def test_traversal(self):
        with self.assertRaises(ValueError):
            self.mod.local_path("../outside")
        (Path(self.tmp.name)/"link").symlink_to("/etc")
        with self.assertRaises(ValueError):
            self.mod.local_path("link/passwd")

    def test_job(self):
        job = self.mod.handle("execute",{"command":"printf hello"})["job_id"]
        for _ in range(50):
            result = self.mod.handle("job_read",{"job_id":job})
            if result["exit_code"] is not None:
                break
            time.sleep(0.05)
        self.assertEqual(result["exit_code"],0)
        self.assertEqual(result["output"],"hello")

if __name__ == "__main__":
    unittest.main()
