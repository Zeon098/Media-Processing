# MediaFlow
Run `docker compose up --build`, then open http://localhost:8000 (the first build downloads Grounding DINO Base, Apache-2.0, and the faster-whisper tiny model, MIT). Detection and transcription run locally on CPU with no paid API or subscription. The first build needs internet and several GB of free disk; both default models are cached in the image for offline inference. Grounding DINO is larger and slower than YOLOX-Nano, so detection jobs run on one dedicated worker to limit memory use.

Flow: browser → FastAPI → Redis → 3 Celery workers → shared storage; job records in PostgreSQL. Long video detection is split into 10-frame segments run as a Celery chord, then merged and tracked (IoU).

- Value field: resize %, quality, angle, factor, trim seconds, or video sampling interval (default 0.5 s).
- Object detection uses free, local, open-vocabulary Grounding DINO. Enter up to 24 comma-separated object names; the defaults include butterflies and flowers. Its confidence threshold starts at 25%: lower it to include more candidates (and possible false matches), or raise it to filter uncertain results. A high threshold can hide real objects.
- More workers: copy a worker entry in docker-compose.yml. `CONCURRENCY` can be set in its environment.
- Samples: `python scripts/make_samples.py` (synthetic, needs FFmpeg). Use your own photos or clips to see detections.
- Tests: `docker compose run --rm api python -m pytest -q`
- Benchmark runs the same CPU workload in one task, then split across workers. Run it while idle.

Merge and compare take several files at once; video merge drops audio. Transcription runs 30 s chunks in parallel (words on a boundary may split) and writes SRT and VTT. Set AZURE_STORAGE_CONNECTION_STRING (and create a "media" container) to mirror files to Blob Storage.

The React UI is built by Docker. Set APP_PASSWORD to require login (user admin). High priority jobs use their own queue, which workers read first.

Limits: subtasks are child rows of the jobs table; the initial migration creates tables from the models; local Compose login is one shared password without HTTPS.

## Azure deployment

For a cost-conscious single-VM deployment that reuses Docker Compose, see [deploy/azure/README.md](./deploy/azure/README.md). It provisions a Linux VM with SSH-key access, restricts SSH by source IP, and uses Caddy for HTTPS. This is not a highly available configuration and Azure charges apply.

## Using the UI

The Dashboard summarizes activity. Upload, Images, Audio, and Video guide you through selecting an operation and files; operation-specific controls explain what their values mean and start with defaults. For resizing, image scale presets and video output-height presets avoid requiring pixel dimensions. Use custom dimensions only when needed.

Jobs shows progress and results, including previews and downloadable outputs when an operation creates a file. Video-detection boxes are drawn as an overlay while the source video plays; they are not rendered into a new video. Workers and Queue show processing status, Benchmark compares CPU work across workers, History lists finished jobs, Storage shows usage totals, and Settings displays server configuration and the theme control.

Merge requires at least two files of one media type; image comparison requires exactly two images. High priority sends work to the high-priority queue. The app refreshes job and worker data periodically.
