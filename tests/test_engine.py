from PIL import Image
from app import engine as E
def test_resize(tmp_path):
    a,b=str(tmp_path/"a.png"),str(tmp_path/"b.png"); Image.new("RGB",(100,80)).save(a)
    assert E.image_op(a,b,{"op":"resize","value":50})["after"]==(50,40)
def test_tracking():
    a=[{"label":"car","box":[0,0,10,10]}]; n=E.track(a,[],1)
    b=[{"label":"car","box":[1,0,10,10]}]; E.track(b,a,n); assert b[0]["id"]==a[0]["id"]
def test_image_detection_uses_configured_confidence(tmp_path,monkeypatch):
    a,b=str(tmp_path/"a.png"),str(tmp_path/"b.png"); Image.new("RGB",(20,10)).save(a)
    received=[]
    monkeypatch.setattr(E,"detect",lambda image,confidence: received.append(confidence) or [])
    result=E.image_op(a,b,{"op":"detect","confidence":0.65})
    assert received==[0.65]
    assert result["confidence"]==0.65
    assert result["detections"]==[]
def test_audio(tmp_path):
    a,b=str(tmp_path/"a.wav"),str(tmp_path/"b.mp3"); E.ffmpeg("sine=d=1",a,[],("-f","lavfi"))
    assert E.av_op(a,b,{"op":"compress"})["out_bytes"]>0
