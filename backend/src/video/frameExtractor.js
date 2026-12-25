const { spawn } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const ffmpegPath = require('ffmpeg-static');

const CANDIDATE_FPS = 2;
const MAX_CANDIDATE_FRAMES = 40;
const FRAME_WIDTH = 768;

class ExtractionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ExtractionError';
    }
}

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpegPath, args, { windowsHide: true });
        let stderr = '';
        child.stderr.on('data', chunk => {
            stderr += chunk.toString();
            if (stderr.length > 20000) {
                stderr = stderr.slice(-10000);
            }
        });
        child.on('error', err => reject(new ExtractionError(`ffmpeg failed to start: ${err.message}`)));
        child.on('close', code => {
            if (code === 0) return resolve();
            const lastLines = stderr.trim().split('\n').slice(-3).join(' | ');
            reject(new ExtractionError(`ffmpeg exited with code ${code}: ${lastLines}`));
        });
    });
}

async function extractFrames(videoBuffer) {
    if (!ffmpegPath) {
        throw new ExtractionError('ffmpeg binary is not available');
    }

    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'freshscan-frames-'));
    try {
        const inputPath = path.join(workDir, 'input.video');
        await fs.writeFile(inputPath, videoBuffer);

        await runFfmpeg([
            '-hide_banner', '-loglevel', 'error',
            '-i', inputPath,
            '-vf', `fps=${CANDIDATE_FPS},scale=${FRAME_WIDTH}:-2`,
            '-frames:v', String(MAX_CANDIDATE_FRAMES),
            '-q:v', '4',
            path.join(workDir, 'frame-%03d.jpg')
        ]);

        const files = (await fs.readdir(workDir))
            .filter(f => f.startsWith('frame-') && f.endsWith('.jpg'))
            .sort();

        const frames = [];
        for (const file of files) {
            frames.push({
                buffer: await fs.readFile(path.join(workDir, file)),
                mimeType: 'image/jpeg'
            });
        }

        if (frames.length === 0) {
            throw new ExtractionError('No frames could be extracted from the video. The file may be corrupt or too short.');
        }

        return frames;
    } finally {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}

module.exports = { extractFrames, ExtractionError };
