FROM node:22-slim AS ui
WORKDIR /ui
COPY frontend/ .
RUN npm ci && npm run build

FROM python:3.11-slim
RUN apt-get update && apt-get install -y ffmpeg tesseract-ocr curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN mkdir models && curl -fL -o models/yolox_nano.onnx https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx
COPY . .
COPY --from=ui /ui/dist static
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000"]
