import { lazy, Suspense, useEffect, useState, type DragEvent, type FormEvent, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import axios from "axios"
import Viewer from "./Viewer"
import "./app.css"

const Chart = lazy(() => import("./Chart"))

type Kind = "image" | "audio" | "video"
const defaultDetectionLabels = "person, bicycle, car, motorcycle, bus, truck, bird, butterfly, cat, dog, flower, plant, potted plant, bottle, cup, chair, laptop, phone, book, vase"
type Choice = { value: string; label: string }
type ValueControl = {
  label: string
  default: number
  min?: number
  max?: number
  step?: number
  unit?: string
  hint: string
  choices?: Choice[]
}
type Operation = {
  id: string
  label: string
  description: string
  value?: ValueControl
  dimensions?: boolean
  fileCount?: string
  confidence?: boolean
}

const catalog: Record<Kind, Operation[]> = {
  image: [
    { id: "detect", label: "Find objects", description: "Search for named objects—including flowers, butterflies, and objects outside a fixed label list.", confidence: true },
    { id: "resize", label: "Resize image", description: "Scale the image or enter custom dimensions.", dimensions: true, value: { label: "Scale", default: 50, min: 10, max: 200, step: 5, unit: "%", hint: "A simple size reduction. Use custom dimensions for a specific pixel size." } },
    { id: "crop", label: "Center crop", description: "Keep the center of the image and crop away the edges.", value: { label: "Area to keep", default: 50, min: 1, max: 100, step: 1, unit: "%", hint: "This is the percentage kept in each direction; 100% keeps the whole image." } },
    { id: "compress", label: "Compress image", description: "Re-save the image using a quality setting.", value: { label: "Quality", default: 85, min: 20, max: 95, step: 1, unit: "/ 100", hint: "Lower quality usually means a smaller file. Some formats may ignore this setting." } },
    { id: "convert", label: "Convert to PNG", description: "Create a PNG copy of the image." },
    { id: "thumbnail", label: "Create thumbnail", description: "Create a small preview no larger than 256 × 256 pixels." },
    { id: "grayscale", label: "Make grayscale", description: "Remove color while keeping light and dark detail." },
    { id: "blur", label: "Blur", description: "Soften the image with a Gaussian blur.", value: { label: "Blur strength", default: 3, min: 0.1, max: 20, step: 0.1, hint: "Higher values create a stronger blur." } },
    { id: "sharpen", label: "Sharpen", description: "Apply a standard sharpening filter." },
    { id: "rotate", label: "Rotate", description: "Rotate the image clockwise.", value: { label: "Rotation", default: 90, min: -360, max: 360, step: 1, unit: "°", hint: "Positive values rotate clockwise; the canvas expands to fit." } },
    { id: "flip", label: "Flip horizontally", description: "Mirror the image from left to right." },
    { id: "brightness", label: "Adjust brightness", description: "Make the image brighter or darker.", value: { label: "Brightness", default: 1.3, min: 0.1, max: 3, step: 0.1, unit: "×", hint: "1 is unchanged; below 1 is darker and above 1 is brighter." } },
    { id: "contrast", label: "Adjust contrast", description: "Change the difference between light and dark areas.", value: { label: "Contrast", default: 1.3, min: 0.1, max: 3, step: 0.1, unit: "×", hint: "1 is unchanged; higher values increase contrast." } },
    { id: "color", label: "Adjust color", description: "Change the intensity of the image colors.", value: { label: "Color intensity", default: 1.5, min: 0, max: 3, step: 0.1, unit: "×", hint: "0 removes color; 1 is unchanged; higher values increase saturation." } },
    { id: "histogram", label: "Color histogram", description: "Create a chart showing the image's red, green, and blue intensity." },
    { id: "metadata", label: "Read image details", description: "Show image format, color mode, and available camera metadata." },
    { id: "compare", label: "Compare two images", description: "Create a difference image and report a similarity score.", fileCount: "Select exactly two images." },
    { id: "ocr", label: "Read text (OCR)", description: "Recognize printed text in the image and show it with the result." },
  ],
  audio: [
    { id: "transcribe", label: "Transcribe speech", description: "Create subtitle files and show the recognized words and language." },
    { id: "compress", label: "Compress audio", description: "Create an MP3 at a fixed 96 kbps bitrate." },
    { id: "convert", label: "Convert to WAV", description: "Create a WAV copy of the audio." },
    { id: "normalize", label: "Normalize volume", description: "Balance perceived loudness across the audio." },
    { id: "denoise", label: "Reduce background noise", description: "Apply an audio denoising filter." },
    { id: "speed", label: "Change speed", description: "Make the audio faster or slower.", value: { label: "Playback speed", default: 1.5, min: 0.5, max: 2, step: 0.1, unit: "×", hint: "1 is normal speed. The app supports 0.5× to 2×." } },
    { id: "trim", label: "Trim from the start", description: "Keep only the beginning of the audio.", value: { label: "Keep first", default: 10, min: 0.1, step: 1, unit: "seconds", hint: "This keeps the first part of the file; it does not set a start position." } },
    { id: "merge", label: "Join audio files", description: "Join selected audio files one after another into one MP3.", fileCount: "Select at least two audio files." },
    { id: "waveform", label: "Create waveform", description: "Create a visual waveform preview as a PNG image." },
    { id: "silence", label: "Find silence", description: "Create a text report of detected quiet sections." },
    { id: "mono", label: "Convert to mono", description: "Create a single-channel audio file." },
    { id: "stereo", label: "Convert to stereo", description: "Create a two-channel audio file." },
    { id: "resample", label: "Change sample rate", description: "Convert the audio to a common sample rate.", value: { label: "Sample rate", default: 16000, unit: "Hz", hint: "Lower rates can reduce size; higher rates can preserve more detail.", choices: [
      { value: "8000", label: "8,000 Hz · voice / small" }, { value: "16000", label: "16,000 Hz · speech" },
      { value: "22050", label: "22,050 Hz · standard" }, { value: "44100", label: "44,100 Hz · music" },
      { value: "48000", label: "48,000 Hz · video" },
    ] } },
  ],
  video: [
    { id: "detect", label: "Find objects in video", description: "Search sampled frames for named objects and show labeled boxes as the video plays.", confidence: true, value: { label: "Sample every", default: 0.5, min: 0.1, max: 5, step: 0.1, unit: "seconds", hint: "Smaller intervals check more frames and take longer. Minimum is 0.1 seconds." } },
    { id: "resize", label: "Resize video", description: "Choose a standard output height or enter custom dimensions.", dimensions: true },
    { id: "720p", label: "Resize to 720p", description: "Scale to 720 pixels high while keeping the original proportions." },
    { id: "480p", label: "Resize to 480p", description: "Scale to 480 pixels high while keeping the original proportions." },
    { id: "compress", label: "Compress video", description: "Re-encode the video to reduce its size. Compression quality is set automatically." },
    { id: "convert", label: "Convert to WebM", description: "Create a WebM version of the video." },
    { id: "rotate", label: "Rotate video", description: "Rotate the video 90° clockwise." },
    { id: "frames", label: "Extract frames", description: "Create a ZIP of JPG images sampled from the video.", value: { label: "One frame every", default: 1, min: 0.1, max: 10, step: 0.1, unit: "seconds", hint: "Smaller intervals create more images and a larger ZIP." } },
    { id: "scenes", label: "Find scene changes", description: "Write candidate scene-change times to a text report.", value: { label: "Detection threshold", default: 0.4, min: 0.1, max: 0.9, step: 0.05, hint: "This is a heuristic threshold; inspect the report to confirm results." } },
    { id: "extract", label: "Extract audio", description: "Save the video's audio track as an MP3." },
    { id: "trim", label: "Trim from the start", description: "Keep only the beginning of the video.", value: { label: "Keep first", default: 10, min: 0.1, step: 1, unit: "seconds", hint: "This keeps the first part of the video; it does not set a start position." } },
    { id: "transcribe", label: "Transcribe video speech", description: "Transcribe the audio and create subtitle files." },
    { id: "merge", label: "Join videos", description: "Join selected videos into one 720p, 25 fps video. Audio is not included.", fileCount: "Select at least two video files." },
  ],
}

const defaults: Record<Kind, string> = { image: "detect", audio: "transcribe", video: "detect" }
const subtitles: Record<string, string> = {
  Dashboard: "Monitor activity and recent processing.", Upload: "Choose files, pick an operation, and let MediaFlow handle the settings.",
  Images: "Upload images and choose a guided image operation.", Audio: "Upload audio and choose a guided audio operation.",
  Video: "Upload video and choose a guided video operation.", Jobs: "Inspect progress, results, errors, or cancel active work.",
  Workers: "See which workers are available and what they are processing.", Queue: "Review waiting work and recent job activity.",
  Benchmark: "Compare a CPU workload across your available workers.", History: "Review jobs that have finished or stopped.",
  Storage: "View uploaded and generated data totals.", Settings: "View server configuration and display preferences.",
}
const pages = ["Dashboard", "Upload", "Images", "Audio", "Video", "Jobs", "Workers", "Queue", "Benchmark", "History", "Storage", "Settings"]
const kindByPage: Partial<Record<string, Kind>> = { Images: "image", Audio: "audio", Video: "video" }
const extensions: Record<Kind, string[]> = {
  image: ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"],
  audio: ["mp3", "wav", "m4a", "ogg", "flac"],
  video: ["mp4", "mov", "avi", "mkv", "webm"],
}
const accept: Record<Kind, string> = { image: "image/*", audio: "audio/*", video: "video/*" }

function useApi<T>(url: string, interval = 4000) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    const fetchData = () => axios.get<T>(url).then(r => {
      if (active) { setData(r.data); setError("") }
    }).catch(e => {
      if (active) setError(e.response?.data?.detail || e.message || "Could not load data.")
    })
    fetchData()
    const timer = window.setInterval(fetchData, interval)
    return () => { active = false; window.clearInterval(timer) }
  }, [url, interval])
  return { data, error }
}

function fileKind(file: File): Kind | undefined {
  const ext = file.name.split(".").pop()?.toLowerCase()
  return (Object.keys(extensions) as Kind[]).find(k => extensions[k].includes(ext || ""))
}

function formatBytes(n = 0) {
  if (n < 1000) return `${n} B`
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)} KB`
  return `${(n / 1_000_000).toFixed(2)} MB`
}

function FileCard({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [preview, setPreview] = useState("")
  const kind = fileKind(file)
  useEffect(() => {
    if (kind !== "image" && kind !== "video") return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file, kind])
  return <article className="file-card">
    <div className="file-preview">
      {preview && kind === "image" ? <img src={preview} alt="" /> :
        preview && kind === "video" ? <video src={preview} muted preload="metadata" /> :
          <span className="file-type-mark">{kind === "audio" ? "AUD" : "FILE"}</span>}
    </div>
    <div className="file-card-info"><strong title={file.name}>{file.name}</strong><span>{formatBytes(file.size)}</span></div>
    <button className="icon-button remove-file" type="button" aria-label={`Remove ${file.name}`} onClick={onRemove}>×</button>
  </article>
}

function UploadPanel({ initialKind }: { initialKind?: Kind }) {
  const { data: settings } = useApi<any>("/api/settings", 60000)
  const [kind, setKind] = useState<Kind>(initialKind || "image")
  const [operation, setOperation] = useState(defaults[initialKind || "image"])
  const [files, setFiles] = useState<File[]>([])
  const [value, setValue] = useState("")
  const [confidence, setConfidence] = useState("0.25")
  const [detectionLabels, setDetectionLabels] = useState(defaultDetectionLabels)
  const [priority, setPriority] = useState("normal")
  const [imageCustom, setImageCustom] = useState(false)
  const [videoSize, setVideoSize] = useState("480")
  const [width, setWidth] = useState("")
  const [height, setHeight] = useState("")
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [message, setMessage] = useState("")
  const [messageType, setMessageType] = useState<"success" | "error">("success")

  const operations = catalog[kind]
  const selected = operations.find(op => op.id === operation) || operations[0]
  const maxUploadMb = settings?.max_upload_mb ?? 200
  const fileKinds = [...new Set(files.map(fileKind).filter(Boolean))]
  const countError = operation === "compare" && files.length !== 2
    ? "Choose exactly two files to compare."
    : operation === "merge" && files.length < 2 ? "Choose at least two files to join." : ""
  const mixedError = fileKinds.length > 1 || fileKinds.some(fileKind => fileKind !== kind)
    ? `Choose only ${kind} files for this workspace. Remove files of a different type.`
    : ""
  const unsupportedError = files.find(f => !fileKind(f)) ? "One or more files have an unsupported file extension." : ""
  const oversizedFile = files.find(file => file.size > maxUploadMb * 1024 * 1024)
  const sizeError = oversizedFile ? `${oversizedFile.name} is larger than the ${maxUploadMb} MB per-file limit.` : ""
  const detectionLabelCount = detectionLabels.split(/[,;\n]+/).map(label => label.trim()).filter(Boolean).length
  const detectionLabelsError = selected.confidence && (!detectionLabelCount || detectionLabelCount > 24 || detectionLabels.length > 512)
    ? "Enter 1–24 object names in 512 characters or fewer, separated by commas."
    : ""
  const dimensionError = selected.dimensions && ((kind === "image" && imageCustom) || (kind === "video" && videoSize === "custom")) && !width && !height
    ? "Enter a width or height for the custom output size."
    : ""
  const canSubmit = files.length > 0 && !countError && !mixedError && !unsupportedError && !sizeError && !dimensionError && !detectionLabelsError && !submitting

  useEffect(() => {
    const config = catalog[kind].find(op => op.id === operation)
    setValue(config?.value ? String(config.value.default) : "")
  }, [kind, operation])
  useEffect(() => {
    if (initialKind) {
      setKind(initialKind)
      setOperation(defaults[initialKind])
    }
  }, [initialKind])

  function chooseKind(next: Kind) {
    setKind(next)
    setOperation(defaults[next])
    setValue("")
    setFiles([])
    setMessage("")
  }

  function takeFiles(list: FileList | File[]) {
    const next = Array.from(list)
    setFiles(current => [...current, ...next].filter((file, i, all) =>
      all.findIndex(other => other.name === file.name && other.size === file.size && other.lastModified === file.lastModified) === i))
    if (!initialKind && next[0]) {
      const detected = fileKind(next[0])
      if (detected && detected !== kind) {
        setKind(detected)
        setOperation(defaults[detected])
      }
    }
    setMessage("")
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    takeFiles(event.dataTransfer.files)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setMessage("")
    const body = new FormData()
    files.forEach(file => body.append("files", file))
    body.append("op", operation)
    body.append("value", value || "0")
    body.append("confidence", confidence)
    if (selected.confidence) body.append("labels", detectionLabels)
    body.append("priority", priority)
    let outputWidth = ""
    let outputHeight = ""
    if (kind === "image" && operation === "resize" && imageCustom) {
      outputWidth = width
      outputHeight = height
    }
    if (kind === "video" && operation === "resize") {
      if (videoSize === "custom") {
        outputWidth = width
        outputHeight = height
      } else {
        outputHeight = videoSize
      }
    }
    body.append("width", outputWidth || "0")
    body.append("height", outputHeight || "0")
    try {
      const response = await axios.post<string[]>("/api/jobs", body)
      const count = response.data.length
      setMessage(`${count} job${count === 1 ? "" : "s"} added to the queue.`)
      setMessageType("success")
      setFiles([])
      setWidth("")
      setHeight("")
    } catch (e: any) {
      setMessage(e.response?.data?.detail || e.message || "The upload could not be submitted.")
      setMessageType("error")
    } finally {
      setSubmitting(false)
    }
  }

  const valueControl = selected.value
  const isBounded = valueControl?.min !== undefined && valueControl?.max !== undefined && !valueControl.choices
  const inputAccept = initialKind ? accept[initialKind] : Object.values(accept).join(",")

  return <form className="upload-panel" onSubmit={submit}>
    <div className="upload-panel-heading">
      <div><span className="eyebrow">NEW PROCESSING JOB</span><h2>What would you like to do?</h2>
        <p>Pick a media type and operation. MediaFlow fills in sensible starting settings.</p></div>
      <span className="upload-limit-note">Up to {maxUploadMb} MB per file</span>
    </div>
    {!initialKind && <fieldset className="media-kind-picker">
      <legend>1. Choose media type</legend>
      {(["image", "audio", "video"] as Kind[]).map(k =>
        <button key={k} type="button" className={`kind-choice ${kind === k ? "is-selected" : ""}`} onClick={() => chooseKind(k)}>
          <span className={`kind-glyph ${k}`}>{k === "image" ? "IMG" : k === "audio" ? "AUD" : "VID"}</span>
          <span><strong>{k[0].toUpperCase() + k.slice(1)}</strong><small>{extensions[k].slice(0, 3).join(", ")}</small></span>
        </button>)}
    </fieldset>}

    <section className="upload-step">
      <div className="step-heading"><span className="step-number">{initialKind ? "1" : "2"}</span><div><h3>Choose an operation</h3><p>Each option explains the result you’ll get.</p></div></div>
      <label className="field-label" htmlFor="operation">Operation</label>
      <select id="operation" className="operation-select" value={operation} onChange={e => setOperation(e.target.value)}>
        {operations.map(op => <option value={op.id} key={op.id}>{op.label}</option>)}
      </select>
      <div className="operation-description"><span className="info-dot">i</span><div><strong>{selected.label}</strong><p>{selected.description}</p>{selected.fileCount && <small>{selected.fileCount}</small>}</div></div>
      {valueControl && <div className="value-control">
        <div className="value-control-heading"><label className="field-label" htmlFor="operation-value">{valueControl.label}</label>
          {valueControl.unit && !isBounded && <span className="unit-label">{valueControl.unit}</span>}</div>
        {valueControl.choices ? <select id="operation-value" value={value || String(valueControl.default)} onChange={e => setValue(e.target.value)}>
          {valueControl.choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
        </select> : isBounded ? <div className="range-control">
          <input id="operation-value" type="range" min={valueControl.min} max={valueControl.max} step={valueControl.step || 1}
            value={value || valueControl.default} onChange={e => setValue(e.target.value)} />
          <output htmlFor="operation-value">{value || valueControl.default}{valueControl.unit ? ` ${valueControl.unit}` : ""}</output>
        </div> : <div className="number-control">
          <input id="operation-value" type="number" min={valueControl.min} step={valueControl.step || "any"} value={value || valueControl.default}
            onChange={e => setValue(e.target.value)} />
          {valueControl.unit && <span className="unit-label">{valueControl.unit}</span>}
        </div>}
        <p className="field-hint">{valueControl.hint}</p>
      </div>}
      {selected.confidence && <div className="value-control">
        <label className="field-label" htmlFor="detection-labels">Objects to look for</label>
        <textarea id="detection-labels" rows={3} maxLength={512} value={detectionLabels}
          onChange={e => setDetectionLabels(e.target.value)} aria-describedby="detection-labels-hint" />
        <p className="field-hint" id="detection-labels-hint">Separate names with commas. Flower and butterfly are included; edit the list to search for other objects. Up to 24 names.</p>
        <div className="value-control-heading"><label className="field-label" htmlFor="detection-confidence">Minimum confidence</label>
          <output htmlFor="detection-confidence">{Math.round(Number(confidence) * 100)}%</output></div>
        <input id="detection-confidence" type="range" min="0.1" max="0.8" step="0.05" value={confidence}
          onChange={e => setConfidence(e.target.value)} />
        <p className="field-hint">Lower values show more candidates but can add false matches. High values can hide real objects. Detection runs locally with no paid API.</p>
      </div>}

      {selected.dimensions && kind === "image" && <div className="size-controls">
        <label className="toggle-row"><input type="checkbox" checked={imageCustom} onChange={e => { setImageCustom(e.target.checked); setWidth(""); setHeight("") }} />
          <span><strong>Set exact pixel dimensions</strong><small>Optional. Leave off to use the scale slider above.</small></span>
        </label>
        {imageCustom && <div className="dimension-fields">
          <label>Width <span>px</span><input type="number" min="1" max="7680" placeholder="e.g. 1280" value={width} onChange={e => setWidth(e.target.value)} /></label>
          <label>Height <span>px</span><input type="number" min="1" max="4320" placeholder="e.g. 720" value={height} onChange={e => setHeight(e.target.value)} /></label>
          <p className="field-hint full-width">Set one dimension to keep the image proportions. Setting both uses both exact values.</p>
        </div>}
      </div>}
      {selected.dimensions && kind === "video" && <div className="size-controls">
        <label className="field-label" htmlFor="video-size">Output size</label>
        <select id="video-size" value={videoSize} onChange={e => setVideoSize(e.target.value)}>
          <option value="360">Small · 360p</option><option value="480">Recommended · 480p</option>
          <option value="720">HD · 720p</option><option value="1080">Full HD · 1080p</option>
          <option value="custom">Custom dimensions…</option>
        </select>
        <p className="field-hint">The width is calculated automatically to preserve the video proportions.</p>
        {videoSize === "custom" && <div className="dimension-fields">
          <label>Width <span>px</span><input type="number" min="2" max="7680" placeholder="Optional" value={width} onChange={e => setWidth(e.target.value)} /></label>
          <label>Height <span>px</span><input type="number" min="2" max="4320" placeholder="e.g. 720" value={height} onChange={e => setHeight(e.target.value)} /></label>
          <p className="field-hint full-width">Set one dimension to preserve proportions. Setting both uses both exact values.</p>
        </div>}
      </div>}
    </section>

    <section className="upload-step">
      <div className="step-heading"><span className="step-number">{initialKind ? "2" : "3"}</span><div><h3>Add your files</h3><p>Choose or drop files below. You can add more than one.</p></div></div>
      <div className={`drop-zone ${dragging ? "is-dragging" : ""}`} onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }} onDrop={onDrop}>
        <input id="media-files" className="visually-hidden" type="file" accept={inputAccept} multiple onChange={e => {
          if (e.target.files) takeFiles(e.target.files)
          e.currentTarget.value = ""
        }} />
        <label htmlFor="media-files" className="drop-zone-content">
          <span className="upload-symbol">↑</span><strong>Drop {kind} files here</strong>
          <span>or <span className="browse-link">browse your device</span></span>
          <small>Supported: {extensions[kind].join(", ")}</small>
        </label>
      </div>
      {files.length > 0 && <div className="selected-files-heading"><strong>{files.length} file{files.length === 1 ? "" : "s"} selected</strong>
        <button type="button" className="text-button" onClick={() => { setFiles([]); setMessage("") }}>Clear all</button></div>}
      {files.length > 0 && <div className="file-grid">{files.map((file, index) =>
        <FileCard key={`${file.name}-${file.lastModified}-${index}`} file={file} onRemove={() => setFiles(current => current.filter((_, i) => i !== index))} />)}</div>}
      {(countError || mixedError || unsupportedError || sizeError || dimensionError || detectionLabelsError) && <div className="notice error-notice" role="alert">{countError || mixedError || unsupportedError || sizeError || dimensionError || detectionLabelsError}</div>}
    </section>

    <div className="submit-row">
      <label className="priority-control" htmlFor="priority"><span>Queue priority</span>
        <select id="priority" value={priority} onChange={e => setPriority(e.target.value)}>
          <option value="normal">Normal</option><option value="high">High · process sooner</option>
        </select>
      </label>
      <button className="primary-button submit-button" type="submit" disabled={!canSubmit}>
        {submitting ? <><span className="button-spinner" /> Uploading…</> : <>Process {files.length || "files"} <span aria-hidden="true">→</span></>}
      </button>
    </div>
    {message && <div className={`notice ${messageType === "error" ? "error-notice" : "success-notice"}`} role={messageType === "error" ? "alert" : "status"}>{message}</div>}
  </form>
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`status-badge status-${status}`}>{status}</span>
}

function JobsPanel({ kind, history = false }: { kind?: Kind; history?: boolean }) {
  const { data: jobs = [], error } = useApi<any[]>("/api/jobs")
  const [selectedId, setSelectedId] = useState("")
  const list = jobs.filter((job: any) => job.kind !== "segment" && (!kind || job.kind === kind) &&
    (!history || ["completed", "failed", "cancelled"].includes(job.status)))
  const current = jobs.find((job: any) => job.id === selectedId)
  const subtasks = jobs.filter((job: any) => job.parent === selectedId)
  const [cancelError, setCancelError] = useState("")
  async function cancel(id: string) {
    setCancelError("")
    try { await axios.post(`/api/jobs/${id}/cancel`) }
    catch (e: any) { setCancelError(e.response?.data?.detail || e.message || "Could not cancel this job.") }
  }
  return <div className="jobs-layout">
    <section className="jobs-column">
      <div className="section-title-row"><div><span className="eyebrow">{history ? "ARCHIVE" : "ACTIVITY"}</span>
        <h2>{history ? "Finished work" : "Recent jobs"}</h2></div><span className="count-chip">{list.length}</span></div>
      <a className="secondary-link" href="/api/zip">Download all generated files <span aria-hidden="true">↓</span></a>
      {error && <div className="notice error-notice" role="alert">{error}</div>}
      {cancelError && <div className="notice error-notice" role="alert">{cancelError}</div>}
      {list.length === 0 ? <div className="empty-state"><span className="empty-icon">↗</span><strong>{history ? "No finished jobs yet" : "No jobs yet"}</strong>
        <p>When you process media, its progress and results will appear here.</p></div> :
        <div className="job-list">{list.map((job: any) => <article key={job.id} className={`job-card ${selectedId === job.id ? "is-active" : ""}`}>
          <button type="button" className="job-main" onClick={() => setSelectedId(job.id)}>
            <span className={`job-kind-icon ${job.kind}`}>{job.kind === "image" ? "IMG" : job.kind === "audio" ? "AUD" : job.kind === "video" ? "VID" : "SYS"}</span>
            <span className="job-main-copy"><strong title={job.name}>{job.name}</strong><small>{job.kind} · {job.op || "processing"} · {new Date(job.created * 1000).toLocaleString()}</small></span>
            <StatusBadge status={job.status} />
          </button>
          <div className="job-card-footer"><span>{job.worker || (job.status === "queued" ? "Waiting for a worker" : "Worker pending")}</span>
            {job.finished && job.started ? <span>{Math.max(0, job.finished - job.started).toFixed(1)} sec</span> : null}
            {["queued", "processing", "retrying"].includes(job.status) && <button className="text-button cancel-button" type="button" onClick={() => cancel(job.id)}>Cancel</button>}
          </div>
        </article>)}</div>}
    </section>
    <section className="job-detail-column">
      {current ? <>
        <div className="detail-heading"><div><span className="eyebrow">JOB DETAILS</span><h2>{current.name}</h2></div><StatusBadge status={current.status} /></div>
        {current.error && <div className="notice error-notice" role="alert">{current.error}</div>}
        {subtasks.length > 0 && <div className="subtask-summary"><strong>Subtasks</strong><span>{subtasks.filter((s: any) => s.status === "completed").length} / {subtasks.length} complete</span>
          <div className="subtask-list">{subtasks.map((s: any) => <span key={s.id}>{s.name} · {s.status}</span>)}</div></div>}
        <Viewer key={current.id} id={current.id} />
      </> : <div className="empty-detail"><span className="detail-placeholder-icon">◫</span><strong>Select a job to inspect it</strong>
        <p>See its preview, analysis, download, or error details here.</p></div>}
    </section>
  </div>
}

function StatCard({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return <article className="stat-card"><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</article>
}

function ChartPanel({ data }: { data: any[] }) {
  return <Suspense fallback={<div className="loading-state"><span className="button-spinner" /> Loading chart…</div>}>
    <Chart data={data} />
  </Suspense>
}

function DataState({ error, children }: { error: string; children: ReactNode }) {
  return error ? <div className="notice error-notice" role="alert">{error}</div> : <>{children}</>
}

function Dashboard() {
  const { data: stats, error: statsError } = useApi<any>("/api/stats")
  const { data: workers, error: workerError } = useApi<any>("/api/workers")
  const { data: jobs = [], error: jobsError } = useApi<any[]>("/api/jobs")
  if (statsError || workerError || jobsError) return <div className="notice error-notice" role="alert">{statsError || workerError || jobsError}</div>
  if (!stats || !workers) return <div className="loading-state"><span className="button-spinner" /> Loading your workspace…</div>
  const statusItems = Object.entries(stats.status || {}) as [string, number][]
  return <div className="dashboard-content">
    <div className="stat-grid">
      <StatCard label="Media files" value={stats.files} />
      <StatCard label="Jobs processed" value={stats.jobs} />
      <StatCard label="Workers online" value={workers.workers.filter((w: any) => w.online).length} note={`of ${workers.workers.length} configured`} />
      <StatCard label="Average processing" value={`${Number(stats.avg_s || 0).toFixed(1)} sec`} />
      <StatCard label="Generated data" value={formatBytes(stats.output_bytes)} />
    </div>
    <section className="content-card">
      <div className="section-title-row"><div><span className="eyebrow">JOB HEALTH</span><h2>Processing status</h2></div></div>
      <div className="status-overview">{statusItems.map(([name, count]) => <div key={name}><StatusBadge status={name} /><strong>{count}</strong></div>)}</div>
    </section>
    <section className="content-card">
      <div className="section-title-row"><div><span className="eyebrow">LATEST ACTIVITY</span><h2>Recent jobs</h2></div><a className="secondary-link" href="#Jobs">View all jobs →</a></div>
      {jobsError ? <div className="notice error-notice">{jobsError}</div> : jobs.filter((j: any) => j.kind !== "segment").slice(0, 6).map((job: any) =>
        <div className="activity-row" key={job.id}><span className={`job-kind-icon ${job.kind}`}>{job.kind?.slice(0, 3).toUpperCase()}</span>
          <strong>{job.name}</strong><span>{job.op}</span><StatusBadge status={job.status} /></div>)}
      {!jobs.length && <p className="muted-copy">Your recent jobs will appear here.</p>}
    </section>
  </div>
}

function WorkersPage() {
  const { data, error } = useApi<any>("/api/workers")
  return <DataState error={error}>{data ? <div className="worker-grid">{data.workers.map((worker: any) =>
    <article className="worker-card" key={worker.id}><div className="worker-card-title"><span className={`online-indicator ${worker.online ? "online" : ""}`} />
      <h2>{worker.id}</h2><span className={`worker-state ${worker.online ? "online-text" : ""}`}>{worker.online ? "Online" : "Offline"}</span></div>
      <p>Last heartbeat: {worker.heartbeat ? new Date(worker.heartbeat * 1000).toLocaleTimeString() : "Not reported"}</p>
      <div className="worker-stats"><span><strong>{worker.completed}</strong> completed</span><span><strong>{worker.failed}</strong> failed</span></div>
      <div className="worker-current"><small>Currently processing</small><p>{worker.current.join("; ") || "Idle and ready"}</p></div></article>)}</div> :
      <div className="loading-state"><span className="button-spinner" /> Checking workers…</div>}</DataState>
}

function QueuePage() {
  const { data, error } = useApi<any>("/api/workers")
  return <DataState error={error}>{data ? <>
    <div className="queue-grid">{Object.entries(data.queues).map(([name, count]: any) =>
      <article className="queue-card" key={name}><span>{name.replaceAll("_", " ")}</span><strong>{count}</strong><small>waiting</small></article>)}</div>
    <div className="content-card"><h2>Recent and running jobs</h2><JobsPanel /></div>
  </> : <div className="loading-state"><span className="button-spinner" /> Loading queues…</div>}</DataState>
}

function BenchmarkPage() {
  const { data: jobs = [], error } = useApi<any[]>("/api/jobs")
  const [startError, setStartError] = useState("")
  const [starting, setStarting] = useState(false)
  async function run() {
    setStartError("")
    setStarting(true)
    try { await axios.post("/api/benchmark") }
    catch (e: any) { setStartError(e.response?.data?.detail || e.message || "Could not start the benchmark.") }
    finally { setStarting(false) }
  }
  const runs = jobs.filter((job: any) => job.kind === "benchmark")
  return <div className="benchmark-page">
    <div className="benchmark-intro content-card"><div className="benchmark-icon">↗</div><div><h2>Measure worker throughput</h2>
      <p>Runs the same CPU task once sequentially and once in parallel across available workers. It does not process your media.</p>
      <small>For a fair comparison, run this while the queue is otherwise idle.</small></div>
      <button className="primary-button" type="button" onClick={run} disabled={starting}>{starting ? "Starting…" : "Run benchmark · 12 tasks"}</button></div>
    {startError && <div className="notice error-notice" role="alert">{startError}</div>}
    {error && <div className="notice error-notice" role="alert">{error}</div>}
    {runs.length === 0 ? <div className="empty-state"><strong>No benchmark runs yet</strong><p>Run a benchmark to compare sequential and parallel processing.</p></div> :
      runs.map((job: any) => job.result ? <article className="content-card benchmark-result" key={job.id}>
        <div className="section-title-row"><div><span className="eyebrow">BENCHMARK RESULT</span><h2>Speedup {Number(job.result.speedup).toFixed(2)}×</h2></div><StatusBadge status={job.status} /></div>
        <div className="stat-grid compact-stats"><StatCard label="Workers" value={job.result.workers} /><StatCard label="Tasks" value={job.result.tasks} />
          <StatCard label="Sequential" value={`${Number(job.result.sequential_s).toFixed(2)} s`} /><StatCard label="Parallel" value={`${Number(job.result.parallel_s).toFixed(2)} s`} />
          <StatCard label="Efficiency" value={`${Number(job.result.efficiency_pct).toFixed(0)}%`} /></div>
        <ChartPanel data={[{ name: "Sequential", value: job.result.sequential_s }, { name: "Parallel", value: job.result.parallel_s }]} />
      </article> : <div className="content-card" key={job.id}><strong>Benchmark {job.status}</strong><p>{job.error}</p></div>)}
  </div>
}

function StoragePage() {
  const { data, error } = useApi<any>("/api/stats")
  return <DataState error={error}>{data ? <>
    <div className="stat-grid"><StatCard label="Uploaded media" value={formatBytes(data.input_bytes)} note={`${data.files} files`} />
      <StatCard label="Generated output" value={formatBytes(data.output_bytes)} note="Processed files and reports" />
      <StatCard label="Total jobs" value={data.jobs} /></div>
    <section className="content-card"><div className="section-title-row"><div><span className="eyebrow">INPUT BREAKDOWN</span><h2>Uploads by media type</h2></div></div>
      <ChartPanel data={Object.entries(data.by_kind || {}).map(([name, bytes]: any) => ({ name: `${name[0].toUpperCase()}${name.slice(1)}`, value: bytes / 1_000_000 }))} />
      <p className="muted-copy">Chart values are decimal megabytes. This page reports usage; it does not delete files.</p></section>
  </> : <div className="loading-state"><span className="button-spinner" /> Loading storage data…</div>}</DataState>
}

function SettingsPage() {
  const { data, error } = useApi<any>("/api/settings")
  const [dark, setDark] = useState(document.documentElement.classList.contains("dark"))
  function toggleTheme() {
    const next = !dark
    document.documentElement.classList.toggle("dark", next)
    setDark(next)
    try { localStorage.setItem("mediaflow-theme", next ? "dark" : "light") } catch { /* Browser storage may be unavailable. */ }
  }
  return <DataState error={error}>{data ? <div className="settings-grid">
    <section className="content-card"><span className="eyebrow">SERVER CONFIGURATION</span><h2>Processing settings</h2>
      <div className="settings-list"><div><span>Maximum upload size</span><strong>{data.max_upload_mb} MB per file</strong></div>
        <div><span>Speech recognition model</span><strong>{data.whisper_model}</strong></div>
        <div><span>Cloud file storage</span><strong>{data.blob_storage ? "Connected" : "Not configured"}</strong></div>
        <div><span>Password protection</span><strong>{data.login ? "Enabled" : "Disabled"}</strong></div></div>
      <p className="muted-copy">Server settings are managed through environment configuration and require a restart to change.</p></section>
    <section className="content-card"><span className="eyebrow">DISPLAY</span><h2>Appearance</h2><p className="muted-copy">Choose the theme that is easiest for you to work with.</p>
      <button className="secondary-button" type="button" onClick={toggleTheme}>{dark ? "Switch to light theme" : "Switch to dark theme"}</button></section>
  </div> : <div className="loading-state"><span className="button-spinner" /> Loading settings…</div>}</DataState>
}

function App() {
  const getPage = () => pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : "Dashboard"
  const [page, setPage] = useState(getPage)
  useEffect(() => {
    const savedTheme = (() => { try { return localStorage.getItem("mediaflow-theme") } catch { return null } })()
    if (savedTheme) document.documentElement.classList.toggle("dark", savedTheme === "dark")
    else if (matchMedia("(prefers-color-scheme: dark)").matches) document.documentElement.classList.add("dark")
    const onHashChange = () => setPage(getPage())
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  let content
  const mediaKind = kindByPage[page]
  if (page === "Dashboard") content = <Dashboard />
  else if (page === "Upload") content = <UploadPanel />
  else if (mediaKind) content = <><UploadPanel key={mediaKind} initialKind={mediaKind} /><JobsPanel kind={mediaKind} /></>
  else if (page === "Jobs") content = <JobsPanel />
  else if (page === "History") content = <JobsPanel history />
  else if (page === "Workers") content = <WorkersPage />
  else if (page === "Queue") content = <QueuePage />
  else if (page === "Benchmark") content = <BenchmarkPage />
  else if (page === "Storage") content = <StoragePage />
  else content = <SettingsPage />

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#Dashboard"><span className="brand-mark">M</span><span>media<span>flow</span></span></a>
      <div className="sidebar-label">WORKSPACE</div>
      <nav className="main-nav" aria-label="Main navigation">
        {pages.map(item => <a key={item} href={`#${item}`} className={`nav-link ${page === item ? "active" : ""}`}>
          <span className="nav-indicator" />{item}</a>)}
      </nav>
      <div className="sidebar-footer"><span>API · Redis queue · media workers</span></div>
    </aside>
    <main className="main-content">
      <header className="topbar"><div className="breadcrumb">MediaFlow <span>/</span> {page}</div><span className="system-pill">Media processing workspace</span></header>
      <div className="page-content">
        <div className="page-heading"><div><span className="eyebrow">MEDIAFLOW WORKSPACE</span><h1>{page}</h1><p>{subtitles[page]}</p></div>
          {page !== "Upload" && page !== "Images" && page !== "Audio" && page !== "Video" && <a className="primary-button new-job-link" href="#Upload">+ New job</a>}
        </div>
        {content}
      </div>
    </main>
  </div>
}

createRoot(document.getElementById("root")!).render(<App />)
