const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
    remainingAreas,
    mergedCoverage,
    decideInstruction,
    canStop,
    buildGuide,
    normalizeUnseen
} = require('../src/capture/guide');

function segment(overrides = {}) {
    const { reasoning, ...rest } = overrides;
    return {
        item: 'apple',
        status: 'FRESH',
        confidence: 80,
        frames_selected: 4,
        same_item_across_frames: true,
        coverage_assessment: 'LIMITED',
        reasoning: {
            usable_frames: 4,
            agreement_rate: 100,
            conflict_count: 0,
            coverage_score: 35,
            unseen_areas: ['bottom of the apple', 'back side'],
            ...reasoning
        },
        ...rest
    };
}

describe('normalizeUnseen', () => {
    test('maps free-text phrases to canonical keys', () => {
        const { keys, raw } = normalizeUnseen(['bottom of the apple', 'back side', 'sides other than the stem cavity region']);
        assert.ok(keys.includes('bottom'));
        assert.ok(keys.includes('back'));
        assert.ok(keys.includes('sides'));
        assert.equal(raw.length, 3);
    });

    test('deduplicates keys and skips empty strings', () => {
        const { keys } = normalizeUnseen(['stem', 'stem area', '', '   ']);
        assert.deepEqual(keys, ['stem']);
    });

    test('unknown phrases stay as raw-only and do not invent keys', () => {
        const { keys, raw } = normalizeUnseen(['the lighting glare across the lens']);
        assert.equal(keys.length, 0);
        assert.deepEqual(raw, ['the lighting glare across the lens']);
    });
});

describe('remainingAreas', () => {
    test('single segment keeps its unseen areas', () => {
        const r = remainingAreas([segment()]);
        assert.deepEqual(r.keys, ['back', 'bottom']);
        assert.equal(r.raw.length, 2);
    });

    test('an area seen in a later segment is removed from the union', () => {
        const segA = segment({ reasoning: { unseen_areas: ['bottom', 'back side'] } });
        const segB = segment({ reasoning: { unseen_areas: ['bottom of the item'] } });
        const r = remainingAreas([segA, segB]);
        assert.deepEqual(r.keys, ['bottom']);
    });

    test('empty overall once every segment has covered an area', () => {
        const segA = segment({ reasoning: { unseen_areas: ['bottom'] } });
        const segB = segment({ reasoning: { unseen_areas: ['top'] } });
        assert.deepEqual(remainingAreas([segA, segB]).keys, []);
    });

    test('segments without unseen info do not claim completion', () => {
        const segA = segment({ reasoning: { unseen_areas: ['bottom'] } });
        const segB = segment({ reasoning: null });
        assert.deepEqual(remainingAreas([segA, segB]).keys, ['bottom']);
    });
});

describe('mergedCoverage', () => {
    test('takes the best assessment and max score, and lists seen areas', () => {
        const segA = segment({ coverage_assessment: 'LIMITED', reasoning: { coverage_score: 23, unseen_areas: ['bottom', 'back'] } });
        const segB = segment({ coverage_assessment: 'ADEQUATE', reasoning: { coverage_score: 70, unseen_areas: ['bottom'] } });
        const c = mergedCoverage([segA, segB]);
        assert.equal(c.assessment, 'ADEQUATE');
        assert.equal(c.score, 70);
        assert.ok(!c.seen.includes('bottom'));
        assert.ok(c.seen.includes('top'));
        assert.deepEqual(c.remaining_keys, ['bottom']);
    });

    test('falls back to an assessment-base score when coverage_score missing', () => {
        const seg = segment({ reasoning: { coverage_score: undefined, unseen_areas: [] } });
        const c = mergedCoverage([seg]);
        assert.equal(c.score, 30);
        assert.deepEqual(c.remaining_keys, []);
    });

    test('empty input yields LIMITED and score 0', () => {
        const c = mergedCoverage([]);
        assert.equal(c.assessment, 'LIMITED');
        assert.equal(c.score, 0);
        assert.deepEqual(c.remaining_keys, []);
    });
});

describe('decideInstruction priorities', () => {
    test('missing item consistency takes precedence', () => {
        const s = segment({ same_item_across_frames: false });
        const i = decideInstruction([s]);
        assert.equal(i.action, 'INSTRUCT_SINGLE_ITEM');
    });

    test('divergent item labels across segments force a single-item instruction', () => {
        const s = segment({ item: 'apple' });
        const t = segment({ item: 'orange', reasoning: { unseen_areas: [] } });
        const i = decideInstruction([s, t]);
        assert.equal(i.action, 'INSTRUCT_SINGLE_ITEM');
    });

    test('low usable frame ratio asks the user to move closer', () => {
        const s = segment({ frames_selected: 4, reasoning: { usable_frames: 1, unseen_areas: ['bottom'] } });
        const i = decideInstruction([s]);
        assert.equal(i.action, 'INSTRUCT_CLOSER');
    });

    test('disagreeing frames ask for slow steady capture', () => {
        const s = segment({ reasoning: { agreement_rate: 60, conflict_count: 1, unseen_areas: ['bottom'] } });
        const i = decideInstruction([s]);
        assert.equal(i.action, 'INSTRUCT_SLOW_HOLD');
    });

    test('remaining unseen area produces a concrete next-area instruction', () => {
        const s = segment({ reasoning: { unseen_areas: ['bottom of the item', 'back'] } });
        const i = decideInstruction([s]);
        assert.equal(i.action, 'INSTRUCT_AREA');
        assert.equal(i.area, 'back');
        assert.match(i.text, /show/i);
    });

    test('an already-shown view is not repeated (variation instruction)', () => {
        const segA = segment({ reasoning: { unseen_areas: ['bottom'] } });
        const segB = segment({ reasoning: { unseen_areas: ['bottom'] } });
        const i = decideInstruction([segA, segB]);
        assert.equal(i.action, 'INSTRUCT_VARIATION');
    });

    test('no remaining areas finishes instead of fabricating more instructions', () => {
        const s = segment({ reasoning: { unseen_areas: [] } });
        const i = decideInstruction([s]);
        assert.equal(i.action, 'FINISH');
    });

    test('segment cap forces finish', () => {
        const segs = Array.from({ length: 5 }, () => segment({ reasoning: { unseen_areas: ['bottom'] } }));
        const i = decideInstruction(segs, 5);
        assert.equal(i.action, 'FINISH');
        assert.match(i.text, /limit/);
    });

    test('no segments instructs the user to open with a clip', () => {
        const i = decideInstruction([]);
        assert.equal(i.action, 'INSTRUCT_OPEN');
    });
});

describe('canStop', () => {
    test('stops when guidance has no further step', () => {
        const s = segment({ reasoning: { unseen_areas: ['bottom'] } });
        const full = segment({ reasoning: { unseen_areas: [] } });
        const stop = canStop([s, full], 5);
        assert.equal(stop.can_stop, true);
        assert.match(stop.reason, /no further areas/i);
    });

    test('does not stop while an area is still missing', () => {
        const s = segment({ reasoning: { unseen_areas: ['bottom'] } });
        const stop = canStop([s], 5);
        assert.equal(stop.can_stop, false);
    });

    test('stops at the segment cap with a limit reason', () => {
        const segs = Array.from({ length: 5 }, () => segment({ reasoning: { unseen_areas: ['bottom'] } }));
        const stop = canStop(segs, 5);
        assert.equal(stop.can_stop, true);
        assert.match(stop.reason, /limit/i);
    });
});

describe('buildGuide via HTTP shape', () => {
    test('returns the full guide contract', () => {
        const g = buildGuide([segment()]);
        assert.equal(g.segment_count, 1);
        assert.equal(typeof g.instruction.action, 'string');
        assert.equal(typeof g.instruction.text, 'string');
        assert.deepEqual(g.coverage.seen, ['top', 'stem', 'sides', 'skin', 'flesh']);
        assert.ok(g.coverage.remaining_keys.length >= 1);
        assert.equal(typeof g.can_stop, 'boolean');
    });
});