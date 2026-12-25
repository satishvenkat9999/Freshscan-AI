const CONFLICT_RATE_THRESHOLD = 0.34;
const MIN_USABLE_FRAME_RATIO = 0.5;

const COVERAGE_ADJUSTMENTS = { LIMITED: -15, ADEQUATE: 0, THOROUGH: 5 };
const CONSISTENCY_PENALTY = 20;
const OCCLUSION_PENALTY_PER_FRAME = 8;
const MIN_FRAMES_FOR_FULL_EVIDENCE = 4;
const EVIDENCE_WEIGHT = 0.65;
const MODEL_CONFIDENCE_WEIGHT = 0.35;
const DOWNGRADE_THRESHOLD = 55;

function aggregateInspection(modelResult, framesSelected) {
    const observations = Array.isArray(modelResult.frame_observations)
        ? modelResult.frame_observations
        : [];

    const usable = observations.filter(o => o.item_visible);
    const occluded = observations.filter(o => !o.item_visible);
    const finalStatus = modelResult.status;
    const conflictRate = usable.length > 0
        ? usable.filter(o => o.condition === 'UNCERTAIN').length * 0.5 / usable.length +
          usable.filter(o => o.condition !== 'UNCERTAIN' && o.condition !== finalStatus).length / usable.length
        : 1;

    const conflicts = [];
    for (const o of usable) {
        if (o.condition !== 'UNCERTAIN' && o.condition !== finalStatus) {
            conflicts.push({
                frame: o.frame_number,
                text: `Frame ${o.frame_number} reads ${o.condition} while the verdict is ${finalStatus}${o.notes ? ` (${o.notes})` : ''}`
            });
        }
    }
    for (const o of occluded) {
        conflicts.push({
            frame: o.frame_number,
            text: `Frame ${o.frame_number} did not clearly show the item and was excluded from evidence`
        });
    }

    const completeness = framesSelected > 0 ? usable.length / framesSelected : 0;
    const agreement = usable.length > 0
        ? (usable.filter(o => o.condition === finalStatus).length + usable.filter(o => o.condition === 'UNCERTAIN').length * 0.5) / usable.length
        : 0;

    const evidenceStrength = agreement
        * completeness
        * Math.min(1, usable.length / MIN_FRAMES_FOR_FULL_EVIDENCE);
    const modelConfidenceNormalized = Math.max(0, Math.min(1, modelResult.confidence / 100));

    let adjusted = 100 * (
        EVIDENCE_WEIGHT * evidenceStrength
        + MODEL_CONFIDENCE_WEIGHT * modelConfidenceNormalized
    );

    const adjustments = [];
    const apply = (delta, reason) => {
        adjusted += delta;
        adjustments.push({ delta: Math.round(delta), reason });
    };

    apply(EVIDENCE_WEIGHT * (agreement - 0.85) * 60, `Cross-frame agreement ${(agreement * 100).toFixed(0)}%`);
    if (!modelResult.same_item_across_frames) apply(-CONSISTENCY_PENALTY, 'Frames do not all show the same item');
    apply(COVERAGE_ADJUSTMENTS[modelResult.coverage_assessment] || 0, `Coverage rated ${modelResult.coverage_assessment}`);
    if (completeness < 1) apply(-(1 - completeness) * 15, `Only ${usable.length} of ${framesSelected} frames yielded usable evidence`);
    apply(-Math.min(occluded.length * OCCLUSION_PENALTY_PER_FRAME, 24), `${occluded.length} frame(s) had the item obscured`);
    if (usable.length === 0) apply(-25, 'No frame contained readable evidence of the item');

    adjusted = Math.max(0, Math.min(100, Math.round(adjusted)));

    const rescanReasons = [];
    if (modelResult.coverage_assessment === 'LIMITED') {
        rescanReasons.push('Only a limited part of the item was visible.');
    }
    if (!modelResult.same_item_across_frames) {
        rescanReasons.push('The frames appear to show different items or scenes.');
    }
    if (conflictRate > CONFLICT_RATE_THRESHOLD) {
        rescanReasons.push('Frames gave conflicting freshness signals.');
    }
    if (completeness < MIN_USABLE_FRAME_RATIO || usable.length === 0) {
        rescanReasons.push('Too few frames clearly showed the item.');
    }

    let verdictStatus = finalStatus;
    let statusAdjusted = false;
    if (rescanReasons.length > 0 && finalStatus !== 'BORDERLINE' && adjusted < DOWNGRADE_THRESHOLD) {
        verdictStatus = 'BORDERLINE';
        statusAdjusted = true;
        adjustments.push({ delta: 0, reason: 'Verdict downgraded to BORDERLINE pending better inspection' });
    }

    return {
        ...modelResult,
        confidence: adjusted,
        model_confidence: modelResult.confidence,
        status: verdictStatus,
        reasoning: {
            agreement_rate: Math.round(agreement * 100),
            conflict_count: conflicts.filter(c => !c.text.includes('did not clearly show')).length,
            usable_frames: usable.length,
            occluded_frames: occluded.length,
            evidence_strength: Math.round(evidenceStrength * 100),
            coverage_score: coverageScore(modelResult.coverage_assessment, modelResult.unseen_areas),
            adjustments,
            conflicts,
            rescan_required: rescanReasons.length > 0,
            rescan_reasons: rescanReasons,
            unseen_areas: modelResult.unseen_areas || [],
            status_adjusted_by_aggregator: statusAdjusted
        }
    };
}

function coverageScore(coverageAssessment, unseenAreas) {
    const base = { LIMITED: 35, ADEQUATE: 65, THOROUGH: 90 }[coverageAssessment] ?? 50;
    const penalty = Math.min((unseenAreas?.length || 0) * 4, 16);
    return Math.max(10, base - penalty);
}

module.exports = { aggregateInspection, coverageScore };
