import {useEffect,useState} from "react"
import {createRoot} from "react-dom/client"
import axios from "axios"
import {BarChart,Bar,XAxis,YAxis,Tooltip,ResponsiveContainer} from "recharts"
import Viewer from "./Viewer"
import "./app.css"
const PAGES=["Dashboard","Upload","Images","Audio","Video","Jobs","Workers","Queue","Benchmark","History","Storage","Settings"]
const OPS:any={image:"detect resize crop compress convert thumbnail grayscale blur sharpen rotate flip brightness contrast color histogram metadata compare ocr",audio:"transcribe compress convert normalize denoise speed trim merge waveform silence mono stereo resample",video:"detect resize compress convert 720p 480p trim transcribe rotate frames scenes extract merge"}
const mb=(n=0)=>(n/1e6).toFixed(2)+" MB"
function useApi(url:string){const [d,set]=useState<any>();useEffect(()=>{let on=true;const f=()=>axios.get(url).then(r=>on&&set(r.data));f();const n=setInterval(f,3000);return()=>{on=false;clearInterval(n)}},[url]);return d}
const Chart=({data}:{data:any[]})=><ResponsiveContainer height={240}><BarChart data={data}><XAxis dataKey="name"/><YAxis/><Tooltip/><Bar dataKey="value" fill="#0d9488"/></BarChart></ResponsiveContainer>
const Cards=({items}:{items:[string,any][]})=><div className="grid grid-cols-2 md:grid-cols-4 gap-4">{items.map(([k,v])=><div key={k} className="border-l-4 border-teal-600 pl-3"><div className="text-2xl font-semibold">{v}</div>{k}</div>)}</div>

function Upload({kind}:{kind?:string}){
  const [files,setFiles]=useState<File[]>([]),[type,setType]=useState(kind||"image"),[msg,setMsg]=useState("")
  const pick=(l:FileList)=>{const a=[...l];setFiles(a);const k=a[0]?.type.split("/")[0];if(!kind&&OPS[k])setType(k)}
  return <form className="space-y-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);files.forEach(x=>f.append("files",x));axios.post("/api/jobs",f).then(r=>setMsg(`${r.data.length} job(s) submitted`),x=>setMsg(x.response?.data?.detail||x.message))}}>
    <label onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();pick(e.dataTransfer.files)}} className="block border-2 border-dashed border-teal-600 p-8 text-center">Drop {kind||"media"} files here or choose<br/><input type="file" multiple accept={kind&&(kind==="images"?"image/*":kind+"/*")} onChange={e=>pick(e.target.files)}/></label>
    <div className="flex gap-2 flex-wrap">{files.map(f=><figure key={f.name} className="w-32 text-xs">{f.type.startsWith("image")?<img src={URL.createObjectURL(f)}/>:f.type.startsWith("video")?<video src={URL.createObjectURL(f)}/>:null}{f.name}, {mb(f.size)}</figure>)}</div>
    <div className="flex gap-2 flex-wrap"><select name="op">{OPS[type].split(" ").map((o:string)=><option key={o}>{o}</option>)}</select><input name="value" type="number" step="any" placeholder="Value (optional)"/><input name="width" type="number" placeholder="Width"/><input name="height" type="number" placeholder="Height"/><select name="priority"><option value="normal">Normal priority</option><option value="high">High priority</option></select><button disabled={!files.length}>Process files</button></div><p>{msg}</p>
  </form>
}
function Jobs({kind,history}:{kind?:string,history?:boolean}){
  const all=useApi("/api/jobs")||[],[id,setId]=useState<string>()
  const list=all.filter((j:any)=>j.kind!=="segment"&&(!kind||j.kind===kind)&&(!history||["completed","failed","cancelled"].includes(j.status)))
  const cur=all.find((j:any)=>j.id===id),subs=all.filter((j:any)=>j.parent===id)
  const step=cur?{queued:2,processing:4,retrying:4,completed:6}[cur.status as string]??4:0
  return <><a href="/api/zip">Download all results as ZIP</a><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{"Job,File,Type,Status,Worker,Time,Created,Error,".split(",").map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{list.map((j:any)=><tr key={j.id} onClick={()=>setId(j.id)} className="cursor-pointer"><td>{j.id.slice(0,8)}</td><td>{j.name}</td><td>{j.kind} {j.op}</td><td>{j.status}</td><td>{j.worker}</td><td>{j.finished&&(j.finished-j.started).toFixed(1)+" s"}</td><td>{new Date(j.created*1000).toLocaleString()}</td><td>{j.error}</td><td>{["queued","processing","retrying"].includes(j.status)&&<button onClick={()=>axios.post(`/api/jobs/${j.id}/cancel`)}>Cancel</button>}</td></tr>)}</tbody></table></div>
    {cur&&<><h2>{cur.name}</h2><p>{["Upload","Validation","Queue","Worker assignment","Processing","Storage","Completion"].map((s,i)=><span key={s} className={"inline-block mr-1 px-2 border-b-4 "+(i<=step?"border-teal-600":"border-gray-400")}>{s}</span>)}</p>
      {subs.length>0&&<p>{subs.filter((s:any)=>s.status==="completed").length}/{subs.length} subtasks: {subs.map((s:any)=>`${s.name} ${s.status} (${s.worker||"waiting"})`).join("; ")}</p>}<Viewer key={cur.id+cur.status} id={cur.id}/></>}</>
}
function Page({p}:{p:string}){
  const s=useApi("/api/stats"),w=useApi("/api/workers"),cfg=useApi("/api/settings"),jobs=useApi("/api/jobs")
  const kind:any={Images:"image",Audio:"audio",Video:"video"}
  if(kind[p])return <><Upload kind={kind[p]}/><Jobs kind={kind[p]}/></>
  if(p==="Upload")return <Upload/>
  if(p==="Jobs"||p==="History")return <Jobs history={p==="History"}/>
  if(p==="Dashboard")return s?<><Cards items={[["Media files",s.files],["Total jobs",s.jobs],...Object.entries(s.status) as [string,any][],["Active workers",w?.workers.filter((x:any)=>x.online).length],["Average time",s.avg_s.toFixed(1)+" s"],["Output data",mb(s.output_bytes)]]}/><h2>Recent activity</h2>{jobs?.slice(0,8).map((j:any)=><p key={j.id}>{j.name}: {j.status}</p>)}</>:null
  if(p==="Workers")return <div className="grid md:grid-cols-3 gap-4">{w?.workers.map((x:any)=><div key={x.id} className="border p-3"><h2>{x.id}</h2><p>{x.online?"Online":"Offline"}, heartbeat {new Date(x.heartbeat*1000).toLocaleTimeString()}</p><p>{x.completed} completed, {x.failed} failed</p><p className="break-all">{x.current.join("; ")||"Idle"}</p></div>)}</div>
  if(p==="Queue")return <><Cards items={Object.entries(w?.queues||{})}/><h2>Waiting and running</h2><Jobs/></>
  if(p==="Benchmark"){const runs=jobs?.filter((j:any)=>j.kind==="benchmark")||[];return <><button onClick={()=>axios.post("/api/benchmark")}>Run benchmark (12 tasks)</button>{runs.map(({id,status,result:r}:any)=>r?<div key={id}><h2>Speedup {r.speedup.toFixed(2)}, efficiency {r.efficiency_pct.toFixed(0)}%</h2><p>{r.workers} workers, {r.tasks} tasks, average {r.avg_task_s.toFixed(2)} s</p><Chart data={[{name:"Sequential (s)",value:r.sequential_s},{name:"Parallel (s)",value:r.parallel_s}]}/></div>:<p key={id}>{status}</p>)}</>}
  if(p==="Storage")return s?<><Cards items={[["Uploaded",mb(s.input_bytes)],["Processed",mb(s.output_bytes)]]}/><h2>Uploads by type (MB)</h2><Chart data={Object.entries(s.by_kind).map(([name,v]:any)=>({name,value:v/1e6}))}/></>:null
  return <><h2>Server settings</h2>{Object.entries(cfg||{}).map(([k,v])=><p key={k}>{k.replaceAll("_"," ")}: {String(v)}</p>)}<p>Change these in the .env file or docker-compose.yml, then restart.</p><button onClick={()=>document.documentElement.classList.toggle("dark")}>Switch light or dark theme</button></>
}
function App(){
  const get=()=>location.hash.slice(1)||"Dashboard",[p,setP]=useState(get)
  useEffect(()=>{if(matchMedia("(prefers-color-scheme: dark)").matches)document.documentElement.classList.add("dark");onhashchange=()=>setP(get())},[])
  return <div className="min-h-screen md:flex bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"><nav className="bg-teal-800 text-white p-4 flex flex-wrap gap-3 md:flex-col md:w-44"><b>MediaFlow</b>{PAGES.map(x=><a key={x} href={"#"+x} className={x===p?"underline font-semibold":""}>{x}</a>)}</nav><main className="flex-1 p-4 min-w-0"><h1 className="text-3xl font-bold mb-4">{p}</h1><Page key={p} p={p}/></main></div>
}
createRoot(document.getElementById("root")).render(<App/>)
