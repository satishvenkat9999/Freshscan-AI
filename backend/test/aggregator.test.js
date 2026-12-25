const { test, describe } = require('node:test');
const assert = require('node:assert');
const { aggregateInspection, coverageScore } = require('../src/video/aggregator');

function baseResult(overrides = {}) {
    return {
        item: 'apple',
        status: 'FRESH',
        confidence: 85,
        indicators: ['firm skin'],
        shelf_life: '5-7 days',
        storage_tip: 'refrigerate',
        frames_analyzed: 4,
        same_item_across_frames: true,
        coverage_assessment: 'ADEQUATE',
        unseen_areas: [],
        frame_observations: [],
        ...overrides
    };
}

function obs(n, condition, visible = true, notes = '') {
    return { frame_number: n, item_visible: visible, condition, notes, problem_areas: [] };
}

describe('aggregation: agreement and confidence fusion', () => {
    test('full agreement on adequate coverage keeps confidence high and skips rescan', () => {
        const r = baseResult({
            frame_observations: [obs(1, 'FRESH'), obs(2, 'FRESH'), obs(3, 'FRESH'), obs(4, 'FRESH')]
        });
        const out = aggregateInspection(r, 4);
        assert.equal(out.status, 'FRESH');
        assert.ok(out.confidence >= 80);
        assert.equal(out.reasoning.rescan_required, false);
        assert.equal(out.reasoning.conflict_count, 0);
        assert.equal(out.reasoning.agreement_rate, 100);
    });

    test('a dissenting ROTTEN frame against FRESH verdict registers a conflict and lowers confidence', () => {
        const r = baseResult({
            frame_observations: [obs(1, 'FRESH'), obs(2, 'FRESH'), obs(3, 'ROTTEN', true, 'dark soft patch'), obs(4, 'FRESH')]
        });
        const out = aggregateInspection(r, 4);
        assert.ok(out.reasoning.conflict_count >= 1);
        assert.ok(out.confidence < out.model_confidence);
        assert.match(out.reasoning.conflicts[0].text, /Frame 3 reads ROTTEN/);
    });

    test('majority conflict triggers rescan recommendation', () => {
        const r = baseResult({
            frame_observations: [obs(1, 'ROTTEN'), obs(2, 'ROTTEN'), obs(3, 'ROTTEN'), obs(4, 'FRESH')]
        });
        const out = aggregateInspection(r, 4);
        assert.equal(out.reasoning.rescan_required, true);
        assert.match(out.reasoning.rescan_reasons.join(' '), /conflicting/i);
    });

    test('UNCERTAIN frames count as half-evidence and reduce confidence', () => {
        const allCertain = aggregateInspection(baseResult({
            frame_observations: [obs(1, 'FRESH'), obs(2, 'FRESH')]
        }), 2);
        const withUncertain = aggregateInspection(baseResult({
            frame_observations: [obs(1, 'FRESH'), obs(2, 'UNCERTAIN')]
        }), 2);
        assert.ok(withUncertain.confidence < allCertain.confidence);
    });
});

describe('aggregation: consistency and occlusion', () => {
    test('same_item false applies penalty and forces rescan', () => {
        const r = baseResult({
            same_item_across_frames: false,
            frame_observations: [obs(1, 'FRESH'), obs(2, 'FRESH')]
        });
        const out = aggregateInspection(r, 2);
        assert.ok(out.confidence < out.model_confidence);
        assert.equal(out.reasoning.rescan_required, true);
        assert.match(out.reasoning.rescan_reasons.join(' '), /different items/i);
    });

    test('occluded frames are excluded from evidence, reported, and penalized', () => {
        const r = baseResult({
            frame_observations: [obs(1, 'FRESH'), obs(2, 'FRESH'), obs(3, 'UNCERTAIN', false)]
        });
        const out = aggregateInspection(r, 3);
        assert.equal(out.reasoning.usable_frames, 2);
        assert.equal(out.reasoning.occluded_frames, 1);
        assert.ok(out.confidence < out.model_confidence);
        assert.match(out.reasoning.conflicts[0].text, /Frame 3 did not clearly show/);
    });
});

describe('aggregation: coverage policy', () => {
    test('LIMITED coverage penalizes and requests a rescan', () => {
        const r = baseResult({
            coverage_assessment: 'LIMITED',
            unseen_areas: ['bottom of item'],
            frame_observations: [obs(1, 'FRESH'), obs(2, 'FRESH')]
        });
        const out = aggregateInspection(r, 2);
        assert.equal(out.reasoning.rescan_required, true);
        assert.match(out.reasoning.rescan_reasons.join(' '), /limited part/i);
        assert.ok(out.reasoning.coverage_score < 50);
        assert.deepEqual(out.reasoning.unseen_areas, ['bottom of item']);
    });

    test('THOROUGH coverage with no unseen areas scores highest', () => {
        const score = coverageScore('THOROUGH', []);
        assert.ok(score >= 90);
        const limitedScore = coverageScore('LIMITED', ['stem area', 'bottom', 'back side']);
        assert.ok(limitedScore < score);
    });
});

describe('aggregation: honesty guards', () => {
    test('zero usable observations means insufficient evidence: heavy penalty plus rescan', () => {
        const r = baseResult({
            frame_observations: [obs(1, 'FRESH', false), obs(2, 'FRESH', false)]
        });
        const out = aggregateInspection(r, 2);
        assert.equal(out.reasoning.usable_frames, 0);
        assert.equal(out.reasoning.rescan_required, true);
        assert.ok(out.confidence <= 40);
        assert.match(out.reasoning.rescan_reasons.join(' '), /Too few frames/i);
    });

    test('missing observations array is treated as no evidence, never as silent success', () => {
        const out = aggregateInspection(baseResult({}), 4);
        assert.equal(out.reasoning.usable_frames, 0);
        assert.equal(out.reasoning.rescan_required, true);
    });

    test('low-confidence conflicting verdict is downgraded to BORDERLINE pending rescan', () => {
        const r = baseResult({
            status: 'ROTTEN',
            confidence: 45,
            coverage_assessment: 'LIMITED',
            frame_observations: [obs(1, 'ROTTEN'), obs(2, 'UNCERTAIN')]
        });
        const out = aggregateInspection(r, 2);
        assert.equal(out.status, 'BORDERLINE');
        assert.equal(out.reasoning.status_adjusted_by_aggregator, true);
    });

    test('strong consistent evidence is never downgraded even when rescan not needed', () => {
        const r = baseResult({
            status: 'ROTTEN',
            confidence: 90,
            coverage_assessment: 'THOROUGH',
            frame_observations: [obs(1, 'ROTTEN'), obs(2, 'ROTTEN'), obs(3, 'ROTTEN')]
        });
        const out = aggregateInspection(r, 3);
        assert.equal(out.status, 'ROTTEN');
        assert.equal(out.reasoning.rescan_required, false);
    });

    test('confidence always stays within 0-100 bounds under extreme penalties', () => {
        const r = baseResult({
            confidence: 10,
            same_item_across_frames: false,
            coverage_assessment: 'LIMITED',
            unseen_areas: ['a', 'b', 'c', 'd'],
            frame_observations: [obs(1, 'FRESH', false), obs(2, 'FRESH', false), obs(3, 'FRESH', false)]
        });
        const out = aggregateInspection(r, 3);
        assert.ok(out.confidence >= 0 && out.confidence <= 100);
    });
});
