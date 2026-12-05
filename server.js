const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const { readFileSync } = require('node:fs');

function loadLocalEnv() {
    let contents;
    try {
        contents = readFileSync(path.join(__dirname, '.env'), 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') {
            return;
        }
        throw error;
    }

    contents.split(/\r?\n/).forEach((line, index) => {
        const entry = line.trim();
        if (!entry || entry.startsWith('#')) {
            return;
        }

        const separator = entry.indexOf('=');
        const name = separator < 0 ? '' : entry.slice(0, separator).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
            throw new Error(`Invalid .env entry on line ${index + 1}; expected NAME=value.`);
        }

        let value = entry.slice(separator + 1).trim();
        if (
            (value.startsWith('"') && value.endsWith('"'))
            || (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }
        if (process.env[name] === undefined) {
            process.env[name] = value;
        }
    });
}

loadLocalEnv();

const port = Number(process.env.PORT) || 3000;
const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
const maxImageBytes = 4 * 1024 * 1024;
const maxRequestBytes = 6 * 1024 * 1024;
const staticFiles = {
    '/': ['calculator.html', 'text/html; charset=utf-8'],
    '/calculator.html': ['calculator.html', 'text/html; charset=utf-8'],
    '/calculator.css': ['calculator.css', 'text/css; charset=utf-8'],
    '/calculator.js': ['calculator.js', 'text/javascript; charset=utf-8'],
};

class HttpError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}

function sendJson(response, statusCode, data) {
    response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(data));
}

async function readJsonBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > maxRequestBytes) {
            throw new HttpError(413, 'Request is too large.');
        }
        chunks.push(buffer);
    }

    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        throw new HttpError(400, 'Request body must be valid JSON.');
    }
}

function parseImage(image) {
    const supportedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    if (!image || typeof image !== 'object' || !supportedTypes.has(image.mimeType) || typeof image.data !== 'string') {
        throw new HttpError(400, 'Upload a PNG, JPEG, or WebP image.');
    }

    const padding = image.data.endsWith('==') ? 2 : image.data.endsWith('=') ? 1 : 0;
    const decodedSize = Math.floor(image.data.length * 3 / 4) - padding;
    if (
        decodedSize < 1
        || decodedSize > maxImageBytes
        || image.data.length % 4 !== 0
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(image.data)
    ) {
        throw new HttpError(400, 'The image must be valid and no larger than 4 MB.');
    }

    const bytes = Buffer.from(image.data, 'base64');
    const isPng = image.mimeType === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    const isJpeg = image.mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isWebp = image.mimeType === 'image/webp'
        && bytes.toString('ascii', 0, 4) === 'RIFF'
        && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!isPng && !isJpeg && !isWebp) {
        throw new HttpError(400, 'The selected file is not a valid PNG, JPEG, or WebP image.');
    }

    return image;
}

async function askGemini(question, image) {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
        throw new HttpError(503, 'Gemini is not configured. Set GEMINI_API_KEY and restart the server.');
    }

    const prompt = question || 'Read the math problem in the image, transcribe it, and solve it with clear steps. If it is not readable, ask for a clearer photo.';
    const parts = [{ text: `You are a friendly math tutor. Answer clearly and show steps when useful.\n\n${prompt}` }];
    if (image) {
        parts.push({ inline_data: { mime_type: image.mimeType, data: image.data } });
    }

    let response;
    try {
        response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey,
                },
                body: JSON.stringify({
                    contents: [{ parts }],
                    generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
                }),
                signal: AbortSignal.timeout(30000),
            },
        );
    } catch (error) {
        console.error('Gemini request could not be completed:', error.message);
        throw new HttpError(502, 'Could not reach Gemini. Please try again.');
    }

    if (!response.ok) {
        console.error(`Gemini returned HTTP ${response.status}.`);
        if (response.status === 401 || response.status === 403) {
            throw new HttpError(502, 'Gemini rejected the API key. Check that the key is valid and enabled for the Gemini API.');
        }
        if (response.status === 429) {
            throw new HttpError(502, 'Gemini is rate-limited or out of quota. Try again later or check your API quota.');
        }
        throw new HttpError(502, 'Gemini could not answer this request. Check the selected model and try again.');
    }

    const data = await response.json();
    const answer = data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || '')
        .join('')
        .trim();

    if (!answer) {
        throw new HttpError(502, 'Gemini returned an empty answer. Please try again.');
    }

    return answer;
}

async function handleRequest(request, response) {
    const pathname = new URL(request.url, 'http://localhost').pathname;

    if (request.method === 'GET' && pathname === '/api/status') {
        sendJson(response, 200, {
            configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
            model,
        });
        return;
    }

    if (request.method === 'POST' && pathname === '/api/ask-gemini') {
        try {
            const body = await readJsonBody(request);
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                throw new HttpError(400, 'Request body must be a JSON object.');
            }
            if (body.question !== undefined && typeof body.question !== 'string') {
                throw new HttpError(400, 'Question must be text.');
            }
            const question = body.question?.trim() || '';
            if (question.length > 1000) {
                throw new HttpError(400, 'Question must be 1000 characters or fewer.');
            }

            const image = body.image === undefined ? null : parseImage(body.image);
            if (!question && !image) {
                throw new HttpError(400, 'A question or math problem photo is required.');
            }

            const answer = await askGemini(question, image);
            sendJson(response, 200, { answer });
        } catch (error) {
            if (error instanceof HttpError) {
                sendJson(response, error.statusCode, { error: error.message });
                return;
            }
            console.error('Gemini API request failed:', error);
            sendJson(response, 502, { error: 'Gemini could not answer this request.' });
        }
        return;
    }

    const file = staticFiles[pathname];
    if (request.method !== 'GET' || !file) {
        response.writeHead(404);
        response.end('Not found');
        return;
    }

    try {
        const content = await readFile(path.join(__dirname, file[0]));
        response.writeHead(200, { 'Content-Type': file[1] });
        response.end(content);
    } catch (error) {
        console.error('Could not serve calculator file:', error);
        response.writeHead(500);
        response.end('Could not serve calculator.');
    }
}

http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
        console.error('Request handling failed:', error);
        if (!response.headersSent) {
            sendJson(response, 500, { error: 'An unexpected server error occurred.' });
        }
    });
}).listen(port, '127.0.0.1', () => {
    console.log(`Calculator ready at http://127.0.0.1:${port}`);
});
