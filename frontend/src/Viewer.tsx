import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react"
import axios from "axios"

type Detection = { label: string; confidence: number; box: number[]; id?: number }
type DetectionFrame = { t: number; objects: Detection[] }

function findFrameAt(frames: DetectionFrame[], time: number) {
  let low = 0
  let high = frames.length - 1
  let match = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (frames[middle].t <= time + 0.02) {
      match = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return match >= 0 ? frames[match] : undefined
}

function mediaUrl(name?: string) {
  return name ? `/api/files/${encodeURIComponent(name)}` : ""
}

export default function Viewer({ id }: { id: string }) {
  const [job, setJob] = useState<any>()
  const [error, setError] = useState("")
  const [showBoxes, setShowBoxes] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [selected, setSelected] = useState<{ detection: Detection; time?: number }>()
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const [imageDisplaySize, setImageDisplaySize] = useState<[number, number]>([0, 0])
  const currentFrameRef = useRef<DetectionFrame | undefined>(undefined)
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const frames = (job?.result?.frames || []) as DetectionFrame[]
  const frameData = job?.result
  const imageDimensions = (frameData?.after || [1, 1]) as [number, number]
  const sourceName = job?.source
  const previewName = Array.isArray(job?.result?.frames) ? sourceName : job?.result?.file
  const previewUrl = mediaUrl(previewName)
  const lowerName = (previewName || sourceName || "").toLowerCase()
  const isImage = /\.(png|jpe?g|webp|bmp|tif|tiff)$/i.test(lowerName)
  const isAudio = /\.(mp3|wav|m4a|ogg|flac)$/i.test(lowerName)
  const isVideo = /\.(mp4|webm|mov|mkv|avi)$/i.test(lowerName)
  const frameAt = useCallback((time: number) => findFrameAt(frames, time), [frames])

  useEffect(() => {
    const image = imageRef.current
    if (!image) return
    const updateSize = () => setImageDisplaySize([image.clientWidth, image.clientHeight])
    const observer = new ResizeObserver(updateSize)
    observer.observe(image)
    image.addEventListener("load", updateSize)
    updateSize()
    return () => {
      observer.disconnect()
      image.removeEventListener("load", updateSize)
    }
  }, [previewUrl])

  useEffect(() => {
    let active = true
    let timeout = 0
    const fetchJob = async () => {
      try {
        const response = await axios.get(`/api/jobs/${id}`)
        if (!active) return
        setJob(response.data)
        setError("")
        if (!["completed", "failed", "cancelled"].includes(response.data.status)) {
          timeout = window.setTimeout(fetchJob, 2500)
        }
      } catch (e: any) {
        if (!active) return
        setError(e.response?.data?.detail || e.message || "Could not load this job.")
        timeout = window.setTimeout(fetchJob, 5000)
      }
    }
    setJob(undefined)
    setError("")
    setCurrentTime(0)
    setSelected(undefined)
    fetchJob()
    return () => { active = false; window.clearTimeout(timeout) }
  }, [id])

  useEffect(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || !frames.length) return
    let animation = 0
    let playing = false
    const draw = () => {
      const rect = video.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr))
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr))
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      canvas.style.width = `${rect.width}px`
      canvas.style.height = `${rect.height}px`
      const context = canvas.getContext("2d")
      if (!context) return
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, rect.width, rect.height)
      const frame = findFrameAt(frames, video.currentTime)
      currentFrameRef.current = frame
      if (!showBoxes || !frame || !frameData?.width || !frameData?.height) return
      const scaleX = rect.width / frameData.width
      const scaleY = rect.height / frameData.height
      context.lineWidth = Math.max(2, 2.5 * dpr) / dpr
      context.font = "600 12px system-ui, sans-serif"
      for (const detection of frame.objects) {
        const [x, y, width, height] = detection.box
        const left = x * scaleX
        const top = y * scaleY
        const boxWidth = width * scaleX
        const boxHeight = height * scaleY
        context.strokeStyle = selectedRef.current?.detection === detection ? "#f59e0b" : "#20c7aa"
        context.strokeRect(left, top, boxWidth, boxHeight)
        const caption = `${detection.label} ${Math.round(detection.confidence * 100)}%`
        const textWidth = context.measureText(caption).width + 12
        const captionTop = Math.max(0, top - 22)
        context.fillStyle = "rgba(8, 24, 35, .9)"
        context.fillRect(left, captionTop, textWidth, 20)
        context.fillStyle = "#fff"
        context.fillText(caption, left + 6, captionTop + 14)
      }
    }
    const animate = () => {
      draw()
      if (playing) animation = window.requestAnimationFrame(animate)
    }
    const start = () => {
      if (playing) return
      playing = true
      animation = window.requestAnimationFrame(animate)
    }
    const stop = () => {
      playing = false
      window.cancelAnimationFrame(animation)
      draw()
    }
    const resize = () => draw()
    video.addEventListener("play", start)
    video.addEventListener("pause", stop)
    video.addEventListener("seeked", resize)
    video.addEventListener("loadedmetadata", resize)
    window.addEventListener("resize", resize)
    const observer = new ResizeObserver(resize)
    observer.observe(video)
    if (!video.paused && !video.ended) start()
    else draw()
    return () => {
      playing = false
      window.cancelAnimationFrame(animation)
      video.removeEventListener("play", start)
      video.removeEventListener("pause", stop)
      video.removeEventListener("seeked", resize)
      video.removeEventListener("loadedmetadata", resize)
      window.removeEventListener("resize", resize)
      observer.disconnect()
    }
  }, [frames, frameData?.width, frameData?.height, showBoxes])

  function detectionAtPointer(event: MouseEvent<HTMLDivElement>) {
    const video = videoRef.current
    const frame = currentFrameRef.current || frameAt(video?.currentTime || 0)
    if (!video || !frame || !frameData?.width || !frameData?.height) return
    const rect = video.getBoundingClientRect()
    const x = (event.clientX - rect.left) * frameData.width / rect.width
    const y = (event.clientY - rect.top) * frameData.height / rect.height
    const detection = [...frame.objects].reverse().find(item => {
      const [left, top, width, height] = item.box
      return x >= left && x <= left + width && y >= top && y <= top + height
    })
    if (detection) setSelected(current => current?.detection === detection && current.time === frame.t ? current : { detection, time: frame.t })
  }

  if (error) return <div className="notice error-notice" role="alert">{error}</div>
  if (!job) return <div className="loading-state"><span className="button-spinner" /> Loading job details…</div>
  if (job.status !== "completed") return <div className="job-progress-panel">
    <span className={`progress-indicator progress-${job.status}`} />
    <div><strong>{job.status === "queued" ? "Waiting for a worker" : job.status === "processing" ? "Processing your media" : `Job ${job.status}`}</strong>
      <p>{job.status === "queued" ? "Your job will begin when a worker is available." : "This view refreshes automatically while the job runs."}</p>
      {job.error && <p className="error-copy">{job.error}</p>}</div>
  </div>

  const result = job.result || {}
  const imageObjects = result.detections || []
  const imageDetectionJob = job.kind === "image" && job.op === "detect"
  const displayWidth = imageDisplaySize[0] || imageDimensions[0]
  const displayHeight = imageDisplaySize[1] || imageDimensions[1]
  const currentFrame = frameAt(currentTime)
  return <div className="result-viewer">
    {previewUrl && <div className="media-preview">
      {isImage && <div className="image-stage">
        <img ref={imageRef} src={previewUrl} alt={`Processed result for ${job.name}`} />
        {showBoxes && imageObjects.length > 0 && <svg viewBox={`0 0 ${displayWidth} ${displayHeight}`} preserveAspectRatio="none" className="image-box-overlay" aria-label="Object detection boxes">
          {imageObjects.map((detection: Detection, index: number) => {
            const [x, y, width, height] = detection.box
            const label = `${detection.label} ${Math.round(detection.confidence * 100)}%`
            const boxX = x * displayWidth / imageDimensions[0]
            const boxY = y * displayHeight / imageDimensions[1]
            const boxWidth = width * displayWidth / imageDimensions[0]
            const boxHeight = height * displayHeight / imageDimensions[1]
            const labelWidth = label.length * 8.5 + 14
            const labelX = Math.max(0, Math.min(boxX, displayWidth - labelWidth))
            const labelY = Math.max(0, boxY - 28)
            return <g key={`${detection.label}-${index}`}><title>{label}</title>
              <rect x={boxX} y={boxY} width={boxWidth} height={boxHeight} fill="transparent" stroke="#20c7aa" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
              <rect x={labelX} y={labelY} width={labelWidth} height="25" rx="4" fill="rgba(8, 24, 35, .94)" />
              <text x={labelX + 7} y={labelY + 18} fill="#fff" fontSize="15" fontWeight="700">{label}</text>
            </g>
          })}
        </svg>}
      </div>}
      {isAudio && <audio controls preload="metadata" src={previewUrl}>Your browser cannot play this audio.</audio>}
      {isVideo && <div className="video-stage" onMouseMove={frames.length ? detectionAtPointer : undefined}>
        <video ref={videoRef} controls playsInline preload="metadata" src={previewUrl}
          onTimeUpdate={frames.length ? e => setCurrentTime(e.currentTarget.currentTime) : undefined}
          onSeeked={frames.length ? e => setCurrentTime(e.currentTarget.currentTime) : undefined}>
          Your browser cannot play this video.
        </video>
        {frames.length > 0 && <canvas className="video-box-overlay" ref={canvasRef} aria-hidden="true" />}
      </div>}
    </div>}
    {(imageDetectionJob || frames.length > 0) && <div className="viewer-toolbar">
      {(imageObjects.length > 0 || frames.length > 0) && <button className="secondary-button" type="button" onClick={() => setShowBoxes(current => !current)}>{showBoxes ? "Hide detection boxes" : "Show detection boxes"}</button>}
      {imageDetectionJob && <span>{imageObjects.length} match{imageObjects.length === 1 ? "" : "es"}{result.labels?.length > 0 ? ` · searched: ${result.labels.join(", ")}` : ""}</span>}
      {frames.length > 0 && <span>{frames.length} frames analyzed · {result.counts && Object.entries(result.counts).map(([label, count]) => `${label}: ${count}`).join(" · ")}</span>}
    </div>}
    {imageDetectionJob && imageObjects.length === 0 && <div className="notice info-notice">No objects matched this search. Try lowering the minimum confidence or adding the object’s name to the search list.</div>}
    {frames.length > 0 && <div className="video-analysis-controls">
      <label htmlFor="frame-seek">Detection timeline</label>
      <input id="frame-seek" type="range" min="0" max={result.duration || 1} step="0.05" value={currentTime}
        onChange={e => { const time = Number(e.target.value); setCurrentTime(time); if (videoRef.current) videoRef.current.currentTime = time }} />
      <div className="frame-shortcuts">{frames.filter(frame => frame.objects.length > 0).slice(0, 40).map(frame =>
        <button key={frame.t} className="frame-chip" type="button" onClick={() => { setCurrentTime(frame.t); if (videoRef.current) videoRef.current.currentTime = frame.t }}>
          {frame.t.toFixed(1)}s · {frame.objects.length} object{frame.objects.length === 1 ? "" : "s"}
        </button>)}</div>
      {currentFrame && <small className="muted-copy">At {currentFrame.t.toFixed(2)}s: {currentFrame.objects.map(d => d.label).join(", ") || "No objects detected"}</small>}
    </div>}
    {selected && <div className="detection-detail"><strong>{selected.detection.label}</strong><span>{Math.round(selected.detection.confidence * 100)}% confidence</span>
      {selected.detection.id !== undefined && <span>Track #{selected.detection.id}</span>}
      {selected.time !== undefined && <span>Frame at {selected.time.toFixed(2)}s</span>}
      <span>Box: {selected.detection.box.join(", ")}</span></div>}
    <div className="result-actions">
      {result.file && <a className="primary-button" href={mediaUrl(result.file)} download>Download result <span aria-hidden="true">↓</span></a>}
      {job.kind === "image" && sourceName && <a className="secondary-button" href={mediaUrl(sourceName)} target="_blank" rel="noreferrer">View original</a>}
    </div>
    {result.text && <div className="result-text"><div className="section-title-row"><h3>Recognized text / report</h3></div><pre>{result.text}</pre></div>}
    {!result.text && <details className="result-data"><summary>View job result details</summary><pre>{JSON.stringify({ ...result, frames: undefined, detections: undefined }, null, 2)}</pre></details>}
    {!previewUrl && !result.text && <div className="notice info-notice">This operation returned analysis data and did not create a downloadable media file.</div>}
  </div>
}
