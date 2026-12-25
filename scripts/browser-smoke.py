#!/usr/bin/env python3
"""Optional end-to-end browser smoke suite for a local Chromium installation.
Dependencies: Python Playwright and Chromium. This is development tooling only.
Set POINTFORM_CHROMIUM to an installed Chromium executable if needed.
"""
import argparse
import json
import struct
from playwright.sync_api import sync_playwright
from browser_support import ROOT, sample_png, local_server, launch_options, wait_ready, wait_geometry, upload, wait_for

def assert_image(page):
    # Inspect actual rendered canvas pixels, not just whether the element exists.
    wait_for(page,"""() => {
      const canvas=[...document.querySelectorAll('#gl-canvas,#ascii-canvas')].find(c=>!c.hidden);
      if(!canvas || !canvas.width) return false;
      const copy=document.createElement('canvas'); copy.width=copy.height=96;
      const c=copy.getContext('2d'); c.drawImage(canvas,0,0,96,96);
      const data=c.getImageData(0,0,96,96).data;
      let bright=0;
      for(let i=0;i<data.length;i+=4) if(Math.max(data[i],data[i+1],data[i+2])>35) bright++;
      return bright>10;
    }""",timeout=30000)

def download(page,kind,path):
    page.locator("#export-btn").click()
    with page.expect_download(timeout=20000) as info:
        page.locator('[data-export="'+kind+'"]').click()
    info.value.save_as(path)
    assert path.stat().st_size>0

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend",choices=["webgl","cpu"],required=True)
    parser.add_argument("--engine",choices=["swiftshader","native"],default="swiftshader")
    args=parser.parse_args()
    ARTIFACTS=ROOT/"artifacts"/args.backend;ARTIFACTS.mkdir(parents=True,exist_ok=True)
    cpu=args.backend=="cpu"
    with local_server() as url, sync_playwright() as p:
        browser=p.chromium.launch(**launch_options(args.backend,args.engine))
        try:
            page=browser.new_page(viewport={"width":1440,"height":900},accept_downloads=True)
            errors=[]
            page.on("pageerror",lambda error:errors.append(str(error)))
            page.goto(url+"?renderer="+args.backend)
            wait_ready(page,args.backend)
            assert page.locator("#source-name").inner_text()=="Torus knot"
            wait_for(page,"document.querySelector('#metric-fps').textContent !== '—'",timeout=60000)
            assert int(page.locator("#metric-count").get_attribute("data-samples"))>1000
            assert_image(page)
            page.screenshot(path=str(ARTIFACTS/"default.png"))
            upload(page,"test-fixture.png",sample_png())
            assert page.locator("#loading-overlay").is_hidden()
            # Coalesced density scrubs must commit only the final sample budget.
            page.locator("#play-btn").click()
            page.evaluate("""() => {
                const input=document.querySelector('#setting-density');
                for(const value of [3000,6000,3000,5000,3000]){
                    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
                }
            }""")
            wait_geometry(page)
            assert int(page.locator("#metric-count").get_attribute("data-samples"))<=3000
            assert int(page.locator("#metric-count").get_attribute("data-samples"))>1000
            page.locator("#play-btn").click()
            upload(page,"empty.png",sample_png(empty=True))
            assert page.locator("#empty-overlay").is_visible()
            upload(page,"test-fixture.png",sample_png())
            assert page.locator("#empty-overlay").is_hidden()
            page.locator("#file-input").set_input_files({"name":"broken.png","mimeType":"image/png","buffer":b"invalid PNG"})
            wait_for(page,"document.querySelector('#toast').textContent.includes('Could not decode')")
            assert page.locator("#source-name").inner_text()=="test-fixture.png"
            modes=["particles","mesh","contour","constellation","chromatic","cells","ascii"]
            for i,mode in enumerate(modes):
                page.locator("#mode-list").select_option(mode)
                assert page.locator("#mode-list").input_value()==mode
                wait_for(page,"(cpu)=>!document.querySelector(cpu ? '#ascii-canvas' : '#gl-canvas').hidden",arg=cpu or mode=="ascii")
                page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
                assert_image(page)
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
                page.locator("#shader-example").click();page.locator("#shader-apply").click()
                assert "Compiled successfully" in page.locator("#shader-log").inner_text()
                page.locator('[data-close="shader-dialog"]').click()
            else:
                assert page.locator("#shader-btn").is_disabled()
            page.locator('[data-close="settings-dialog"]').click()
            if not cpu:
                page.locator("#play-btn").click()
                before=page.locator("#metric-count").get_attribute("data-samples")
                page.evaluate("""() => {
                  const gl=document.querySelector('#gl-canvas').getContext('webgl2');
                  window.testLoseContext=gl.getExtension('WEBGL_lose_context');
                  if(!window.testLoseContext)throw Error('WEBGL_lose_context unavailable');
                  window.testLoseContext.loseContext();
                }""")
                wait_for(page,"document.body.dataset.context==='lost'")
                assert page.locator("#error-overlay").is_visible()
                page.evaluate("window.testLoseContext.restoreContext()")
                wait_for(page,"document.body.dataset.context==='ready'",timeout=30000)
                assert page.locator("#error-overlay").is_hidden()
                assert page.locator("#source-name").inner_text()=="test-fixture.png"
                assert page.locator("#metric-count").get_attribute("data-samples")==before
                assert_image(page)
                page.locator("#play-btn").click()
            # The PNG encoder, high-resolution path, PLY binary and preset output.
            for kind,filename in [("png","export.png"),("png2","export-2x.png"),("ply","export.ply"),("json","preset.json")]:
                download(page,kind,ARTIFACTS/filename)
            png=(ARTIFACTS/"export.png").read_bytes();big=(ARTIFACTS/"export-2x.png").read_bytes()
            assert png.startswith(b"\x89PNG") and big.startswith(b"\x89PNG")
            w,h=struct.unpack(">II",png[16:24]);bw,bh=struct.unpack(">II",big[16:24])
            scale=min(2,4096/max(w,h))
            assert abs(bw-w*scale)<=1 and abs(bh-h*scale)<=1
            ply=(ARTIFACTS/"export.ply").read_bytes()
            assert ply.startswith(b"ply\nformat binary_little_endian 1.0")
            header,body=ply.split(b"end_header\n",1)
            count=int(next(line.split()[-1] for line in header.splitlines() if line.startswith(b"element vertex ")))
            assert count==int(page.locator("#metric-count").get_attribute("data-samples"))
            assert len(body)==count*15
            preset=json.loads((ARTIFACTS/"preset.json").read_text());assert preset["format"]=="pointform-preset"
            page.locator("#settings-btn").click()
            page.locator("#preset").select_option("Silver study")
            assert page.get_by_role("button",name="Relief",exact=True).get_attribute("aria-pressed")=="true"
            page.locator('[data-close="settings-dialog"]').click()
            page.locator("#preset-input").set_input_files(ARTIFACTS/"preset.json")
            wait_for(page,"document.querySelector('#mode-list').selectedOptions[0].textContent === 'Particles'")
            # Optional codec support, checked rather than assumed.
            if page.evaluate("typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm')"):
                page.locator("#record-btn").click()
                page.locator("#record-btn.recording").wait_for()
                page.wait_for_timeout(1500)
                with page.expect_download(timeout=20000) as info:page.locator("#record-btn").click()
                info.value.save_as(ARTIFACTS/"animation.webm")
                assert (ARTIFACTS/"animation.webm").read_bytes().startswith(b"\x1a\x45\xdf\xa3")
            page.set_viewport_size({"width":400,"height":800})
            page.wait_for_timeout(250)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
            page.screenshot(path=str(ARTIFACTS/"mobile.png"),full_page=True)
            assert not errors,errors
        except Exception:
            print("Page errors:",errors)
            print("Page state:",page.evaluate("()=>({...document.body.dataset})"))
            page.screenshot(path=str(ARTIFACTS/"failure.png"))
            raise
        finally:
            browser.close()
    print(f"Browser smoke tests passed ({args.backend}). Screenshots and exports: {ARTIFACTS}")

if __name__=="__main__":main()
