FROM node:22-slim AS ui
WORKDIR /ui
COPY frontend/ .
RUN npm ci && npm run build

FROM python:3.11-slim
RUN apt-get update && apt-get install -y ffmpeg tesseract-ocr curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple "torch==2.10.0+cpu" "torchvision==0.25.0+cpu"
RUN pip install --no-cache-dir -r requirements.txt
ENV HF_HOME=/opt/huggingface
RUN python -c "from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor; name='IDEA-Research/grounding-dino-base'; AutoProcessor.from_pretrained(name); AutoModelForZeroShotObjectDetection.from_pretrained(name)"
RUN python -c "from faster_whisper import WhisperModel; WhisperModel('tiny',device='cpu',compute_type='int8')"
ENV HF_HUB_OFFLINE=1
COPY . .
COPY --from=ui /ui/dist static
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000"]
