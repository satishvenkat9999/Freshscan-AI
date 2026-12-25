const AREA_PRIORITY = ['top', 'stem', 'sides', 'back', 'bottom', 'skin', 'flesh'];

const MATCH_PRIORITY = ['back', 'bottom', 'top', 'stem', 'sides', 'skin', 'flesh'];

const AREA_KEYWORDS = {
    top: /top|blossom end|crown|upper part|upper half/,
    stem: /stem|stalk|calyx/,
    sides: /side|circumference|flank|lateral|equator/,
    back: /back|rear|opposite/,
    bottom: /bottom|base|underside|under|lower part|lower half/,
    skin: /skin|peel|rind|exterior/,
    flesh: /flesh|interior|cut surface|core|seed cavity|cut area/
};

const EXCEPTION_CLAUSE = /(other than|except\s*for?|excluding|apart from|but not).*$/;

function stripExceptions(phrase) {
    return phrase.replace(EXCEPTION_CLAUSE, '');
}

function normalizeUnseen(phrases) {
    const keys = [];
    const raw = [];
    for (const value of Array.isArray(phrases) ? phrases : []) {
        const phrase = String(value || '').trim();
        if (!phrase) continue;
        const lower = stripExceptions(phrase.toLowerCase());
        raw.push(phrase);
        for (const key of MATCH_PRIORITY) {
            if (AREA_KEYWORDS[key].test(lower)) {
                keys.push(key);
                break;
            }
        }
    }
    return { keys: [...new Set(keys)], raw };
}

module.exports = { AREA_PRIORITY, AREA_KEYWORDS, normalizeUnseen };