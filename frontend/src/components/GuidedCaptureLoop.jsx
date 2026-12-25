import React from 'react';
import {
    Camera, CheckCircle2, Loader2, RotateCcw, Target, Timer,
    RefreshCw, AlertTriangle, Flag, ZoomIn, ListChecks
} from 'lucide-react';

const ACTION_ICON = {
    INSTRUCT_OPEN: Camera,
    INSTRUCT_SINGLE_ITEM: AlertTriangle,
    INSTRUCT_CLOSER: ZoomIn,
    INSTRUCT_SLOW_HOLD: Timer,
    INSTRUCT_AREA: Target,
    INSTRUCT_VARIATION: RefreshCw,
    FINISH: Flag
};

function statusClass(status) {
    switch (status?.toUpperCase()) {
        case 'FRESH': return 'fresh';
        case 'BORDERLINE': return 'borderline';
        case 'ROTTEN': return 'rotten';
        default: return '';
    }
}

export default function GuidedCaptureLoop({ segments, guide, cap, uploading, uploadProgress, onFinish, onRestart, finished }) {
    const action = guide?.instruction?.action || null;
    const Icon = ACTION_ICON[action] || Camera;
    const remaining = guide?.coverage?.remaining_raw || [];
    const seen = guide?.coverage?.seen || [];
    const nextSegment = segments.length + 1;

    return (
        <div className="guided">
            <div className="guided-head">
                <p className="guided-title"><ListChecks /> Guided Capture</p>
                <div className="guided-segments">
                    {segments.map((seg, idx) => (
                        <span key={idx} className={`guided-seg ${statusClass(seg.status)}`}>
                            <CheckCircle2 /> S{idx + 1} • {seg.status}
                        </span>
                    ))}
                    {!finished && (
                        <span className="guided-seg">S{nextSegment} / {cap}</span>
                    )}
                </div>
            </div>

            <div className="guided-instruction">
                <div className="guided-instruction-icon"><Icon /></div>
                <p>
                    {finished
                        ? 'Inspection complete.'
                        : (guide?.instruction?.text || (uploading
                            ? 'Analyzing your clip… hold the item steady.'
                            : (segments.length === 0
                                ? 'Record a slow clip of the item from its first side, then follow the guidance for the remaining views.'
                                : 'Guidance is unavailable right now. Record another view or finish the inspection.')))}
                </p>
            </div>

            {!finished && guide && (action === 'INSTRUCT_AREA' || action === 'INSTRUCT_VARIATION') && (
                <div className="guided-meta">
                    {remaining.length > 0 && (
                        <>
                            <span className="guided-meta-label">Areas still missing:</span>
                            {remaining.map((area, idx) => (
                                <span key={idx} className="guided-area">{area}</span>
                            ))}
                        </>
                    )}
                    {seen.length > 0 && (
                        <span className="guided-coverage">• covered: {seen.join(', ')}</span>
                    )}
                    {guide.coverage?.score != null && (
                        <span className="guided-coverage">• coverage {guide.coverage.assessment} ({guide.coverage.score})</span>
                    )}
                </div>
            )}

            {!finished && guide?.can_stop && (
                <div className="guided-ok">
                    <CheckCircle2 />
                    <span>{guide.stop_reason || 'Enough surface coverage collected — you can finish the inspection.'}</span>
                </div>
            )}

            {uploading && (
                <div className="guided-progress">
                    <Loader2 size={16} className="spinner" style={{ color: 'var(--brand)', flexShrink: 0 }} />
                    <div className="progress-track"><div className="progress-fill" style={{ width: `${uploadProgress}%` }} /></div>
                    <span className="progress-text">{uploadProgress}%</span>
                </div>
            )}

            <div className="guided-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={onFinish} disabled={finished}>
                    <Flag size={16} /> {finished ? 'Finished' : 'Finish inspection'}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onRestart}>
                    <RotateCcw size={16} /> Restart
                </button>
            </div>
        </div>
    );
}
