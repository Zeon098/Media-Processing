import os, time, uuid, redis
from fastapi import FastAPI, UploadFile, Form, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from . import tasks as T, storage, engine as E
from alembic import command
from alembic.config import Config
import io, zipfile, base64, secrets
from fastapi.staticfiles import StaticFiles
from fastapi.responses import Response
app=FastAPI(title="MediaFlow")
@app.middleware("http")
async def auth(req,call_next):
    pw=os.getenv("APP_PASSWORD")
    if pw and not secrets.compare_digest(req.headers.get("authorization","").encode(),b"Basic "+base64.b64encode(f"admin:{pw}".encode())):
        return Response(status_code=401,headers={"WWW-Authenticate":"Basic"})
    return await call_next(req)
TYPES={"image":"jpg jpeg png webp bmp tif tiff","audio":"mp3 wav m4a ogg flac","video":"mp4 mov avi mkv webm"}
OPS={"image":"crop color histogram metadata compare detect resize compress convert thumbnail grayscale blur sharpen rotate flip brightness contrast ocr",
 "audio":"waveform silence merge mono stereo resample transcribe compress convert normalize denoise speed trim","video":"resize rotate frames scenes extract merge detect compress convert 720p 480p trim transcribe"}
MAX=int(os.getenv("MAX_UPLOAD_MB","200"))*1024*1024
@app.on_event("startup")
def init():
    for _ in range(30):
        try: return command.upgrade(Config("alembic.ini"),"head")
        except Exception: time.sleep(1)
@app.post("/api/jobs")
def submit(files:list[UploadFile],op:str=Form("detect"),value:float=Form(0),width:int=Form(0),height:int=Form(0),priority:str=Form('normal'),confidence:float=Form(0.25),labels:str=Form(E.DEFAULT_DETECTION_LABELS)):
    if op=="detect":
        try: detection_labels=E.normalize_detection_labels(labels)
        except ValueError as e: raise HTTPException(422,str(e)) from e
    saved=[]
    for f in files:
        ext=os.path.splitext(f.filename or "")[1].lower()
        kind=next((k for k,v in TYPES.items() if ext[1:] in v.split()),None)
        if not kind or op not in OPS[kind].split(): raise HTTPException(400,f"{op} is not available for {f.filename}")
        src=f"{T.DATA}/{uuid.uuid4()}{ext}"; size=0
        with open(src,"wb") as o:
            while b:=f.file.read(1<<20):
                size+=len(b)
                if size>MAX: o.close(); os.remove(src); raise HTTPException(413,"File too large")
                o.write(b)
        storage.put(src); saved.append((kind,os.path.basename(f.filename),src))
    if op in ("merge","compare"):
        if len(saved)<2 or len({x[0] for x in saved})>1 or (op=="compare" and len(saved)!=2): raise HTTPException(400,"Choose files of one type (two for compare, two or more for merge)")
        groups=[(*saved[0],[x[2] for x in saved])]
    else: groups=[(*x,[x[2]]) for x in saved]
    ids=[]
    for kind,name,src,srcs in groups:
        params={"op":op,"value":value,"confidence":max(0.05,min(confidence,0.9)),"src":src,"srcs":srcs,"width":max(0,min(width,7680)),"height":max(0,min(height,4320)),"priority":priority}
        if op=="detect": params["labels"]=detection_labels
        i=T.new(kind,name,params)
        T.add(T.Media(job_id=i,name=name,kind=kind,path=src,size=os.path.getsize(src)))
        queue=("high_priority_detection_queue" if priority=="high" else "detection_queue") if op=="detect" else "high_priority_queue" if priority=="high" else f"{kind}_queue"
        T.run.apply_async((i,),task_id=i,queue=queue); ids.append(i)
    return ids
@app.post("/api/jobs/{i}/cancel")
def cancel(i:str):
    with Session(T.db) as s:
        for j in s.query(T.Job).filter((T.Job.id==i)|(T.Job.parent==i)):
            if j.status in ("queued","processing","retrying"): j.status="cancelled"; T.celery.control.revoke(j.id,terminate=True)
        s.commit()
@app.get("/api/zip")
def zip_all():
    b=io.BytesIO()
    with zipfile.ZipFile(b,"w") as z:
        for n in os.listdir(T.DATA):
            if "_out." in n: z.write(f"{T.DATA}/{n}",n)
    return Response(b.getvalue(),media_type="application/zip",headers={"Content-Disposition":"attachment; filename=results.zip"})
def row(j,full=False):
    d={k:getattr(j,k) for k in "id parent kind name status worker created started finished error".split()}
    d["op"]=(j.params or {}).get("op")
    if full or j.kind=="benchmark": d["result"]=j.result
    if full: d["source"]=os.path.basename((j.params or {}).get("src",""))
    return d
@app.get("/api/jobs")
def jobs():
    with Session(T.db) as s: return [row(j) for j in s.query(T.Job).order_by(T.Job.created.desc()).limit(200)]
@app.get("/api/jobs/{i}")
def job(i:str):
    with Session(T.db) as s:
        j=s.get(T.Job,i)
        if not j: raise HTTPException(404)
        return row(j,True)
@app.get("/api/files/{name}")
def file(name:str):
    p=f"{T.DATA}/{os.path.basename(name)}"
    storage.fetch(p)
    if not os.path.isfile(p) or name.endswith(".sqlite"): raise HTTPException(404)
    return FileResponse(p)
QUEUES="high_priority_queue high_priority_detection_queue detection_queue image_queue audio_queue video_queue celery".split()
@app.get("/api/workers")
def workers():
    i=T.celery.control.inspect(timeout=1); active=i.active() or {}; out=[]
    with Session(T.db) as s:
        for w in s.query(T.Worker):
            full=next((k for k in (i.stats() or {}) if k.split("@")[0]==w.name),None)
            q=s.query(T.Job).filter(T.Job.worker==w.name)
            out.append({"id":w.name,"online":bool(full),"heartbeat":w.last_seen,"completed":q.filter(T.Job.status=="completed").count(),"failed":q.filter(T.Job.status=="failed").count(),
              "current":[f'{t["name"].split(".")[-1]} {str(t["args"])[:44]}' for t in active.get(full,[])]})
    r=redis.from_url(T.REDIS)
    return {"workers":out,"queues":{n:r.llen(n) for n in QUEUES}}
@app.get("/api/stats")
def stats():
    with Session(T.db) as s:
        media=s.query(T.Media).all(); out=s.query(T.Stored).all(); js=s.query(T.Job).all()
        d=[j.finished-j.started for j in js if j.finished and j.started]
        kinds={}
        for x in media: kinds[x.kind]=kinds.get(x.kind,0)+x.size
        return {"files":len(media),"jobs":len(js),"status":{k:sum(j.status==k for j in js) for k in "queued processing retrying completed failed cancelled".split()},
          "avg_s":sum(d)/len(d) if d else 0,"input_bytes":sum(kinds.values()),"output_bytes":sum(x.size for x in out),"by_kind":kinds}
@app.get("/api/settings")
def settings():
    return {"max_upload_mb":MAX//1024//1024,"whisper_model":os.getenv("WHISPER_MODEL","tiny"),"blob_storage":storage.enabled(),"login":bool(os.getenv("APP_PASSWORD"))}
@app.post("/api/benchmark")
def bench(n:int=12):
    w=len(T.celery.control.ping(timeout=1))
    if not w: raise HTTPException(503,"No workers online")
    n=min(max(n,2),60); i=T.new("benchmark",f"{n} tasks",{}); T.sequential.delay(i,n,w); return i
if os.path.isdir("static"): app.mount("/",StaticFiles(directory="static",html=True))
