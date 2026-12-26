import numpy as np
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
    monkeypatch.setattr(E,"detect",lambda image,confidence,labels: received.append((confidence,labels)) or [])
    result=E.image_op(a,b,{"op":"detect","confidence":0.65,"labels":["butterfly","flower"]})
    assert received==[(0.65,["butterfly","flower"])]
    assert result["confidence"]==0.65
    assert result["labels"]==["butterfly","flower"]
    assert result["detections"]==[]
def test_detection_labels_are_normalized_and_limited():
    assert E.normalize_detection_labels("A butterfly, flower.; a butterfly")==["butterfly","flower"]
    assert {"butterfly","flower"}.issubset(E.normalize_detection_labels())
    import pytest
    with pytest.raises(ValueError,match="no more than 24"):
        E.normalize_detection_labels([f"object {i}" for i in range(25)])
def test_open_vocabulary_detection_maps_labels_and_clips_boxes(monkeypatch):
    import torch
    class Inputs(dict):
        @property
        def input_ids(self): return self["input_ids"]
    class Processor:
        def __call__(self,images,text,return_tensors):
            self.text=text
            return Inputs(input_ids=torch.zeros((1,1),dtype=torch.long))
        def post_process_grounded_object_detection(self,outputs,input_ids,threshold,text_threshold,target_sizes):
            self.threshold_args=(threshold,text_threshold,target_sizes)
            return [{"boxes":torch.tensor([[-2.,1.,12.,15.],[8.,1.,30.,12.]]),
                     "scores":torch.tensor([0.9,0.7]),"labels":[0,1],
                     "text_labels":["a butterfly","a flower"]}]
    class Model:
        def __call__(self,**kwargs): return None
    processor=Processor()
    monkeypatch.setattr(E,"_grounding_processor",processor)
    monkeypatch.setattr(E,"_grounding_model",Model())
    detections=E.detect(np.zeros((20,20,3),dtype=np.uint8),0.25,["butterfly","flower"])
    assert processor.text==[["a butterfly","a flower"]]
    assert processor.threshold_args==(0.25,0.25,[(20,20)])
    assert [d["label"] for d in detections]==["butterfly","flower"]
    assert detections[0]["box"]==[0,1,12,14]
    assert detections[1]["box"]==[8,1,12,11]
def test_audio(tmp_path):
    a,b=str(tmp_path/"a.wav"),str(tmp_path/"b.mp3"); E.ffmpeg("sine=d=1",a,[],("-f","lavfi"))
    assert E.av_op(a,b,{"op":"compress"})["out_bytes"]>0
