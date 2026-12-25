import React, { useRef, useState } from 'react'
import axios from 'axios'
import { AlertCircle, Camera, Info, Leaf, Lightbulb, Loader2, ScanLine } from 'lucide-react'
import CameraCapture from '../components/CameraCapture'
import GuidedCaptureLoop from '../components/GuidedCaptureLoop'
import InspectionReport from '../components/InspectionReport'
import { authHeaders } from '../auth'
import { useDebug } from '../hooks/useDebug'

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

export default function ScanPage() {
  const debug = useDebug()
  const [error, setError] = useState(null)
  const [recordedVideo, setRecordedVideo] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [videoResult, setVideoResult] = useState(null)
  const [videoTimestamp, setVideoTimestamp] = useState(null)
  const [cameraKey, setCameraKey] = useState(0)
  const [guidedSegments, setGuidedSegments] = useState([])
  const [guidedGuide, setGuidedGuide] = useState(null)
  const [guidedFinished, setGuidedFinished] = useState(false)
  const cameraRecordingRef = useRef(false)
  const pendingCameraResetRef = useRef(false)
  const guidedCap = 5

  const handleCameraRecordingChange = active => {
    cameraRecordingRef.current = active
    if (active || !pendingCameraResetRef.current) return
    setTimeout(() => {
      if (cameraRecordingRef.current || !pendingCameraResetRef.current) return
      pendingCameraResetRef.current = false
      setCameraKey(key => key + 1)
    }, 0)
  }

  const requestCameraReset = () => {
    if (cameraRecordingRef.current) {
      pendingCameraResetRef.current = true
      return
    }
    setCameraKey(key => key + 1)
  }

  const getApiUrl = () => {
    const apiUrl = import.meta.env.VITE_API_URL
    if (!apiUrl) {
      setError('Backend URL is not configured. Set VITE_API_URL in frontend/.env (see .env.example).')
      return null
    }
    return apiUrl
  }

  const uploadVideo = async () => {
    if (!recordedVideo) return

    const apiUrl = getApiUrl()
    if (!apiUrl) return

    setUploading(true)
    setError(null)
    setVideoResult(null)

    const extension = recordedVideo.mimeType.includes('mp4') ? 'mp4' : 'webm'
    const formData = new FormData()
    formData.append('video', recordedVideo.blob, `freshscan-inspection-${Date.now()}.${extension}`)

    try {
      const response = await axios.post(`${apiUrl}/api/video-scan`, formData, {
        headers: { 'Content-Type': 'multipart/form-data', ...authHeaders() },
        timeout: 180000,
        onUploadProgress: progressEvent => {
          if (progressEvent.total) {
            setUploadProgress(Math.round((progressEvent.loaded / progressEvent.total) * 100))
          }
        }
      })
      setVideoResult(response.data)
      setVideoTimestamp(new Date().toISOString())
      setGuidedFinished(false)
      const nextSegments = [...guidedSegments, response.data]
      setGuidedSegments(nextSegments)
      requestCameraReset()
      try {
        const guideResponse = await axios.post(`${apiUrl}/api/guided-capture/next`, {
          all: nextSegments,
          cap: guidedCap
        }, { timeout: 25000 })
        setGuidedGuide(guideResponse.data)
      } catch (guideError) {
        console.error(guideError)
        setGuidedGuide(null)
      }
    } catch (err) {
      console.error(err)
      setError(err.response?.data?.error || 'An error occurred while analyzing the video.')
    } finally {
      setUploading(false)
      setUploadProgress(0)
    }
  }

  const resetVideoFlow = () => {
    setRecordedVideo(null)
    setVideoResult(null)
    setVideoTimestamp(null)
    setUploadProgress(0)
    setError(null)
    setGuidedSegments([])
    setGuidedGuide(null)
    setGuidedFinished(false)
    pendingCameraResetRef.current = false
    setCameraKey(key => key + 1)
  }

  const finishGuidedCapture = () => {
    setGuidedFinished(true)
    setError(null)
  }

  return (
    <div className="scan-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow"><ScanLine /> Studio inspection</span>
          <h1>Scan with confidence.</h1>
          <p>Record a guided multi-angle clip. We&apos;ll evaluate visible freshness evidence and return a structured report.</p>
        </div>
        {videoResult && !uploading && (
          <span className="scan-status-chip"><Leaf /> Report ready</span>
        )}
      </header>

      {videoResult && !uploading ? (
        <div className="scan-result-view">
          <InspectionReport
            result={videoResult}
            timestamp={videoTimestamp}
            onNewScan={resetVideoFlow}
          />
        </div>
      ) : (
        <div className="scan-studio">
          <section className="card scan-capture" aria-label="Video inspection workspace">
            <div className="scan-progress">
              <GuidedCaptureLoop
                segments={guidedSegments}
                guide={guidedGuide}
                cap={guidedCap}
                uploading={uploading}
                uploadProgress={uploadProgress}
                onFinish={finishGuidedCapture}
                onRestart={resetVideoFlow}
                finished={guidedFinished}
              />
            </div>

            <div className="scan-viewfinder">
              <CameraCapture
                key={cameraKey}
                onVideoReady={video => setRecordedVideo(video)}
                onRecordingChange={handleCameraRecordingChange}
                showDiagnostics={debug.enabled}
              />
            </div>

            {recordedVideo && (
              <div className="scan-upload">
                <p className="muted scan-clip-note">
                  Clip ready: <span className="mono">{formatBytes(recordedVideo.blob.size)}</span> · {recordedVideo.mimeType.split(';')[0]}
                </p>
                <button className="btn btn-primary btn-block" onClick={uploadVideo} disabled={uploading}>
                  {uploading
                    ? <><Loader2 className="spinner" /> Analyzing… {uploadProgress}%</>
                    : <><Leaf /> Analyze Inspection Video</>}
                </button>
                {uploading && (
                  <div className="progress-track" aria-hidden="true">
                    <div className="progress-fill" style={{ width: `${uploadProgress}%` }} />
                  </div>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={resetVideoFlow}>
                  Start over
                </button>
              </div>
            )}

            {error && (
              <div className="feedback feedback-error" role="alert">
                <AlertCircle />
                <span>{error}</span>
              </div>
            )}
          </section>

          <aside className="scan-tip-rail" aria-label="Scanning tips">
            <div className="scan-tip-card">
              <span className="scan-tip-icon"><Camera /></span>
              <div>
                <strong>Frame the whole item</strong>
                <p>Keep one piece of produce centered and well lit.</p>
              </div>
            </div>
            <div className="scan-tip-card">
              <span className="scan-tip-icon"><Lightbulb /></span>
              <div>
                <strong>Rotate slowly</strong>
                <p>Show the top, sides, and base for broader coverage.</p>
              </div>
            </div>
            <div className="scan-tip-card">
              <span className="scan-tip-icon"><Info /></span>
              <div>
                <strong>Visual only</strong>
                <p>FreshScan reports visible evidence, not lab results.</p>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
