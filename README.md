# MediaFlow
Run `docker compose up --build`, then open http://localhost:8000 (first build downloads YOLOX-Nano, Apache-2.0; first transcription downloads a Whisper model, MIT). 4 GB RAM is a suggested minimum.

Flow: browser → FastAPI → Redis → 3 Celery workers → shared storage; job records in PostgreSQL. Long video detection is split into 10-frame segments run as a Celery chord, then merged and tracked (IoU).

- Value field: resize %, quality, angle, factor, trim seconds, or video sampling interval (default 0.5 s).
- More workers: copy a worker entry in docker-compose.yml. `CONCURRENCY` can be set in its environment.
- Samples: `python scripts/make_samples.py` (synthetic, needs FFmpeg). Use your own photos or clips to see detections.
- Tests: `docker compose run --rm api python -m pytest -q`
- Benchmark runs the same CPU workload in one task, then split across workers. Run it while idle.

Merge and compare take several files at once; video merge drops audio. Transcription runs 30 s chunks in parallel (words on a boundary may split) and writes SRT and VTT. Set AZURE_STORAGE_CONNECTION_STRING (and create a "media" container) to mirror files to Blob Storage.

The React UI is built by Docker. Set APP_PASSWORD to require login (user admin). High priority jobs use their own queue, which workers read first.

Limits: subtasks are child rows of the jobs table; the initial migration creates tables from the models; login is one shared password without HTTPS.
