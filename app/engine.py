import os, subprocess as sp, cv2, numpy as np
from PIL import Image, ImageOps, ImageEnhance, ImageFilter
MODEL=os.getenv("MODEL_PATH","models/yolox_nano.onnx")
NAMES="person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush".split(",")
_net=None
def detect(img,thr=0.35):
    global _net
    _net=_net or cv2.dnn.readNet(MODEL)
    h,w=img.shape[:2]; r=min(416/h,416/w)
    pad=np.full((416,416,3),114,np.uint8); s=cv2.resize(img,(int(w*r),int(h*r))); pad[:s.shape[0],:s.shape[1]]=s
    _net.setInput(cv2.dnn.blobFromImage(pad)); out=_net.forward()[0]
    grid,st=[],[]
    for k in (8,16,32):
        n=416//k; y,x=np.mgrid[:n,:n]; grid+=np.stack([x,y],-1).reshape(-1,2).tolist(); st+=[k]*n*n
    st=np.array(st)[:,None]; xy=(out[:,:2]+grid)*st; wh=np.exp(out[:,2:4])*st
    sc=out[:,4:5]*out[:,5:]; cls=sc.argmax(1); conf=sc.max(1)
    boxes=np.hstack([xy-wh/2,wh])/r
    right=np.clip(boxes[:,0]+boxes[:,2],0,w)
    bottom=np.clip(boxes[:,1]+boxes[:,3],0,h)
    boxes[:,0]=np.clip(boxes[:,0],0,w)
    boxes[:,1]=np.clip(boxes[:,1],0,h)
    boxes[:,2]=right-boxes[:,0]
    boxes[:,3]=bottom-boxes[:,1]
    valid=(boxes[:,2]>0)&(boxes[:,3]>0)
    boxes,conf,cls=boxes[valid],conf[valid],cls[valid]
    if not len(boxes): return []
    keep=cv2.dnn.NMSBoxesBatched(boxes.tolist(),conf.tolist(),cls.tolist(),thr,0.45)
    return [{"label":NAMES[cls[i]],"confidence":float(conf[i]),"box":[round(float(v)) for v in boxes[i]]} for i in np.array(keep).flatten()]

def track(dets,prev,next_id):
    """Greedy IoU tracking between consecutive sampled frames."""
    def iou(a,b):
        x=max(0,min(a[0]+a[2],b[0]+b[2])-max(a[0],b[0])); y=max(0,min(a[1]+a[3],b[1]+b[3])-max(a[1],b[1]))
        return x*y/(a[2]*a[3]+b[2]*b[3]-x*y+1e-9)
    free=list(prev)
    for d in dets:
        m=max((p for p in free if p["label"]==d["label"]),key=lambda p:iou(p["box"],d["box"]),default=None)
        if m and iou(m["box"],d["box"])>0.3: d["id"]=m["id"]; free.remove(m)
        else: d["id"]=next_id; next_id+=1
    return next_id

def image_op(src,out,p):
    im=ImageOps.exif_transpose(Image.open(src)); op=p.get("op"); v=float(p.get("value") or 0); before=im.size
    w,h=int(p.get("width") or 0),int(p.get("height") or 0)
    if op=="resize" and (w or h): im=im.resize((w or max(1,round(im.width*h/im.height)),h or max(1,round(im.height*w/im.width))))
    elif op=="resize": im=im.resize([max(1,int(d*(v or 50)/100)) for d in im.size])
    elif op=="grayscale": im=ImageOps.grayscale(im)
    elif op=="blur": im=im.filter(ImageFilter.GaussianBlur(v or 3))
    elif op=="sharpen": im=im.filter(ImageFilter.SHARPEN)
    elif op=="rotate": im=im.rotate(-(v or 90),expand=True)
    elif op=="flip": im=ImageOps.mirror(im)
    elif op=="brightness": im=ImageEnhance.Brightness(im).enhance(v or 1.3)
    elif op=="contrast": im=ImageEnhance.Contrast(im).enhance(v or 1.3)
    elif op=="crop":
        w,h=im.size; k=(1-min(max(v or 50,1),100)/100)/2; im=im.crop((int(w*k),int(h*k),int(w*(1-k)),int(h*(1-k))))
    elif op=="color": im=ImageEnhance.Color(im.convert("RGB")).enhance(v or 1.5)
    elif op=="histogram":
        a=np.array(im.convert("RGB")); c=np.full((200,256,3),255,np.uint8)
        for n in range(3):
            h=np.bincount(a[...,n].ravel(),minlength=256); h=199-h*199//h.max()
            cv2.polylines(c,[np.stack([np.arange(256),h],1).astype(np.int32)],False,tuple(255 if k==n else 0 for k in range(3)))
        im=Image.fromarray(c)
    elif op=="thumbnail": im.thumbnail((256,256))
    if out.endswith(".jpg"): im=im.convert("RGB")
    im.save(out,quality=int(v) if op=="compress" and v else 85)
    res={"before":before,"after":im.size,"in_bytes":os.path.getsize(src),"out_bytes":os.path.getsize(out)}
    if op=="metadata":
        from PIL import ExifTags
        o=Image.open(src); res.update(format=o.format,mode=o.mode,exif={str(ExifTags.TAGS.get(k,k)):str(x)[:100] for k,x in o.getexif().items()})
    if op=="detect":
        confidence=float(p.get("confidence") or 0.35)
        res["confidence"]=confidence
        res["detections"]=detect(cv2.cvtColor(np.array(im.convert("RGB")),cv2.COLOR_RGB2BGR),confidence)
    if op=="ocr":
        import pytesseract; res["text"]=pytesseract.image_to_string(im)
    return res

def ffmpeg(src,out,args,pre=()):
    sp.run(["ffmpeg","-y","-v","error",*pre,"-i",src,*args,out],check=True,timeout=1800)

def av_op(src,out,p):
    op=p.get("op"); v=float(p.get("value") or 0)
    if op=="waveform":
        ffmpeg(src,out,["-filter_complex","showwavespic=s=900x200","-frames:v","1"]); return {}
    if op=="silence":
        log=sp.run(["ffmpeg","-i",src,"-af","silencedetect=d=0.5","-f","null","-"],capture_output=True,text=True,check=True).stderr
        t="\n".join(l.split("] ")[-1] for l in log.splitlines() if "silence_" in l) or "No silence found"
        open(out,"w").write(t); return {"text":t}
    if op=="frames":
        import tempfile,shutil
        with tempfile.TemporaryDirectory() as d:
            ffmpeg(src,d+"/%05d.jpg",["-vf",f"fps=1/{v or 1}"]); shutil.make_archive(out[:-4],"zip",d)
        return {}
    if op=="scenes":
        c=cv2.VideoCapture(src); fps=c.get(5) or 25; prev=None; n=0; cuts=[]
        while True:
            ok,f=c.read()
            if not ok: break
            h=cv2.calcHist([cv2.cvtColor(f,cv2.COLOR_BGR2HSV)],[0,1],None,[30,32],[0,180,0,256]); cv2.normalize(h,h)
            if prev is not None and cv2.compareHist(prev,h,3)>(v or 0.4): cuts.append(round(n/fps,2))
            prev=h; n+=1
        t=f"Scene changes at seconds: {cuts}"; open(out,"w").write(t); return {"text":t}
    if op=="resize":
        w,h=int(p.get("width") or 0),int(p.get("height") or 0)
        ffmpeg(src,out,["-vf",f"scale={w//2*2 or -2}:{h//2*2 or (-2 if w else 480)}"]); return {"in_bytes":os.path.getsize(src),"out_bytes":os.path.getsize(out)}
    args={"rotate":["-vf","transpose=1"],"mono":["-ac","1"],"stereo":["-ac","2"],"resample":["-ar",str(int(v or 16000))],"extract":["-vn"],"compress":["-b:a","96k"] if out.endswith(".mp3") else ["-crf","30"],"normalize":["-af","loudnorm"],"denoise":["-af","afftdn"],
          "speed":["-af",f"atempo={min(max(v or 1.5,0.5),2)}"],"trim":["-t",str(v or 10)],"720p":["-vf","scale=-2:720"],"480p":["-vf","scale=-2:480"],"convert":[]}[op]
    ffmpeg(src,out,args)
    return {"in_bytes":os.path.getsize(src),"out_bytes":os.path.getsize(out)}

def video_info(path):
    c=cv2.VideoCapture(path); fps=c.get(5) or 25; n=c.get(7)
    return {"fps":fps,"duration":n/fps,"width":int(c.get(3)),"height":int(c.get(4))}

def detect_segment(path,start,end,step,confidence=0.35):
    c=cv2.VideoCapture(path); t=start; frames=[]
    while t<end:
        c.set(cv2.CAP_PROP_POS_MSEC,t*1000); ok,f=c.read()
        if not ok: break
        frames.append({"t":round(t,3),"objects":detect(f,confidence)}); t+=step
    return frames

def burn(n=12):
    a=np.random.default_rng(n).integers(0,255,(1200,1200),np.uint8)
    for _ in range(n): a=cv2.bilateralFilter(a,9,50,50)

def merge_files(kind,srcs,out):
    inp=[x for s in srcs for x in ("-i",s)]; n=len(srcs)
    if kind=="audio": f="".join(f"[{i}:a]" for i in range(n))+f"concat=n={n}:v=0:a=1"
    else: f="".join(f"[{i}:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:-1:-1,setsar=1,fps=25[v{i}];" for i in range(n))+"".join(f"[v{i}]" for i in range(n))+f"concat=n={n}:v=1:a=0"
    sp.run(["ffmpeg","-y","-v","error",*inp,"-filter_complex",f,out],check=True,timeout=1800)
    return {}

def compare(a,b,out):
    x=cv2.imread(a); y=cv2.resize(cv2.imread(b),(x.shape[1],x.shape[0])); d=cv2.absdiff(x,y); cv2.imwrite(out,d)
    return {"psnr_db":cv2.PSNR(x,y) if d.any() else "identical","mean_difference":float(d.mean())}

_whisper=None
def transcribe(path,offset):
    global _whisper
    from faster_whisper import WhisperModel
    _whisper=_whisper or WhisperModel(os.getenv("WHISPER_MODEL","tiny"),device="cpu",compute_type="int8")
    segs,info=_whisper.transcribe(path)
    return {"language":info.language,"segments":[[s.start+offset,s.end+offset,s.text.strip()] for s in segs]}
