import os, time, uuid, socket, cv2
from celery import Celery, chord, signals
from sqlalchemy import create_engine, Column, String, Float, JSON, Integer, ForeignKey
from sqlalchemy.orm import declarative_base, Session
from . import engine as E, storage
cv2.setNumThreads(1)
DATA=os.getenv("DATA_DIR","data"); os.makedirs(DATA,exist_ok=True)
REDIS=os.getenv("REDIS_URL","redis://localhost:6379/0")
db=create_engine(os.getenv("DATABASE_URL",f"sqlite:///{DATA}/db.sqlite"),pool_pre_ping=True); Base=declarative_base()
class Job(Base):
    __tablename__="jobs"
    id=Column(String,primary_key=True); parent=Column(String,index=True); kind=Column(String); name=Column(String)
    status=Column(String,default="queued"); worker=Column(String); created=Column(Float); started=Column(Float); finished=Column(Float)
    params=Column(JSON); result=Column(JSON); error=Column(String)
def table(_n,**cols):
    return type(_n,(Base,),{"__tablename__":_n.lower()+"s","id":Column(Integer,primary_key=True),**cols})
ref=lambda:Column(String,ForeignKey("jobs.id"),index=True)
Media=table("Media_file",job_id=ref(),name=Column(String),kind=Column(String),path=Column(String),size=Column(Integer))
Result=table("Result",job_id=ref(),data=Column(JSON))
Log=table("Log",job_id=ref(),message=Column(String),at=Column(Float))
Worker=table("Worker",name=Column(String,unique=True),last_seen=Column(Float))
Activity=table("Worker_activity",worker=Column(String),job_id=ref(),event=Column(String),at=Column(Float))
Benchmark=table("Benchmark_run",job_id=ref(),data=Column(JSON))
Stored=table("Storage_record",job_id=ref(),path=Column(String),size=Column(Integer))
def add(row):
    with Session(db) as s: s.add(row); s.commit()

@signals.heartbeat_sent.connect
def beat(**_):
    name=os.getenv("WORKER_ID",socket.gethostname())
    with Session(db) as s:
        w=s.query(Worker).filter_by(name=name).first() or Worker(name=name)
        w.last_seen=time.time(); s.add(w); s.commit()

celery=Celery("mf",broker=REDIS,backend=REDIS)
celery.conf.update(task_acks_late=True,task_reject_on_worker_lost=True,worker_prefetch_multiplier=1,task_time_limit=3600,
  broker_transport_options={"queue_order_strategy":"priority","visibility_timeout":7200},
  result_backend_transport_options={"visibility_timeout":7200},
  task_routes={"app.tasks.segment":{"queue":"detection_queue"},"app.tasks.chunk":{"queue":"audio_queue"}})

def new(kind,name,params,parent=None):
    i=str(uuid.uuid4())
    with Session(db) as s: s.add(Job(id=i,kind=kind,name=name,params=params,parent=parent,created=time.time())); s.commit()
    return i
def upd(i,**kw):
    with Session(db) as s:
        j=s.get(Job,i)
        if j.status=='cancelled': return
        for k,v in kw.items(): setattr(j,k,v)
        if "status" in kw:
            now=time.time(); s.add(Activity(worker=j.worker,job_id=i,event=j.status,at=now))
            s.add(Log(job_id=i,message=f"{j.status} {kw.get('error') or ''}",at=now))
        s.commit()
def get(i):
    with Session(db) as s: j=s.get(Job,i); s.expunge(j); return j
def begin(i): upd(i,status="processing",worker=os.getenv("WORKER_ID",socket.gethostname()),started=time.time(),error=None)
def done(i,res): upd(i,status="completed",result=res,finished=time.time())

def guard(task,i,fn):
    if get(i).status=='cancelled': return {'segments':[],'language':''} if task.name.endswith('chunk') else []
    begin(i)
    try: return fn()
    except Exception as e:
        final=task.request.retries>=2
        upd(i,status="failed" if final else "retrying",error=str(e)[:500])
        if final:
            parent=get(i).parent
            if parent: upd(parent,status="failed",error="A subtask failed: "+str(e)[:300])
            raise
        raise task.retry(exc=e,countdown=3)

def save(i,out,res):
    storage.put(out); add(Stored(job_id=i,path=out,size=os.path.getsize(out))); add(Result(job_id=i,data=res)); res["file"]=os.path.basename(out); done(i,res)

@celery.task(bind=True,max_retries=2)
def chunk(self,i,path,offset):
    def work():
        r=E.transcribe(path,offset); done(i,{"segments":len(r["segments"])}); return r
    return guard(self,i,work)

@celery.task
def join(parts,i):
    ts=lambda t:f"{int(t//3600):02}:{int(t%3600//60):02}:{int(t%60):02},{int(t*1000%1000):03}"
    segs=sorted(x for p in parts for x in p["segments"])
    text="".join(f"{n}\n{ts(a)} --> {ts(b)}\n{x}\n\n" for n,(a,b,x) in enumerate(segs,1))
    out=f"{DATA}/{i}_out.srt"; open(out,"w").write(text)
    open(out[:-3]+"vtt","w").write("WEBVTT\n\n"+text.replace(",",".") if not segs else "WEBVTT\n\n"+"".join(f"{ts(a).replace(',','.')} --> {ts(b).replace(',','.')}\n{x}\n\n" for a,b,x in segs))
    storage.put(out); storage.put(out[:-3]+"vtt")
    save(i,out,{"language":parts[0]["language"],"text":text,"vtt":f"{i}_out.vtt"})

@celery.task(bind=True,max_retries=2)
def run(self,i):
    def work():
        j=get(i); p=j.params; src=p["src"]
        for x in p.get("srcs",[src]): storage.fetch(x)
        if p["op"] in ("merge","compare"):
            out=f"{DATA}/{i}_out"+(".png" if p["op"]=="compare" else ".mp3" if j.kind=="audio" else ".mp4")
            res=E.compare(*p["srcs"][:2],out) if p["op"]=="compare" else E.merge_files(j.kind,p["srcs"],out)
            return save(i,out,res)
        if p["op"]=="transcribe":
            d=f"{DATA}/{i}_chunks"; os.makedirs(d,exist_ok=True)
            E.ffmpeg(src,d+"/%04d.wav",["-vn","-ac","1","-ar","16000","-f","segment","-segment_time","30"])
            chord([chunk.s(new("segment",f,{},i),f"{d}/{f}",n*30) for n,f in enumerate(sorted(os.listdir(d)))])(join.s(i)); return
        if j.kind=="video" and p["op"]=="detect":
            info=E.video_info(src); d=info["duration"]; step=max(float(p.get("value") or 0.5),0.1); size=step*10
            parts=[]; k=0
            queue="high_priority_detection_queue" if p.get("priority")=="high" else "detection_queue"
            while k*size<d:
                a=k*size; parts.append(segment.s(new("segment",f"{a:.0f}s",{},i),src,a,min(a+size,d),step).set(queue=queue)); k+=1
            chord(parts)(merge.s(i,info)); return
        ext=os.path.splitext(src)[1]
        if p["op"] in ("waveform","histogram"): ext=".png"
        elif p["op"] in ("silence","scenes"): ext=".txt"
        elif p["op"]=="frames": ext=".zip"
        elif p["op"]=="extract": ext=".mp3"
        elif p["op"]=="convert": ext={"image":".png","audio":".wav","video":".webm"}[j.kind]
        if p["op"]=="compress" and j.kind=="audio": ext=".mp3"
        out=f"{DATA}/{i}_out{ext}"
        save(i,out,(E.image_op if j.kind=="image" else E.av_op)(src,out,p))
    guard(self,i,work)

@celery.task(bind=True,max_retries=2)
def segment(self,i,src,a,b,step):
    def work():
        parent=get(i).parent
        params=get(parent).params if parent else {}
        confidence=params.get("confidence",0.25)
        labels=params.get("labels",E.DEFAULT_DETECTION_LABELS)
        f=E.detect_segment(src,a,b,step,confidence,labels); done(i,{"frames":len(f)}); return f
    return guard(self,i,work)

@celery.task
def merge(parts,i,info):
    frames=sorted((f for p in parts for f in p),key=lambda f:f["t"]); prev=[]; n=1
    for f in frames: n=E.track(f["objects"],prev,n); prev=f["objects"]
    counts={}
    for o in {o["id"]:o for f in frames for o in f["objects"]}.values(): counts[o["label"]]=counts.get(o["label"],0)+1
    params=get(i).params
    done(i,{**info,"step":params.get("value") or 0.5,"confidence":params.get("confidence",0.25),"labels":params.get("labels",E.DEFAULT_DETECTION_LABELS.split(",")),"frames":frames,"counts":counts})

@celery.task
def unit(): E.burn()
@celery.task
def sequential(i,n,workers):
    begin(i); t=time.perf_counter()
    for _ in range(n): E.burn()
    seq=time.perf_counter()-t; t0=time.time()
    chord([unit.s() for _ in range(n)])(finish.s(i,seq,t0,n,workers))
@celery.task
def finish(_,i,seq,t0,n,w):
    par=time.time()-t0
    add(Benchmark(job_id=i,data={"sequential_s":seq,"parallel_s":par,"workers":w,"tasks":n}))
    done(i,{"sequential_s":seq,"parallel_s":par,"speedup":seq/par,"efficiency_pct":seq/par/w*100,"workers":w,"tasks":n,"avg_task_s":seq/n})
