import {useEffect,useRef,useState} from "react"
import axios from "axios"
export default function Viewer({id}:{id:string}){
  const [j,setJ]=useState<any>(),[t,setT]=useState(0),[sel,setSel]=useState<any>(),[on,setOn]=useState(true),v=useRef<HTMLVideoElement>(null)
  useEffect(()=>{setJ(null);setSel(null);setT(0);const load=()=>axios.get("/api/jobs/"+id).then(r=>setJ(r.data));load();const n=setInterval(()=>{if(v.current)setT(v.current.currentTime)},80);return()=>clearInterval(n)},[id])
  if(!j)return null
  const r=j.result||{},frames=r.frames,url="/api/files/"+(frames?j.source:r.file)
  if(j.status!=="completed")return <p>Job is {j.status}. Open it again when completed. {j.error}</p>
  const frame=frames?.findLast((f:any)=>f.t<=t+.01),objs=(frames?frame?.objects:r.detections)||[],[w,h]=frames?[r.width,r.height]:r.after||[1,1]
  const seek=(s:number)=>{v.current.pause();v.current.currentTime=s}
  return <div className="space-y-2">
    <div className="relative inline-block max-w-full">
      {/\.(png|jpe?g|webp|bmp)$/i.test(url)?<img src={url} className="max-w-full"/>:/\.(mp3|wav|m4a|ogg|flac)$/i.test(url)?<audio controls src={url}/>:/\.(mp4|webm|mov|mkv|avi)$/i.test(url)&&<video ref={v} src={url} controls={!frames} playsInline className="max-w-full"/>}
      {on&&objs.length>0&&<svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 w-full h-full pointer-events-none">{objs.map((o:any,i:number)=><rect key={i} x={o.box[0]} y={o.box[1]} width={o.box[2]} height={o.box[3]} fill="transparent" stroke={sel===o?"orange":"teal"} strokeWidth={3} vectorEffect="non-scaling-stroke" className="pointer-events-auto cursor-pointer" onMouseEnter={()=>setSel(o)} onClick={()=>setSel(o)}><title>{o.label} {Math.round(o.confidence*100)}%</title></rect>)}</svg>}
    </div>
    <div className="flex gap-2 flex-wrap">
      {frames&&<><button onClick={()=>v.current.paused?v.current.play():v.current.pause()}>Play or pause</button><input type="range" max={r.duration} step={.05} value={t} onChange={e=>seek(+e.target.value)}/></>}
      <button onClick={()=>setOn(!on)}>{on?"Hide":"Show"} boxes</button>
      {r.file&&<a href={"/api/files/"+r.file} download>Download result</a>}{j.kind==="image"&&<a href={"/api/files/"+j.source} target="_blank">View original</a>}
    </div>
    {sel&&<p><b>{sel.label}</b> {Math.round(sel.confidence*100)}%, box {sel.box.join(", ")}{sel.id&&`, track #${sel.id}, at ${frame?.t}s`}</p>}
    <div className="flex gap-1 flex-wrap max-h-40 overflow-auto">{frames?.filter((f:any)=>f.objects.length).map((f:any)=><button key={f.t} onClick={()=>seek(f.t)}>{f.t}s {f.objects.map((o:any)=>o.label+" #"+o.id).join(", ")}</button>)}</div>
    <pre className="whitespace-pre-wrap text-sm">{r.text||JSON.stringify({...r,frames:undefined,detections:undefined},null,1)}</pre>
  </div>
}
