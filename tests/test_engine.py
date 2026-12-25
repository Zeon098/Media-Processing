from PIL import Image
from app import engine as E
def test_resize(tmp_path):
    a,b=str(tmp_path/"a.png"),str(tmp_path/"b.png"); Image.new("RGB",(100,80)).save(a)
    assert E.image_op(a,b,{"op":"resize","value":50})["after"]==(50,40)
def test_tracking():
    a=[{"label":"car","box":[0,0,10,10]}]; n=E.track(a,[],1)
    b=[{"label":"car","box":[1,0,10,10]}]; E.track(b,a,n); assert b[0]["id"]==a[0]["id"]
def test_audio(tmp_path):
    a,b=str(tmp_path/"a.wav"),str(tmp_path/"b.mp3"); E.ffmpeg("sine=d=1",a,[],("-f","lavfi"))
    assert E.av_op(a,b,{"op":"compress"})["out_bytes"]>0
