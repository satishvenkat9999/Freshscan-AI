const { AREA_PRIORITY, normalizeUnseen } = require('./areas');

const AREA_NAMES = {
    top: 'the TOP of the item',
    stem: 'the STEM area',
    sides: 'the SIDES of the item',
    back: 'the BACK of the item',
    bottom: 'the BOTTOM of the item',
    skin: 'the SKIN surface',
    flesh: 'the FLESH / cut surface'
};

const ASSESSMENT_FALLBACKS = { LIMITED: 30, ADEQUATE: 65, THOROUGH: 90 };
const ASSESSMENT_ORDER = { LIMITED: 0, ADEQUATE: 1, THOROUGH: 2 };
const DEFAULT_CAP = 5;

function segmentUnseenKeys(segment) {
    const areas = segment && segment.reasoning && segment.reasoning.unseen_areas;
    if (!Array.isArray(areas)) return null;
    const { keys } = normalizeUnseen(areas);
    return keys;
}

function readableSegments(segments) {
    if (!Array.isArray(segments)) return [];
    return segments.filter(s => s && typeof s === 'object');
}

function remainingAreas(segments) {
    const usable = readableSegments(segments).filter(s => segmentUnseenKeys(s) !== null);
    if (usable.length === 0) return { keys: [], raw: [] };

    let keys = segmentUnseenKeys(usable[0]) || [];
    for (let i = 1; i < usable.length; i++) {
        const next = segmentUnseenKeys(usable[i]) || [];
        keys = keys.filter(k => next.includes(k));
    }
    keys = AREA_PRIORITY.filter(k => keys.includes(k));

    const raw = [];
    for (const key of keys) {
        for (let i = usable.length - 1; i >= 0; i--) {
            const normalized = normalizeUnseen(usable[i].reasoning.unseen_areas);
            const idx = normalized.keys.indexOf(key);
            if (idx >= 0) {
                raw.push(normalized.raw[idx] || key);
                break;
            }
        }
    }
    return { keys, raw };
}

function mergedCoverage(segments) {
    const segs = readableSegments(segments);
    const remaining = remainingAreas(segs);
    const seen = AREA_PRIORITY.filter(k => !remaining.keys.includes(k));

    let best = 'LIMITED';
    let score = 0;
    for (const s of segs) {
        const assessment = String(s.coverage_assessment || '').toUpperCase();
        if ((ASSESSMENT_ORDER[assessment] ?? -1) > ASSESSMENT_ORDER[best]) best = assessment;

        let rawScore = Number(s.reasoning && s.reasoning.coverage_score);
        if (!Number.isFinite(rawScore)) {
            rawScore = ASSESSMENT_FALLBACKS[s.coverage_assessment] ?? 0;
        }
        if (rawScore > score) score = rawScore;
    }

    return {
        assessment: best,
        score: Math.max(0, Math.min(100, Math.round(score))),
        seen,
        remaining_keys: remaining.keys,
        remaining_raw: remaining.raw
    };
}

function instructionArea(key) {
    return { action: 'INSTRUCT_AREA', area: key, text: `Now show ${AREA_NAMES[key] || key} — rotate it smoothly and capture another view.` };
}

function instructionVariation() {
    return { action: 'INSTRUCT_VARIATION', area: null, text: 'That view was already covered. Show a DIFFERENT side of the item in the next clip.' };
}

function instructionSingleItem(labels) {
    return {
        action: 'INSTRUCT_SINGLE_ITEM',
        area: null,
        text: `The frames appear to show more than one item${labels.length > 1 ? ` (${labels.join(' vs ')})` : ''}. Record a new clip with ONLY one item centred in view.`
    };
}

function instructionCloser() {
    return { action: 'INSTRUCT_CLOSER', area: null, text: 'The produce did not clearly fill the frame. Move closer and record another view.' };
}

function instructionSlowHold() {
    return { action: 'INSTRUCT_SLOW_HOLD', area: null, text: 'Frames gave conflicting freshness signals. Rotate slowly and hold still about 2 seconds per side in the next clip.' };
}

function instructionFinish() {
    return { action: 'FINISH', area: null, text: 'You may finish this inspection now.' };
}

function decideInstruction(segments, cap = DEFAULT_CAP) {
    const segs = readableSegments(segments);
    if (segs.length === 0) {
        return { action: 'INSTRUCT_OPEN', area: null, text: 'Record a slow clip of the item first.' };
    }
    if (segs.length >= cap) {
        return { action: 'FINISH', area: null, text: `Segment limit reached (${cap}). Finish the inspection or start over.` };
    }

    const latest = segs[segs.length - 1];

    const itemFails = segs.some(s => s.same_item_across_frames === false);
    const itemLabels = [...new Set(segs.map(s => String((s && s.item) || '').toLowerCase().trim()).filter(Boolean))];
    if (itemFails || itemLabels.length > 1) {
        return instructionSingleItem(itemLabels);
    }

    const selected = Number(latest.frames_selected) || 0;
    const usable = Number(latest.reasoning && latest.reasoning.usable_frames) || 0;
    if (selected > 0 && usable / selected < 0.5) {
        return instructionCloser();
    }

    const agreement = Number(latest.reasoning && latest.reasoning.agreement_rate);
    const conflicts = Number(latest.reasoning && latest.reasoning.conflict_count) || 0;
    if ((Number.isFinite(agreement) && agreement < 80) || conflicts > 0) {
        return instructionSlowHold();
    }

    const remaining = remainingAreas(segs);
    if (segs.length >= 2) {
        const prevRemaining = remainingAreas(segs.slice(0, -1)).keys;
        const curRemaining = remaining.keys;
        if (prevRemaining.length > 0 && curRemaining.length === prevRemaining.length) {
            return instructionVariation();
        }
    }

    if (remaining.keys.length > 0) {
        return instructionArea(remaining.keys[0]);
    }

    return instructionFinish();
}

function canStop(segments, cap = DEFAULT_CAP, merged = null) {
    const segs = readableSegments(segments);
    if (segs.length === 0) return { can_stop: false, reason: null };
    if (segs.length >= cap) return { can_stop: true, reason: `Segment limit reached (${cap}). Review the results or start over.` };

    const action = decideInstruction(segs, cap).action;
    if (action === 'FINISH') {
        const coverage = merged || mergedCoverage(segs);
        const reason = coverage.remaining_keys.length === 0
            ? 'No further areas are missing per the analysis. Finish, or record one more view to double-check.'
            : 'Guidance has no further step. Finish the inspection or start over.';
        return { can_stop: true, reason };
    }
    return { can_stop: false, reason: null };
}

function buildGuide(segments, cap = DEFAULT_CAP) {
    const segs = readableSegments(segments);
    const coverage = mergedCoverage(segs);
    const instruction = decideInstruction(segs, cap);
    const stop = canStop(segs, cap, coverage);
    return {
        segment_count: segs.length,
        instruction,
        coverage,
        can_stop: stop.can_stop,
        stop_reason: stop.reason
    };
}

module.exports = {
    DEFAULT_CAP,
    remainingAreas,
    mergedCoverage,
    decideInstruction,
    canStop,
    buildGuide,
    normalizeUnseen
};