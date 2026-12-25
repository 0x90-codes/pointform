"""Shared deterministic local browser test infrastructure (development only)."""
from contextlib import contextmanager
import os
from pathlib import Path
import socket
import struct
import subprocess
import time
import urllib.request
import zlib

ROOT = Path(__file__).resolve().parents[1]

def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)

def sample_png(size=96, opaque=False, empty=False):
    data = bytearray()
    for y in range(size):
        data.append(0)
        for x in range(size):
            inside = opaque or (x-size/2)**2 + (y-size/2)**2 < (size*.46)**2
            data.extend((40+x*215//size, 40+y*215//size, 180, 255 if inside and not empty else 0))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR",struct.pack(">IIBBBBB",size,size,8,6,0,0,0)) + chunk(b"IDAT",zlib.compress(data)) + chunk(b"IEND",b"")

@contextmanager
def local_server():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    server=subprocess.Popen(["node","server.mjs","--port",str(port)],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    url=f"http://127.0.0.1:{port}"
    try:
        for _ in range(60):
            try:
                with urllib.request.urlopen(url,timeout=.5) as response:
                    assert response.status==200
                break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError(server.stderr.read().decode())
                time.sleep(.1)
        else:
            raise RuntimeError("Server did not start")
        yield url
    finally:
        server.terminate()
        try: server.wait(timeout=5)
        except subprocess.TimeoutExpired: server.kill(); server.wait()

def launch_options(backend, engine="swiftshader", headed=False):
    args=[]
    if backend=="cpu": args.append("--disable-webgl")
    elif engine=="swiftshader": args.extend(["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    options={"headless":not headed,"args":args}
    if os.environ.get("POINTFORM_CHROMIUM"):options["executable_path"]=os.environ["POINTFORM_CHROMIUM"]
    return options

def wait_for(page, expression, arg=None, timeout=30000):
    # Playwright's in-page wait_for_function uses eval on asynchronous polls,
    # which a strict script-src policy correctly blocks. Evaluate each poll
    # through the test driver instead; the application CSP stays enabled.
    deadline=time.monotonic()+timeout/1000
    while time.monotonic()<deadline:
        if page.evaluate(expression,arg):return
        time.sleep(.08)
    raise AssertionError("Timed out waiting for "+expression+"; page state: "+str(page.evaluate("()=>({...document.body.dataset})")))

def wait_ready(page, backend):
    wait_for(page,"""() => (document.body.dataset.renderer && document.querySelector('#loading-overlay').hidden) || !document.querySelector('#error-overlay').hidden""",timeout=60000)
    assert page.locator("#error-overlay").is_hidden(),page.locator("#error-message").inner_text()
    assert page.locator("body").get_attribute("data-renderer")==backend
    assert page.locator("body").get_attribute("data-processing")=="Worker","Worker required for this test"
    wait_geometry(page)

def wait_geometry(page):
    wait_for(page,"document.body.dataset.geometryPending === 'false'",timeout=60000)

def upload(page,name,data):
    page.locator("#file-input").set_input_files({"name":name,"mimeType":"image/png","buffer":data})
    wait_for(page,"(name)=>document.querySelector('#source-name').textContent===name",arg=name,timeout=60000)
    wait_geometry(page)
