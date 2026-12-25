const express = require('express');
const { buildGuide, DEFAULT_CAP } = require('./guide');

const router = express.Router();

router.post('/next', (req, res) => {
    const body = req.body || {};
    let segments = [];
    if (Array.isArray(body.all)) {
        segments = body.all;
    } else if (body.latest && typeof body.latest === 'object') {
        segments = [body.latest];
    }

    let cap = DEFAULT_CAP;
    if (Number.isInteger(body.cap) && body.cap >= 1 && body.cap <= 10) {
        cap = body.cap;
    }

    res.json(buildGuide(segments, cap));
});

module.exports = router;