require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');

const MODEL_ID = process.env.GEMINI_MODEL && process.env.GEMINI_MODEL.trim() || 'gemini-flash-lite-latest';
const REQUEST_TIMEOUT_MS = 45000;
const FRAMES_TIMEOUT_MS = 120000;
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 2000;

const ANALYSIS_SCHEMA = {
    type: 'OBJECT',
    properties: {
        item: { type: 'STRING' },
        primary_target: { type: 'STRING' },
        status: { type: 'STRING', enum: ['FRESH', 'BORDERLINE', 'ROTTEN'] },
        confidence: { type: 'NUMBER' },
        indicators: { type: 'ARRAY', items: { type: 'STRING' } },
        shelf_life: { type: 'STRING' },
        storage_tip: { type: 'STRING' },
        occluding_objects: { type: 'ARRAY', items: { type: 'STRING' } },
        hand_occluded: { type: 'BOOLEAN' },
        background_distracting: { type: 'BOOLEAN' },
        visibility_notes: { type: 'STRING' }
    },
    required: ['item', 'status', 'confidence', 'indicators', 'shelf_life', 'storage_tip']
};

const PROMPT = `You are a fruit and vegetable freshness expert performing target-focused inspection.
Identify the PRIMARY fruit or vegetable being inspected (the target). Focus ONLY on that target.
Assess freshness using visible evidence from the fruit/vegetable itself.
Explicitly IGNORE hands, fingers, nails, skin, sleeves, tables, countertops, packaging, and unrelated background objects as freshness evidence. Do not mistake the user's hand or background for the produce.
Distinguish actual visible defects (bruises, mold, soft spots, shriveling) from shadows, reflections, and background colors.
If the hand hides part of the fruit, distinguish visible surfaces from hand-occluded surfaces. Do not claim hidden surfaces were inspected.
If the fruit is too small, blurry, poorly lit, or substantially obscured, lower confidence and only conclude when sufficient visible evidence exists. Do not label a fruit rotten solely because the hand or background looks unusual. Do not label a fruit fresh without sufficient visible evidence.
If visibility is limited, be explicit but concise in visibility_notes. If hands/occluding objects are present, note them in occluding_objects and set hand_occluded accordingly.
Reply with the structured data requested.`;

function getApiKey() {
    const key = process.env.GEMINI_API_KEY;
    return typeof key === 'string' && key.trim().length > 0 ? key.trim() : null;
}

function isConfigured() {
    return getApiKey() !== null;
}

let cachedClient = null;

function getClient() {
    if (!cachedClient) {
        cachedClient = new GoogleGenAI({
            apiKey: getApiKey(),
            vertexai: false
        });
    }
    return cachedClient;
}

class AnalysisError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

function withTimeout(promise, ms) {
    return Promise.race([
        promise,
        new Promise((_, reject) =>
            setTimeout(() => reject(new AnalysisError('UPSTREAM_TIMEOUT', 'AI service timed out')), ms)
        )
    ]);
}

function stripFences(text) {
    return String(text || '')
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();
}

function validateResult(parsed) {
    if (!parsed || typeof parsed !== 'object') {
        throw new AnalysisError('INVALID_RESPONSE', 'Model returned non-object output');
    }
    const { item, primary_target, status, confidence, indicators, shelf_life, storage_tip,
        occluding_objects, hand_occluded, background_distracting, visibility_notes } = parsed;
    if (typeof item !== 'string' || item.length === 0) {
        throw new AnalysisError('INVALID_RESPONSE', 'Missing item');
    }
    if (!['FRESH', 'BORDERLINE', 'ROTTEN'].includes(String(status).toUpperCase())) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid status value');
    }
    const conf = Number(confidence);
    if (!Number.isFinite(conf) || conf < 0 || conf > 100) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid confidence value');
    }
    if (!Array.isArray(indicators) || indicators.some(i => typeof i !== 'string')) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid indicators');
    }
    const result = {
        item,
        status: String(status).toUpperCase(),
        confidence: Math.round(conf),
        indicators,
        shelf_life: String(shelf_life),
        storage_tip: String(storage_tip)
    };
    if (typeof primary_target === 'string' && primary_target.trim()) {
        result.primary_target = primary_target.trim();
    }
    if (Array.isArray(occluding_objects)) {
        result.occluding_objects = occluding_objects.filter(o => typeof o === 'string' && o.trim());
    }
    if (typeof hand_occluded === 'boolean') {
        result.hand_occluded = hand_occluded;
    }
    if (typeof background_distracting === 'boolean') {
        result.background_distracting = background_distracting;
    }
    if (typeof visibility_notes === 'string' && visibility_notes.trim()) {
        result.visibility_notes = visibility_notes.trim();
    }
    return result;
}

async function requestAnalysis(imageBuffer, mimeType) {    try {
        return await withTimeout(getClient().models.generateContent({
            model: MODEL_ID,
            contents: [{
                role: 'user',
                parts: [
                    { text: PROMPT },
                    { inlineData: { data: imageBuffer.toString('base64'), mimeType } }
                ]
            }],
            config: {
                responseMimeType: 'application/json',
                responseSchema: ANALYSIS_SCHEMA
            }
        }), REQUEST_TIMEOUT_MS);
    } catch (err) {
        if (err instanceof AnalysisError) throw err;
        throw new AnalysisError('UPSTREAM_ERROR', 'AI service request failed');
    }
}

async function analyzeImage(imageBuffer, mimeType) {
    if (!isConfigured()) {
        throw new AnalysisError('NOT_CONFIGURED', 'Gemini API key is not configured');
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const response = await requestAnalysis(imageBuffer, mimeType);
            return validateResult(JSON.parse(stripFences(response.text)));
        } catch (err) {
            const retryable = err instanceof AnalysisError &&
                (err.code === 'UPSTREAM_ERROR' || err.code === 'UPSTREAM_TIMEOUT');
            if (retryable && attempt < MAX_ATTEMPTS) {
                await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
                continue;
            }
            if (!(err instanceof AnalysisError)) {
                throw new AnalysisError('INVALID_RESPONSE', 'Model output failed validation');
            }
            throw err;
        }
    }
}

const FRAMES_ANALYSIS_SCHEMA = {
    type: 'OBJECT',
    properties: {
        item: { type: 'STRING' },
        primary_target: { type: 'STRING' },
        status: { type: 'STRING', enum: ['FRESH', 'BORDERLINE', 'ROTTEN'] },
        confidence: { type: 'NUMBER' },
        indicators: { type: 'ARRAY', items: { type: 'STRING' } },
        shelf_life: { type: 'STRING' },
        storage_tip: { type: 'STRING' },
        frames_analyzed: { type: 'NUMBER' },
        same_item_across_frames: { type: 'BOOLEAN' },
        coverage_assessment: { type: 'STRING', enum: ['LIMITED', 'ADEQUATE', 'THOROUGH'] },
        unseen_areas: { type: 'ARRAY', items: { type: 'STRING' } },
        occluding_objects: { type: 'ARRAY', items: { type: 'STRING' } },
        hand_occluded: { type: 'BOOLEAN' },
        background_distracting: { type: 'BOOLEAN' },
        visibility_notes: { type: 'STRING' },
        frame_observations: {
            type: 'ARRAY',
            items: {
                type: 'OBJECT',
                properties: {
                    frame_number: { type: 'NUMBER' },
                    item_visible: { type: 'BOOLEAN' },
                    condition: { type: 'STRING', enum: ['FRESH', 'BORDERLINE', 'ROTTEN', 'UNCERTAIN'] },
                    notes: { type: 'STRING' },
                    problem_areas: { type: 'ARRAY', items: { type: 'STRING' } },
                    hand_occluded: { type: 'BOOLEAN' },
                    occluding_objects: { type: 'ARRAY', items: { type: 'STRING' } }
                },
                required: ['frame_number', 'item_visible', 'condition', 'notes']
            }
        }
    },
    required: [
        'item', 'status', 'confidence', 'indicators', 'shelf_life', 'storage_tip',
        'frames_analyzed', 'same_item_across_frames', 'coverage_assessment',
        'unseen_areas', 'frame_observations'
    ]
};

const FRAMES_PROMPT = `You are a fruit and vegetable freshness expert performing target-focused multi-frame inspection.
Identify the PRIMARY fruit or vegetable being inspected (the target). The user may slowly rotate a single item in hand; analyze ALL frames together as inspection of that single target only.
Focus ONLY on the target fruit/vegetable. Explicitly IGNORE hands, fingers, nails, skin, sleeves, tables, countertops, packaging, and unrelated background objects as freshness evidence. Do not mistake hands or background for the produce.
Distinguish actual visible defects from shadows, reflections, and background colors.
Base the verdict on total visual evidence across frames of the target, not any single frame.
Determine whether all frames genuinely show the same single target item (set same_item_across_frames accordingly if scene changes or different items appear).
Judge how well the frames cover the target's surfaces (coverage_assessment: LIMITED, ADEQUATE, or THOROUGH). List surfaces/areas you could NOT see due to rotation as unseen_areas (e.g. "bottom of item"). If a surface is hidden by the hand/fingers, record it as hand-occluded in observations/notes - distinguish hand-occluded from otherwise unseen due to rotation.
If a frame is dominated by hand/background or the target is too small/blurry/poorly lit/substantially obscured, set item_visible appropriately and condition UNCERTAIN; do not guess.
Never claim hidden surfaces were inspected. If insufficient visible evidence exists across usable frames, lower confidence. Do not label rotten solely because hand/background looks unusual; do not label fresh without sufficient visible evidence.
Provide one observation per frame in frame_observations, numbered 1..N in order provided. For each, record what is actually visible in that frame. If item not clearly visible, set item_visible false and condition UNCERTAIN. Note hand_occluded/occluding_objects if present.
Report frames_analyzed as the number of usable frames you actually considered.
Reply with the structured data requested.`;

function validateFramesResult(parsed, expectedFrameCount) {
    if (!parsed || typeof parsed !== 'object') {
        throw new AnalysisError('INVALID_RESPONSE', 'Model returned non-object output');
    }
    const {
        item, primary_target, status, confidence, indicators, shelf_life, storage_tip,
        frames_analyzed, same_item_across_frames, coverage_assessment,
        unseen_areas, occluding_objects, hand_occluded, background_distracting, visibility_notes,
        frame_observations
    } = parsed;
    if (typeof item !== 'string' || item.length === 0) {
        throw new AnalysisError('INVALID_RESPONSE', 'Missing item');
    }
    if (!['FRESH', 'BORDERLINE', 'ROTTEN'].includes(String(status).toUpperCase())) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid status value');
    }
    const conf = Number(confidence);
    if (!Number.isFinite(conf) || conf < 0 || conf > 100) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid confidence value');
    }
    if (!Array.isArray(indicators) || indicators.some(i => typeof i !== 'string')) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid indicators');
    }
    const coverage = String(coverage_assessment).toUpperCase();
    if (!['LIMITED', 'ADEQUATE', 'THOROUGH'].includes(coverage)) {
        throw new AnalysisError('INVALID_RESPONSE', 'Invalid coverage assessment');
    }

    const validConditions = ['FRESH', 'BORDERLINE', 'ROTTEN', 'UNCERTAIN'];
    const observations = Array.isArray(frame_observations)
        ? frame_observations
            .filter(o => o && typeof o === 'object')
            .map((o, idx) => {
                const obs = {
                    frame_number: Number.isFinite(Number(o.frame_number)) ? Number(o.frame_number) : idx + 1,
                    item_visible: o.item_visible !== false,
                    condition: validConditions.includes(String(o.condition).toUpperCase())
                        ? String(o.condition).toUpperCase()
                        : 'UNCERTAIN',
                    notes: String(o.notes || ''),
                    problem_areas: Array.isArray(o.problem_areas)
                        ? o.problem_areas.filter(a => typeof a === 'string')
                        : []
                };
                if (typeof o.hand_occluded === 'boolean') {
                    obs.hand_occluded = o.hand_occluded;
                }
                if (Array.isArray(o.occluding_objects)) {
                    obs.occluding_objects = o.occluding_objects.filter(a => typeof a === 'string' && a.trim());
                }
                return obs;
            })
            .filter(o => o.frame_number >= 1 && o.frame_number <= expectedFrameCount + 10)
        : [];

    const result = {
        item,
        status: String(status).toUpperCase(),
        confidence: Math.round(conf),
        indicators,
        shelf_life: String(shelf_life),
        storage_tip: String(storage_tip),
        frames_analyzed: Math.min(Math.max(Number(frames_analyzed) || 0, 0), expectedFrameCount),
        same_item_across_frames: Boolean(same_item_across_frames),
        coverage_assessment: coverage,
        unseen_areas: Array.isArray(unseen_areas)
            ? unseen_areas.filter(a => typeof a === 'string' && a.trim().length > 0)
            : [],
        frame_observations: observations
    };
    if (typeof primary_target === 'string' && primary_target.trim()) {
        result.primary_target = primary_target.trim();
    }
    if (Array.isArray(occluding_objects)) {
        result.occluding_objects = occluding_objects.filter(o => typeof o === 'string' && o.trim());
    }
    if (typeof hand_occluded === 'boolean') {
        result.hand_occluded = hand_occluded;
    }
    if (typeof background_distracting === 'boolean') {
        result.background_distracting = background_distracting;
    }
    if (typeof visibility_notes === 'string' && visibility_notes.trim()) {
        result.visibility_notes = visibility_notes.trim();
    }
    return result;
}

async function analyzeFrames(frames) {
    if (!isConfigured()) {
        throw new AnalysisError('NOT_CONFIGURED', 'Gemini API key is not configured');
    }
    if (!Array.isArray(frames) || frames.length < 2) {
        throw new AnalysisError('INSUFFICIENT_FRAMES', 'At least two distinct frames are required');
    }

    const parts = [{ text: `${FRAMES_PROMPT}\nNumber of frames provided: ${frames.length}` }];
    for (const frame of frames) {
        parts.push({
            inlineData: {
                data: frame.buffer.toString('base64'),
                mimeType: frame.mimeType
            }
        });
    }

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        let rawOutput = '';
        try {
            const response = await withTimeout(getClient().models.generateContent({
                model: MODEL_ID,
                contents: [{ role: 'user', parts }],
                config: {
                    responseMimeType: 'application/json',
                    responseSchema: FRAMES_ANALYSIS_SCHEMA
                }
            }), FRAMES_TIMEOUT_MS);
            rawOutput = stripFences(response.text);
            return validateFramesResult(JSON.parse(rawOutput), frames.length);
        } catch (err) {
            if (!(err instanceof AnalysisError) && rawOutput) {
                console.error(`[gemini] frame analysis output rejected. Raw snippet: ${rawOutput.slice(0, 600)}`);
            }
            const retryable = err instanceof AnalysisError &&
                (err.code === 'UPSTREAM_ERROR' || err.code === 'UPSTREAM_TIMEOUT');
            if (retryable && attempt < MAX_ATTEMPTS) {
                await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
                continue;
            }
            if (!(err instanceof AnalysisError)) {
                throw new AnalysisError('INVALID_RESPONSE', 'Model output failed validation');
            }
            throw err;
        }
    }
}

module.exports = { isConfigured, analyzeImage, analyzeFrames, AnalysisError, validateResult, validateFramesResult };
