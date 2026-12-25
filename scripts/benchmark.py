#!/usr/bin/env python3
"""End-to-end frame cadence and main-thread draw submission measurements.
Run on the target machine; identifies the actual renderer, including software GL.
"""
import argparse
import json
import platform
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright
from browser_support import local_server, launch_options, wait_ready, wait_geometry, sample_png, upload

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend",choices=["webgl","cpu"],default="webgl")
    parser.add_argument("--engine",choices=["native","swiftshader"],default="native")
    parser.add_argument("--headed",action="store_true",help="use a visible browser, recommended for hardware tests")
    parser.add_argument("--budgets",default="30000,120000,450000")
    parser.add_argument("--seconds",type=float,default=5)
    parser.add_argument("--warmup",type=float,default=3)
    parser.add_argument("--output",type=Path)
    args=parser.parse_args()
    try: budgets=[int(x) for x in args.budgets.split(",")]
    except ValueError: parser.error("budgets must be comma-separated integers")
    maximum=60000 if args.backend=="cpu" else 450000
    if not all(3000<=x<=maximum and x%1000==0 for x in budgets):parser.error(f"budgets must be multiples of 1000 between 3000 and {maximum}")
    if args.seconds<2 or args.warmup<1:parser.error("measure at least 2 seconds after at least 1 second of warmup")
    report={"utc":datetime.now(timezone.utc).isoformat(),"platform":platform.platform(),"backend":args.backend,"requested_engine":args.engine,"headed":args.headed,
            "viewport":[1280,800],"fixture":"760x760 opaque RGB gradient","warmup_seconds":args.warmup,"measurement_seconds":args.seconds,"results":[]}
    with local_server() as url, sync_playwright() as p:
        browser=p.chromium.launch(**launch_options(args.backend,args.engine,args.headed))
        try:
            report["browser_version"]=browser.version
            page=browser.new_page(viewport={"width":1280,"height":800},device_scale_factor=1)
            errors=[];page.on("pageerror",lambda error:errors.append(str(error)))
            page.goto(url+"?renderer="+args.backend)
            wait_ready(page,args.backend)
            report["graphics"]=page.evaluate("""() => {
                const gl=document.querySelector('#gl-canvas').getContext('webgl2');
                if(!gl)return {renderer:'Canvas 2D'};
                const ext=gl.getExtension('WEBGL_debug_renderer_info');
                return {renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
                        vendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),
                        version:gl.getParameter(gl.VERSION),unmasked:!!ext};
            }""")
            upload(page,"benchmark.png",sample_png(760,opaque=True))
            for budget in budgets:
                start=time.perf_counter()
                page.evaluate("""value=>{const input=document.querySelector('#setting-density');input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}""",budget)
                wait_geometry(page)
                build_ms=(time.perf_counter()-start)*1000
                page.wait_for_timeout(args.warmup*1000)
                # Read the diagnostics once per report update with a MutationObserver.
                # The reported CPU time is submission only, not a GPU execution timer.
                samples=page.evaluate("""seconds=>new Promise(resolve=>{
                    const metric=document.querySelector('#metric-frame'),result=[];
                    const sample=()=>{const fps=parseFloat(document.querySelector('#metric-fps').textContent);
                        const frame=Number(metric.dataset.p95FrameMs),cpu=Number(metric.dataset.p95CpuMs);
                        if(Number.isFinite(fps)&&Number.isFinite(frame)&&Number.isFinite(cpu))result.push({fps,frame,cpu});};
                    const observer=new MutationObserver(sample);observer.observe(metric,{attributes:true,attributeFilter:['data-p95-frame-ms']});
                    setTimeout(()=>{observer.disconnect();resolve(result);},seconds*1000);
                })""",args.seconds)
                if not samples:raise RuntimeError("No frame metrics were collected")
                actual=int(page.locator("#metric-count").get_attribute("data-samples"))
                entry={"requested_samples":budget,"actual_samples":actual,"geometry_update_ms":round(build_ms,2),"windows":len(samples),
                       "median_render_fps":round(statistics.median(x["fps"] for x in samples),2),
                       "median_window_p95_frame_ms":round(statistics.median(x["frame"] for x in samples),2),
                       "median_window_p95_cpu_submission_ms":round(statistics.median(x["cpu"] for x in samples),2)}
                if actual<=0 or actual>budget or errors:raise RuntimeError(f"Invalid benchmark: {entry}; {errors}")
                report["results"].append(entry)
        finally:browser.close()
    output=json.dumps(report,indent=2)
    print(output)
    if args.output:
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(output+"\n")
if __name__=="__main__":main()
