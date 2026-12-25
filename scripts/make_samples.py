import os, subprocess as sp
os.makedirs("samples",exist_ok=True)
for src,args,out in [("testsrc=s=640x360",["-frames:v","1"],"image.png"),("testsrc=s=640x360:d=12",["-pix_fmt","yuv420p"],"video.mp4"),("sine=d=8",[],"audio.wav")]:
    sp.run(["ffmpeg","-y","-v","error","-f","lavfi","-i",src,*args,"samples/"+out],check=True)
