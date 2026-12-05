const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');

const port = Number(process.env.PORT) || 3000;
const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const maxRequestBytes = 16 * 1024;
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
    let body = '';
    for await (const chunk of request) {
        body += chunk;
        if (Buffer.byteLength(body) > maxRequestBytes) {
            throw new HttpError(413, 'Request is too large.');
        }
    }

    try {
        return JSON.parse(body);
    } catch {
        throw new HttpError(400, 'Request body must be valid JSON.');
    }
}

async function askGemini(question) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new HttpError(503, 'Gemini is not configured. Set GEMINI_API_KEY and restart the server.');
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
                    contents: [{ parts: [{ text: `You are a friendly math tutor. Answer clearly and show steps when useful.\n\n${question}` }] }],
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
        throw new HttpError(502, 'Gemini could not answer this request.');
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

    if (request.method === 'POST' && pathname === '/api/ask-gemini') {
        try {
            const body = await readJsonBody(request);
            if (!body || typeof body !== 'object' || typeof body.question !== 'string' || !body.question.trim()) {
                throw new HttpError(400, 'A non-empty question is required.');
            }
            if (body.question.length > 1000) {
                throw new HttpError(400, 'Question must be 1000 characters or fewer.');
            }

            const answer = await askGemini(body.question.trim());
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
