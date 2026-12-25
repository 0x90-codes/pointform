#!/usr/bin/env python3
"""Optional end-to-end browser smoke suite for a local Chromium installation.
Dependencies: Python Playwright and Chromium. This is development tooling only.
Set POINTFORM_CHROMIUM to an installed Chromium executable if needed.
"""
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import time
import urllib.request
import zlib
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
ARTIFACTS=ROOT/"artifacts";ARTIFACTS.mkdir(exist_ok=True)

def chunk(tag,data):
    return struct.pack(">I",len(data))+tag+data+struct.pack(">I",zlib.crc32(tag+data)&0xffffffff)
def sample_png():
    w=h=96
    data=bytearray()
    for y in range(h):
        data.append(0)
        for x in range(w):
            inside=(x-48)**2+(y-48)**2<44**2
            data.extend((min(255,x*3),min(255,y*3),180,255 if inside else 0))
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",w,h,8,6,0,0,0))+chunk(b"IDAT",zlib.compress(data))+chunk(b"IEND",b"")

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));return sock.getsockname()[1]

def download(page,kind,path):
    page.locator("#export-btn").click()
    with page.expect_download(timeout=20000) as info:
        page.locator('[data-export="'+kind+'"]').click()
    info.value.save_as(path)
    assert path.stat().st_size>0

def main():
    port=free_port()
    server=subprocess.Popen(["node","server.mjs","--port",str(port)],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    url=f"http://127.0.0.1:{port}"
    try:
        for _ in range(50):
            try:
                with urllib.request.urlopen(url,timeout=.5) as r:
                    assert r.status==200
                break
            except OSError:time.sleep(.1)
        else:raise RuntimeError("Server did not start")
        with sync_playwright() as p:
            options={"headless":True,"args":["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]}
            if os.environ.get("POINTFORM_CHROMIUM"):options["executable_path"]=os.environ["POINTFORM_CHROMIUM"]
            browser=p.chromium.launch(**options)
            page=browser.new_page(viewport={"width":1440,"height":900},accept_downloads=True)
            errors=[]
            page.on("pageerror",lambda error:errors.append(str(error)))
            page.goto(url)
            page.wait_for_function("document.querySelector('#loading-overlay').hidden || !document.querySelector('#error-overlay').hidden",timeout=30000)
            assert page.locator("#error-overlay").is_hidden(),page.locator("#error-message").inner_text()
            assert page.locator("#source-name").inner_text()=="Torus knot"
            page.wait_for_function("document.querySelector('#metric-fps').textContent !== '—'")
            assert int(page.locator("#metric-count").text_content().split()[0].replace(",",""))>1000
            cpu=page.locator("#backend-note").is_visible()
            page.screenshot(path=str(ARTIFACTS/"default.png"))
            page.locator("#file-input").set_input_files({"name":"test-fixture.png","mimeType":"image/png","buffer":sample_png()})
            page.wait_for_function("document.querySelector('#source-name').textContent === 'test-fixture.png'")
            assert page.locator("#loading-overlay").is_hidden()
            modes=["particles","mesh","contour","constellation","chromatic","cells","ascii"]
            for i,mode in enumerate(modes):
                page.locator("#mode-list").select_option(mode)
                assert page.locator("#mode-list").input_value()==mode
                page.wait_for_timeout(200)
                assert page.locator("#ascii-canvas").is_visible()==(cpu or mode=="ascii")
                assert page.locator(".primary-slot .control:visible").count()==3
                if not cpu and mode!="ascii":
                    error=page.evaluate("document.querySelector('#gl-canvas').getContext('webgl2').getError()")
                    assert error==0,f"WebGL error {error} in {mode}"
                page.screenshot(path=str(ARTIFACTS/f"mode-{i+1}.png"))
            page.locator("#mode-list").select_option("particles")
            page.locator("#value-size").fill("3")
            page.locator("#value-size").press("Enter")
            assert float(page.locator("#setting-size").input_value())==3
            page.locator("#value-size").dblclick()
            assert float(page.locator("#setting-size").input_value())==1.95
            page.locator("#play-btn").click();assert page.locator("#play-text").inner_text()=="Play"
            page.locator("#play-btn").click();assert page.locator("#play-text").inner_text()=="Pause"
            page.locator("#settings-btn").click()
            for treatment in ["Relief","Flow","Flat"]:
                page.get_by_role("button",name=treatment,exact=True).click()
                assert page.get_by_role("button",name=treatment,exact=True).get_attribute("aria-pressed")=="true"
            page.locator("#scatter-btn").click();assert "Reassemble" in page.locator("#scatter-btn").inner_text()
            page.locator("#scatter-btn").click();assert "Disperse" in page.locator("#scatter-btn").inner_text()
            page.locator("#shock-btn").click()
            if not cpu:
                page.locator("#shader-btn").click();page.locator("#shader-example").click();page.locator("#shader-apply").click()
                assert "Compiled successfully" in page.locator("#shader-log").inner_text()
                page.locator("#shader-code").fill("this is invalid GLSL");page.locator("#shader-apply").click()
                assert "error" in (page.locator("#shader-log").get_attribute("class") or "")
                page.locator("#shader-reset").click();page.locator("#shader-apply").click()
                assert "Compiled successfully" in page.locator("#shader-log").inner_text()
                page.locator('[data-close="shader-dialog"]').click()
            else:
                assert page.locator("#shader-btn").is_disabled()
            page.locator('[data-close="settings-dialog"]').click()
            # The PNG encoder, high-resolution path, PLY binary and preset output.
            for kind,filename in [("png","export.png"),("png2","export-2x.png"),("ply","export.ply"),("json","preset.json")]:
                download(page,kind,ARTIFACTS/filename)
            png=(ARTIFACTS/"export.png").read_bytes();big=(ARTIFACTS/"export-2x.png").read_bytes()
            assert png.startswith(b"\x89PNG") and big.startswith(b"\x89PNG")
            assert struct.unpack(">I",big[16:20])[0]>=struct.unpack(">I",png[16:20])[0]
            assert (ARTIFACTS/"export.ply").read_bytes().startswith(b"ply\nformat binary_little_endian 1.0")
            preset=json.loads((ARTIFACTS/"preset.json").read_text());assert preset["format"]=="pointform-preset"
            page.locator("#settings-btn").click()
            page.locator("#preset").select_option("Silver study")
            assert page.get_by_role("button",name="Relief",exact=True).get_attribute("aria-pressed")=="true"
            page.locator('[data-close="settings-dialog"]').click()
            page.locator("#preset-input").set_input_files(ARTIFACTS/"preset.json")
            page.wait_for_function("document.querySelector('#mode-list').selectedOptions[0].textContent === 'Particles'")
            # Optional codec support, checked rather than assumed.
            if page.evaluate("typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm')"):
                page.locator("#record-btn").click()
                page.wait_for_timeout(1500)
                with page.expect_download(timeout=20000) as info:page.locator("#record-btn").click()
                info.value.save_as(ARTIFACTS/"animation.webm")
                assert (ARTIFACTS/"animation.webm").stat().st_size>0
            page.set_viewport_size({"width":400,"height":800})
            page.wait_for_timeout(250)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
            page.screenshot(path=str(ARTIFACTS/"mobile.png"),full_page=True)
            assert not errors,errors
            browser.close()
        print("Browser smoke tests passed. Screenshots and exports:",ARTIFACTS)
    finally:
        server.terminate()
        try:server.wait(timeout=5)
        except subprocess.TimeoutExpired: server.kill();server.wait()

if __name__=="__main__":main()
