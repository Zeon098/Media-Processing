import inspect, os, re, subprocess as sp, threading, cv2, numpy as np
from PIL import Image, ImageOps, ImageEnhance, ImageFilter
DEFAULT_DETECTION_LABELS="person, bicycle, car, motorcycle, bus, truck, bird, butterfly, cat, dog, flower, plant, potted plant, bottle, cup, chair, laptop, phone, book, vase"
GROUNDING_DINO_MODEL=os.getenv("GROUNDING_DINO_MODEL","IDEA-Research/grounding-dino-base")
_grounding_processor=None
_grounding_model=None
_grounding_lock=threading.Lock()

def normalize_detection_labels(labels=None):
    values=re.split(r"[,;\n]+",labels) if isinstance(labels,str) else labels or DEFAULT_DETECTION_LABELS.split(",")
    normalized=[]; seen=set()
    for value in values:
        label=re.sub(r"\s+"," ",str(value).strip().strip(".")).strip().lower()
        label=re.sub(r"^(?:a|an|the)\s+","",label)
        if label and label not in seen:
            normalized.append(label); seen.add(label)
    if not normalized:
        raise ValueError("Enter at least one object name to detect.")
    if len(normalized)>24:
        raise ValueError("Choose no more than 24 object names per detection job.")
    if any(len(label)>64 for label in normalized):
        raise ValueError("Each object name must be 64 characters or fewer.")
    if sum(len(label) for label in normalized)>512:
        raise ValueError("Keep the object search list under 512 characters.")
    return normalized

def _load_grounding_dino():
    global _grounding_processor, _grounding_model
    if _grounding_model is None:
        with _grounding_lock:
            if _grounding_model is None:
                import torch
                from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor
                torch.set_num_threads(max(1,int(os.getenv("DETECTION_CPU_THREADS","2"))))
                _grounding_processor=AutoProcessor.from_pretrained(GROUNDING_DINO_MODEL,local_files_only=True)
                _grounding_model=AutoModelForZeroShotObjectDetection.from_pretrained(
                    GROUNDING_DINO_MODEL,local_files_only=True
                ).to("cpu").eval()
    return _grounding_processor,_grounding_model

def detect(img,thr=0.25,labels=None):
    import torch
    processor,model=_load_grounding_dino()
    h,w=img.shape[:2]
    names=normalize_detection_labels(labels)
    phrases=[f"{'an' if name[0] in 'aeiou' else 'a'} {name}" for name in names]
    rgb=Image.fromarray(cv2.cvtColor(img,cv2.COLOR_BGR2RGB))
    inputs=processor(images=rgb,text=[phrases],return_tensors="pt")
    with torch.inference_mode():
        outputs=model(**inputs)
    post_process=processor.post_process_grounded_object_detection
    parameters=inspect.signature(post_process).parameters
    threshold_name=next((name for name in ("threshold","box_threshold") if name in parameters),None)
    if threshold_name is None:
        raise RuntimeError("Installed Transformers version has an unsupported Grounding DINO threshold API.")
    result=post_process(
        outputs,inputs.input_ids,text_threshold=min(thr,0.25),target_sizes=[(h,w)],**{threshold_name:thr}
    )[0]
    detections=[]
    names=result.get("text_labels") or result["labels"]
    for box,score,name in zip(result["boxes"],result["scores"],names):
        x1,y1,x2,y2=(float(value) for value in box.tolist())
        left,top=max(0,min(w,x1)),max(0,min(h,y1))
        right,bottom=max(left,min(w,x2)),max(top,min(h,y2))
        if right<=left or bottom<=top: continue
        label=re.sub(r"^(?:a|an|the)\s+","",str(name).strip(),flags=re.IGNORECASE)
        detections.append({
            "label":label,
            "confidence":float(score.item()),
            "box":[round(left),round(top),round(right-left),round(bottom-top)],
        })
    return detections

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
        confidence=float(p.get("confidence") or 0.25)
        res["confidence"]=confidence
        labels=normalize_detection_labels(p.get("labels"))
        res["labels"]=labels
        res["detections"]=detect(cv2.cvtColor(np.array(im.convert("RGB")),cv2.COLOR_RGB2BGR),confidence,labels)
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

def detect_segment(path,start,end,step,confidence=0.25,labels=None):
    c=cv2.VideoCapture(path); t=start; frames=[]
    while t<end:
        c.set(cv2.CAP_PROP_POS_MSEC,t*1000); ok,f=c.read()
        if not ok: break
        frames.append({"t":round(t,3),"objects":detect(f,confidence,labels)}); t+=step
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
