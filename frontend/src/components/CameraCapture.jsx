import React, { useState, useRef, useEffect } from 'react';
import { Camera, Square, RotateCcw, X, AlertCircle, Loader2, Video } from 'lucide-react';

const MAX_DURATION_MS = 20000;
const MAX_SIZE_BYTES = 25 * 1024 * 1024;
const SLICE_MS = 250;
const START_TIMEOUT_MS = 2500;
const DIAG_LIMIT = 20;
const DIAGNOSTICS_ENABLED = import.meta.env.DEV;

const CANDIDATE_MIME_TYPES = [
    'video/webm;codecs=vp8',
    'video/webm;codecs=vp9',
    'video/webm',
    'video/mp4;codecs=h264',
    'video/mp4',
    'video/quicktime'
];

function buildRecorderOptions() {
    const options = [];
    if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
        for (const type of CANDIDATE_MIME_TYPES) {
            try {
                if (MediaRecorder.isTypeSupported(type)) {
                    options.push({ mimeType: type });
                }
            } catch {
                // isTypeSupported can throw on some browsers; ignore and keep going.
            }
        }
    }
    // Guaranteed fallback: let the browser pick its own default container/codec.
    options.push({});
    return options;
}

function describeTrack(track) {
    let settings = null;
    try {
        const raw = typeof track.getSettings === 'function' ? track.getSettings() : {};
        settings = {
            width: raw.width,
            height: raw.height,
            frameRate: raw.frameRate,
            facingMode: raw.facingMode,
            aspectRatio: raw.aspectRatio
        };
    } catch (err) {
        settings = { error: err?.name || 'getSettings failed' };
    }
    return {
        kind: track.kind,
        label: track.label,
        readyState: track.readyState,
        enabled: track.enabled,
        muted: track.muted,
        settings
    };
}

function describeStream(stream) {
    if (!stream) return { present: false, active: false, tracks: [] };
    let tracks = [];
    try {
        tracks = stream.getTracks().map(describeTrack);
    } catch (err) {
        return { present: true, active: Boolean(stream.active), tracks, error: err?.name || 'getTracks failed' };
    }
    return { present: true, active: Boolean(stream.active), tracks };
}

function summarizeChunks(chunks) {
    let bytes = 0;
    const types = new Set();
    for (const chunk of chunks) {
        bytes += chunk.size;
        types.add(chunk.type || 'unknown');
    }
    return { count: chunks.length, bytes, types: [...types] };
}

function describeMimeSupport() {
    if (typeof MediaRecorder === 'undefined') {
        return { mediaRecorder: false, supported: {} };
    }
    const supported = {};
    for (const type of CANDIDATE_MIME_TYPES) {
        try {
            supported[type] = MediaRecorder.isTypeSupported(type);
        } catch (err) {
            supported[type] = `error:${err?.name || 'unknown'}`;
        }
    }
    return { mediaRecorder: true, supported };
}

function describeUserActivation() {
    const activation = typeof navigator !== 'undefined' ? navigator.userActivation : null;
    if (!activation) return null;
    return {
        isActive: activation.isActive,
        hasBeenActive: activation.hasBeenActive
    };
}

function formatDuration(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60);
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function friendlyCameraError(err) {
    switch (err?.name) {
        case 'NotAllowedError':
        case 'SecurityError':
            return 'Camera permission was denied. Allow camera access in your browser settings and try again.';
        case 'NotFoundError':
        case 'OverconstrainedError':
            return 'No usable camera was found on this device.';
        case 'NotReadableError':
            return 'The camera is already in use by another application.';
        default:
            return 'Unable to access the camera. Camera capture requires HTTPS or localhost.';
    }
}

export default function CameraCapture({ onVideoReady, onRecordingChange, showDiagnostics = false }) {
    const [phase, setPhase] = useState('idle');
    const [elapsedMs, setElapsedMs] = useState(0);
    const [message, setMessage] = useState(null);
    const [previewUrl, setPreviewUrl] = useState(null);
    const [diagnostics, setDiagnostics] = useState([]);
    const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
    const phaseRef = useRef(phase);
    phaseRef.current = phase;

    const videoRef = useRef(null);
    const streamRef = useRef(null);
    const recorderRef = useRef(null);
    const chunksRef = useRef([]);
    const timerRef = useRef(null);
    const autoStopRef = useRef(null);
    const startTimeoutRef = useRef(null);
    const diagnosticSeqRef = useRef(0);
    const diagnosticLogRef = useRef([]);
    const teardownRef = useRef(null);

    function diag(event, data = {}) {
        if (!DIAGNOSTICS_ENABLED) return;
        const seq = diagnosticSeqRef.current + 1;
        diagnosticSeqRef.current = seq;
        const entry = {
            seq,
            at: new Date().toISOString(),
            ms: Math.round(performance.now()),
            event,
            data
        };
        diagnosticLogRef.current.push(entry);
        try {
            console.log('[FreshScan recorder]', entry.at, event, data);
        } catch {
            // console may be unavailable in some embedded browsers
        }
        setDiagnostics(prev => {
            const next = [...prev, entry];
            return next.length > DIAG_LIMIT ? next.slice(-DIAG_LIMIT) : next;
        });
    }

    function notifyRecordingActive(active, source) {
        diag('recording-active', { active, source });
        onRecordingChange?.(active);
    }

    const stopStream = () => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
    };

    const clearTimers = () => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (autoStopRef.current) {
            clearTimeout(autoStopRef.current);
            autoStopRef.current = null;
        }
        if (startTimeoutRef.current) {
            clearTimeout(startTimeoutRef.current);
            startTimeoutRef.current = null;
        }
    };

    teardownRef.current = teardown;

    useEffect(() => {
        return () => teardownRef.current?.('effect-cleanup');
    }, []);

    useEffect(() => {
        const video = videoRef.current;
        const stream = streamRef.current;
        if (!video || !stream || video.srcObject === stream) return;
        video.srcObject = stream;
        video.play().catch(() => {});
        diag('camera-preview-attached', {
            source: 'phase-effect',
            phase,
            previewElementPresent: true,
            previewAttached: video.srcObject === stream
        });
    }, [phase]);

    function teardown(source = 'manual') {
        diag('teardown', {
            source,
            phase: phaseRef.current,
            recorderState: recorderRef.current?.state ?? null,
            chunkSummary: summarizeChunks(chunksRef.current)
        });
        notifyRecordingActive(false, `teardown:${source}`);
        clearTimers();
        abandonRecorder('teardown');
        chunksRef.current = [];
        stopStream();
        setPreviewUrl(prev => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
        });
    }

    function abandonRecorder(reason = 'unspecified') {
        if (startTimeoutRef.current) {
            clearTimeout(startTimeoutRef.current);
            startTimeoutRef.current = null;
        }
        const recorder = recorderRef.current;
        if (!recorder) {
            diag('abandon-recorder-skipped', {
                reason,
                recorderState: null,
                chunkSummary: summarizeChunks(chunksRef.current)
            });
            return;
        }
        diag('abandon-recorder', {
            reason,
            recorderState: recorder.state,
            mimeType: recorder.mimeType,
            chunkSummary: summarizeChunks(chunksRef.current),
            isCurrentRecorder: recorderRef.current === recorder
        });
        recorder.onstart = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        try {
            if (recorder.state !== 'inactive') recorder.stop();
        } catch {
            // recorder already stopped or unusable
        }
        recorderRef.current = null;
        chunksRef.current = [];
    }

    async function startCamera() {
        setMessage(null);
        setPhase('starting');
        if (!navigator.mediaDevices?.getUserMedia) {
            setMessage({ kind: 'error', text: 'Camera capture requires HTTPS or localhost.' });
            setPhase('idle');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: 'environment',
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                },
                audio: false
            });
            streamRef.current = stream;
            diag('camera-stream-acquired', {
                stream: describeStream(stream),
                previewElementPresent: Boolean(videoRef.current),
                previewAttached: Boolean(videoRef.current && videoRef.current.srcObject === stream)
            });
            stream.getTracks().forEach((track, trackIndex) => {
                for (const eventName of ['ended', 'mute', 'unmute']) {
                    track.addEventListener(eventName, () => {
                        diag(`stream-track-${eventName}`, {
                            trackIndex,
                            track: describeTrack(track),
                            stream: describeStream(stream)
                        });
                    });
                }
            });
            stream.addEventListener('inactive', () => {
                diag('stream-inactive', { stream: describeStream(stream) });
            });
            const previewVideo = videoRef.current;
            if (previewVideo) {
                previewVideo.srcObject = stream;
                await previewVideo.play().catch(() => {});
                diag('camera-preview-attached', {
                    source: 'stream-acquired',
                    previewElementPresent: true,
                    previewAttached: previewVideo.srcObject === stream
                });
            }
            setPhase('ready');
        } catch (err) {
            diag('camera-stream-error', {
                name: err?.name,
                message: err?.message,
                stream: describeStream(streamRef.current)
            });
            setMessage({ kind: 'error', text: friendlyCameraError(err) });
            setPhase('idle');
        }
    }

    function startRecording() {
        diag('start-recording-requested', {
            phase,
            mediaRecorderType: typeof MediaRecorder,
            userActivation: describeUserActivation(),
            stream: describeStream(streamRef.current),
            mimeSupport: describeMimeSupport(),
            previewAttached: Boolean(videoRef.current && videoRef.current.srcObject === streamRef.current)
        });
        if (typeof MediaRecorder === 'undefined') {
            diag('start-recording-blocked', { reason: 'MediaRecorder undefined' });
            setMessage({ kind: 'error', text: 'Video recording is not supported in this browser.' });
            return;
        }
        if (!streamRef.current) {
            diag('start-recording-blocked', { reason: 'camera stream missing' });
            setMessage({ kind: 'error', text: 'The camera stream is not active. Reopen the camera and try again.' });
            return;
        }
        setMessage(null);
        chunksRef.current = [];
        setElapsedMs(0);
        notifyRecordingActive(true, 'start-recording');
        setPhase('arming');
        attemptStart(buildRecorderOptions(), 0);
    }

    function attemptStart(options, index) {
        if (!streamRef.current) {
            diag('recorder-attempt-aborted', {
                index,
                requested: options[index] ?? null,
                reason: 'stream missing'
            });
            return;
        }

        if (index >= options.length) {
            diag('recorder-options-exhausted', { optionCount: options.length });
            failRecording('Recording could not start on this device. Close other apps that may be using the camera, then reopen the camera and try again.');
            return;
        }

        const requested = options[index];
        const attemptStartedAt = Date.now();
        diag('recorder-attempt-begin', {
            index,
            requested,
            optionCount: options.length,
            stream: describeStream(streamRef.current),
            userActivation: describeUserActivation()
        });

        let recorder;
        try {
            recorder = new MediaRecorder(streamRef.current, requested);
            diag('recorder-constructed', {
                index,
                requested,
                recorderState: recorder.state,
                mimeType: recorder.mimeType,
                videoBitsPerSecond: recorder.videoBitsPerSecond,
                audioBitsPerSecond: recorder.audioBitsPerSecond,
                elapsedMs: Date.now() - attemptStartedAt
            });
        } catch (err) {
            diag('recorder-constructor-error', {
                index,
                requested,
                name: err?.name,
                message: err?.message,
                elapsedMs: Date.now() - attemptStartedAt
            });
            attemptStart(options, index + 1);
            return;
        }
        recorderRef.current = recorder;

        let confirmed = false;
        let settled = false;
        chunksRef.current = [];

        recorder.ondataavailable = event => {
            if (event.data && event.data.size > 0) {
                chunksRef.current.push(event.data);
            }
            const chunkCount = chunksRef.current.length;
            const shouldLog =
                chunkCount <= 1 ||
                chunkCount % 10 === 0 ||
                !event.data ||
                event.data.size === 0;
            if (shouldLog) {
                diag('recorder-dataavailable', {
                    index,
                    requested,
                    chunkCount,
                    eventSize: event.data?.size ?? 0,
                    eventType: event.data?.type || '',
                    recorderState: recorder.state,
                    confirmed,
                    settled,
                    elapsedMs: Date.now() - attemptStartedAt,
                    chunkSummary: summarizeChunks(chunksRef.current)
                });
            }
        };

        recorder.onstart = () => {
            diag('recorder-onstart', {
                index,
                requested,
                recorderState: recorder.state,
                mimeType: recorder.mimeType,
                confirmed,
                settled,
                elapsedMs: Date.now() - attemptStartedAt,
                chunkSummary: summarizeChunks(chunksRef.current)
            });
            confirmed = true;
            settled = true;
            if (startTimeoutRef.current) {
                clearTimeout(startTimeoutRef.current);
                startTimeoutRef.current = null;
            }
            beginRecording();
        };

        recorder.onerror = event => {
            const err = event?.error;
            diag('recorder-onerror', {
                index,
                requested,
                errorName: err?.name,
                errorMessage: err?.message,
                recorderState: recorder.state,
                mimeType: recorder.mimeType,
                confirmed,
                settled,
                elapsedMs: Date.now() - attemptStartedAt,
                chunkSummary: summarizeChunks(chunksRef.current)
            });
            if (confirmed || settled) {
                failRecording(`Recording failed on this device${err?.name ? ` (${err.name})` : ''}${err?.message ? `: ${err.message}` : '.'}`);
                return;
            }
            // Encoder failed before recording began — abandon this format and try the next one.
            settled = true;
            abandonRecorder('onerror-before-start');
            attemptStart(options, index + 1);
        };

        recorder.onstop = () => {
            diag('recorder-onstop', {
                index,
                requested,
                recorderState: recorder.state,
                confirmed,
                settled,
                elapsedMs: Date.now() - attemptStartedAt,
                chunkSummary: summarizeChunks(chunksRef.current)
            });
            if (settled && !confirmed) return;
            finishRecording();
        };

        try {
            recorder.start(SLICE_MS);
            diag('recorder-start-returned', {
                index,
                requested,
                recorderState: recorder.state,
                mimeType: recorder.mimeType,
                timesliceMs: SLICE_MS,
                elapsedMs: Date.now() - attemptStartedAt
            });
        } catch (err) {
            diag('recorder-start-threw', {
                index,
                requested,
                name: err?.name,
                message: err?.message,
                recorderState: recorder.state,
                elapsedMs: Date.now() - attemptStartedAt
            });
            abandonRecorder('start-threw');
            attemptStart(options, index + 1);
            return;
        }

        startTimeoutRef.current = setTimeout(() => {
            diag('recorder-start-timeout', {
                index,
                requested,
                confirmed,
                settled,
                recorderState: recorder.state,
                mimeType: recorder.mimeType,
                elapsedMs: Date.now() - attemptStartedAt,
                timeoutMs: START_TIMEOUT_MS,
                isCurrentRecorder: recorderRef.current === recorder,
                chunkSummary: summarizeChunks(chunksRef.current)
            });
            startTimeoutRef.current = null;
            if (!settled) {
                settled = true;
                abandonRecorder('start-timeout');
                attemptStart(options, index + 1);
            }
        }, START_TIMEOUT_MS);
    }

    function beginRecording() {
        diag('recording-begin', {
            recorderState: recorderRef.current?.state ?? null,
            mimeType: recorderRef.current?.mimeType ?? null,
            stream: describeStream(streamRef.current),
            maxDurationMs: MAX_DURATION_MS
        });
        setElapsedMs(0);
        setPhase('recording');
        const startedAt = Date.now();
        timerRef.current = setInterval(() => {
            const elapsed = Date.now() - startedAt;
            setElapsedMs(elapsed);
            if (elapsed >= MAX_DURATION_MS && autoStopRef.current === null) {
                diag('auto-stop-scheduled', {
                    elapsedMs: elapsed,
                    chunkSummary: summarizeChunks(chunksRef.current)
                });
                autoStopRef.current = setTimeout(() => stopRecording(), 0);
            }
        }, 200);
        diag('recording-timer-started', {
            intervalMs: 200,
            timerActive: Boolean(timerRef.current),
            startedAt
        });
    }

    function finishRecording() {
        const recorder = recorderRef.current;
        const chunkSummary = summarizeChunks(chunksRef.current);
        diag('finish-recording-enter', {
            recorderState: recorder?.state ?? null,
            mimeType: recorder?.mimeType ?? null,
            chunkSummary,
            elapsedMs
        });
        clearTimers();
        notifyRecordingActive(false, 'finish-recording');
        const recordedType =
            (recorder && recorder.mimeType) ||
            (chunksRef.current[0] && chunksRef.current[0].type) ||
            'video/webm';
        const blob = new Blob(chunksRef.current, { type: recordedType });
        diag('final-blob-created', {
            size: blob.size,
            type: blob.type,
            recordedType,
            chunkSummary
        });
        chunksRef.current = [];
        recorderRef.current = null;
        stopStream();

        if (blob.size === 0) {
            diag('final-blob-empty', { recordedType, chunkSummary });
            setMessage({ kind: 'error', text: 'No video data was captured. The recording produced an empty clip on this device. Try a shorter clip or a different browser.' });
            setPhase('idle');
            return;
        }
        if (blob.size > MAX_SIZE_BYTES) {
            diag('final-blob-too-large', {
                size: blob.size,
                maxBytes: MAX_SIZE_BYTES,
                recordedType
            });
            setMessage({ kind: 'error', text: `Recording exceeded ${Math.round(MAX_SIZE_BYTES / (1024 * 1024))} MB. Please record a shorter clip.` });
            setPhase('idle');
            return;
        }
        const previewUrlObject = URL.createObjectURL(blob);
        diag('video-ready-payload', {
            blobSize: blob.size,
            blobType: blob.type,
            mimeType: recordedType,
            previewUrlCreated: Boolean(previewUrlObject)
        });
        setPreviewUrl(previewUrlObject);
        setPhase('recorded');
        onVideoReady({ blob, mimeType: recordedType });
    }

    function failRecording(text) {
        diag('fail-recording', {
            reason: text,
            recorderState: recorderRef.current?.state ?? null,
            mimeType: recorderRef.current?.mimeType ?? null,
            chunkSummary: summarizeChunks(chunksRef.current),
            stream: describeStream(streamRef.current)
        });
        clearTimers();
        abandonRecorder('fail-recording');
        stopStream();
        notifyRecordingActive(false, 'fail-recording');
        setMessage({ kind: 'error', text });
        setPhase('idle');
    }

    function stopRecording() {
        const recorder = recorderRef.current;
        diag('stop-recording-requested', {
            recorderState: recorder?.state ?? null,
            mimeType: recorder?.mimeType ?? null,
            elapsedMs,
            chunkSummary: summarizeChunks(chunksRef.current),
            timerActive: Boolean(timerRef.current),
            autoStopScheduled: Boolean(autoStopRef.current),
            startTimeoutActive: Boolean(startTimeoutRef.current)
        });
        clearTimers();
        if (recorder && recorder.state !== 'inactive') {
            try {
                recorder.stop();
            } catch {
                // recorder already stopped
            }
        }
    }

    function cancel() {
        teardown('cancel');
        setPhase('idle');
        setElapsedMs(0);
    }

    function retake() {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
        setElapsedMs(0);
        onVideoReady(null);
        startCamera();
    }

    function copyDiagnostics() {
        if (!DIAGNOSTICS_ENABLED) return;
        const text = diagnosticLogRef.current
            .map(entry => `${entry.at} #${entry.seq} ${entry.event} ${JSON.stringify(entry.data)}`)
            .join('\n');
        if (!navigator.clipboard?.writeText) {
            diag('diagnostics-copy-failed', { reason: 'clipboard unavailable' });
            return;
        }
        navigator.clipboard.writeText(text)
            .then(() => diag('diagnostics-copied', { entries: diagnosticLogRef.current.length }))
            .catch(err => diag('diagnostics-copy-failed', {
                name: err?.name,
                message: err?.message
            }));
    }

    return (
        <div className="camera-shell">
            <div className="camera-viewport">
                {(phase === 'ready' || phase === 'arming' || phase === 'recording') && (
                    <video ref={videoRef} muted playsInline />
                )}

                {phase === 'recorded' && previewUrl && (
                    <video src={previewUrl} controls playsInline className="contain" />
                )}

                {(phase === 'idle' || phase === 'starting') && (
                    <div className="camera-idle">
                        <div className="camera-idle-icon">
                            {phase === 'starting' ? <Loader2 className="spinner" /> : <Video />}
                        </div>
                        <h3>{phase === 'starting' ? 'Starting camera…' : 'Inspect with your camera'}</h3>
                        <p>Record up to {MAX_DURATION_MS / 1000} seconds while showing all sides of the item.</p>
                    </div>
                )}

                {phase === 'recording' && (
                    <div className="rec-badge" aria-live="polite">
                        <span className="rec-dot" aria-hidden="true" />
                        REC <span className="mono">{formatDuration(elapsedMs)} / {formatDuration(MAX_DURATION_MS)}</span>
                    </div>
                )}

                {phase === 'arming' && (
                    <div className="camera-idle" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,24,21,0.45)' }}>
                        <div className="camera-idle-icon"><Loader2 className="spinner" /></div>
                        <h3>Starting recording…</h3>
                    </div>
                )}
            </div>

            <div className="camera-controls">
                {phase === 'idle' && (
                    <button type="button" className="btn btn-primary" onClick={startCamera}>
                        <Camera size={18} /> Open Camera
                    </button>
                )}
                <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
                    <Video size={18} /> Upload Video
                    <input
                        type="file"
                        accept="video/*"
                        aria-label="Upload inspection video"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const type = file.type || 'video/webm';
                            const preview = URL.createObjectURL(file);
                            setPreviewUrl(preview);
                            setPhase('recorded');
                            onVideoReady({ blob: file, mimeType: type });
                            e.target.value = '';
                        }}
                    />
                </label>

                {phase === 'ready' && (
                    <>
                        <button type="button" className="btn btn-primary" onClick={startRecording}>
                            <Video size={18} /> Start Recording
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={cancel}>
                            <X size={18} /> Cancel
                        </button>
                    </>
                )}

                {phase === 'arming' && (
                    <>
                        <button type="button" className="btn btn-primary" disabled>
                            <Loader2 size={18} className="spinner" /> Starting…
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={cancel}>
                            <X size={18} /> Cancel
                        </button>
                    </>
                )}

                {phase === 'recording' && (
                    <>
                        <button type="button" className="btn btn-primary" onClick={stopRecording}>
                            <Square size={18} /> Stop
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={cancel}>
                            <X size={18} /> Cancel
                        </button>
                    </>
                )}

                {phase === 'recorded' && (
                    <>
                        <button type="button" className="btn btn-primary" onClick={retake}>
                            <RotateCcw size={18} /> Retake
                        </button>
                        <button type="button" className="btn btn-secondary" onClick={cancel}>
                            <X size={18} /> Discard
                        </button>
                    </>
                )}
            </div>

            {phase === 'recording' && elapsedMs > MAX_DURATION_MS - 4000 && (
                <p className="camera-hint">Finishing soon — recording stops automatically.</p>
            )}

            {message && (
                <div className="feedback feedback-error" style={{ marginTop: 16 }} role="alert">
                    <AlertCircle size={18} />
                    <span>{message.text}</span>
                </div>
            )}

            {DIAGNOSTICS_ENABLED && showDiagnostics && diagnostics.length > 0 && (
                <div style={{
                    position: 'fixed',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    zIndex: 9999,
                    background: '#050708',
                    borderTop: '2px solid #7df9d6',
                    color: '#e5e7eb',
                    boxShadow: '0 -8px 24px rgba(0,0,0,0.6)'
                }}>
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '6px 10px',
                        background: '#12171b'
                    }}>
                        <strong style={{ fontSize: '12px', color: '#7df9d6' }}>
                            Recorder diagnostics ({diagnostics.length}/{DIAG_LIMIT})
                        </strong>
                        <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                                type="button"
                                onClick={copyDiagnostics}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', fontSize: '11px', background: '#7df9d6', color: '#04110d', border: 'none', borderRadius: 8, cursor: 'pointer' }}
                            >
                                Copy
                            </button>
                            <button
                                type="button"
                                onClick={() => setDiagnosticsOpen(open => !open)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', fontSize: '11px', background: '#1f282d', color: '#f5f7f8', border: 'none', borderRadius: 8, cursor: 'pointer' }}
                            >
                                {diagnosticsOpen ? 'Hide' : 'Show'}
                            </button>
                        </div>
                    </div>
                    {diagnosticsOpen && (
                        <div style={{
                            maxHeight: '30vh',
                            overflowY: 'auto',
                            padding: '8px 10px',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                            fontSize: '10px',
                            lineHeight: 1.35,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word'
                        }}>
                            {diagnostics.map(entry => (
                                <div key={entry.seq} style={{ padding: '4px 0', borderBottom: '1px solid rgba(125,249,214,0.12)' }}>
                                    <div style={{ color: '#7df9d6' }}>
                                        {entry.at.slice(11, 23)} #{entry.seq} +{entry.ms}ms {entry.event}
                                    </div>
                                    <div style={{ color: '#c7d3d9' }}>{JSON.stringify(entry.data)}</div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}


