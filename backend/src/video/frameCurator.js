const sharp = require('sharp');

const HASH_SIZE = 8;
const NEAR_DUPLICATE_DISTANCE = 2;
const MAX_SELECTED_FRAMES = 8;
const MIN_SELECTED_FRAMES = 2;

function averageHash(buffer) {
    return sharp(buffer)
        .greyscale()
        .resize(HASH_SIZE, HASH_SIZE, { fit: 'fill' })
        .raw()
        .toBuffer()
        .then(pixels => {
            let sum = 0;
            for (const p of pixels) sum += p;
            const mean = sum / pixels.length;
            let hash = 0n;
            for (let i = 0; i < pixels.length; i++) {
                if (pixels[i] > mean) {
                    hash |= 1n << BigInt(i);
                }
            }
            return hash;
        });
}

function hammingDistance(a, b) {
    let xored = a ^ b;
    let distance = 0;
    while (xored) {
        distance += Number(xored & 1n);
        xored >>= 1n;
    }
    return distance;
}

async function selectDiverseFrames(candidateFrames) {
    if (!Array.isArray(candidateFrames) || candidateFrames.length === 0) {
        return [];
    }

    const hashes = [];
    for (const frame of candidateFrames) {
        hashes.push(await averageHash(frame.buffer));
    }

    const minDistanceToSelected = (index, selectedIndices) => {
        let min = Infinity;
        for (const sel of selectedIndices) {
            const distance = hammingDistance(hashes[index], hashes[sel]);
            if (distance < min) min = distance;
        }
        return min;
    };

    const selectedIndices = [0];
    const remaining = new Set(candidateFrames.map((_, i) => i).slice(1));

    while (selectedIndices.length < MAX_SELECTED_FRAMES && remaining.size > 0) {
        let bestIndex = -1;
        let bestDistance = -1;
        for (const i of remaining) {
            const distance = minDistanceToSelected(i, selectedIndices);
            if (distance > bestDistance) {
                bestDistance = distance;
                bestIndex = i;
            }
        }
        if (bestDistance < NEAR_DUPLICATE_DISTANCE) {
            break;
        }
        selectedIndices.push(bestIndex);
        remaining.delete(bestIndex);
    }

    if (selectedIndices.length < MIN_SELECTED_FRAMES && candidateFrames.length > selectedIndices.length) {
        const middleIndex = Math.floor(candidateFrames.length / 2);
        if (!selectedIndices.includes(middleIndex)) {
            selectedIndices.push(middleIndex);
        }
    }

    return selectedIndices
        .sort((a, b) => a - b)
        .map(index => candidateFrames[index])
        .slice(0, MAX_SELECTED_FRAMES);
}

module.exports = { selectDiverseFrames, hammingDistance, averageHash };
