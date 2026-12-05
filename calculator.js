const input = document.getElementById('inputBox');
const calculatorButtons = document.querySelectorAll('.calculator button');
const aiForm = document.getElementById('aiForm');
const aiQuestion = document.getElementById('aiQuestion');
const aiResponse = document.getElementById('aiResponse');
const aiStatus = document.getElementById('aiStatus');
const retryApiButton = document.getElementById('retryApiButton');
const explainButton = document.getElementById('explainButton');
const hintButton = document.getElementById('hintButton');
const practiceButton = document.getElementById('practiceButton');
const checkButton = document.getElementById('checkButton');
const realWorldButton = document.getElementById('realWorldButton');
const problemImage = document.getElementById('problemImage');
const photoPreview = document.getElementById('photoPreview');
const photoThumbnail = document.getElementById('photoThumbnail');
const removePhotoButton = document.getElementById('removePhotoButton');

let expression = '';
let lastExpression = '';
let lastResult = '';
let selectedImage = null;
let previewUrl = '';

async function checkGeminiStatus() {
    retryApiButton.disabled = true;
    try {
        if (window.location.protocol === 'file:') {
            aiStatus.dataset.state = 'error';
            aiStatus.textContent = 'Open a terminal in this project, run python3 server.py, then open http://127.0.0.1:3000. Do not open calculator.html directly.';
            return;
        }

        const response = await fetch('/api/status');
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
            aiStatus.dataset.state = 'error';
            aiStatus.textContent = 'This preview server does not provide the Gemini API. Run python3 server.py and open http://127.0.0.1:3000.';
            return;
        }

        const status = await response.json();
        aiStatus.dataset.state = status.configured ? 'ready' : 'error';
        aiStatus.textContent = status.configured
            ? `Gemini API key loaded (${status.model}). AI requests need an internet connection.`
            : 'Gemini is not configured. Add your API key to the local .env file and restart the server.';
    } catch {
        aiStatus.dataset.state = 'error';
        aiStatus.textContent = 'Cannot reach the Gemini backend. In this project folder, run python3 server.py, then open http://127.0.0.1:3000.';
    } finally {
        retryApiButton.disabled = false;
    }
}

checkGeminiStatus();
retryApiButton.addEventListener('click', checkGeminiStatus);

calculatorButtons.forEach((button) => {
    button.addEventListener('click', () => {
        const key = button.textContent;

        if (key === '=') {
            try {
                const calculation = expression;
                const result = Number(eval(calculation).toFixed(4));
                lastExpression = calculation;
                expression = String(result);
                lastResult = expression;
                input.value = expression;
            } catch {
                input.value = 'Error';
                expression = '';
                lastExpression = '';
                lastResult = '';
            }
        } else if (key === 'AC') {
            expression = '';
            lastExpression = '';
            lastResult = '';
            input.value = '';
        } else if (key === 'DEL') {
            expression = expression.slice(0, -1);
            lastExpression = '';
            lastResult = '';
            input.value = expression;
        } else {
            lastExpression = '';
            lastResult = '';
            expression += key;
            input.value = expression;
        }
    });
});

function clearSelectedImage() {
    if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = '';
    }
    selectedImage = null;
    problemImage.value = '';
    photoThumbnail.removeAttribute('src');
    photoPreview.hidden = true;
}

function readImageAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result !== 'string') {
                reject(new Error('Could not read the selected photo.'));
                return;
            }
            resolve(reader.result.slice(reader.result.indexOf(',') + 1));
        };
        reader.onerror = () => reject(new Error('Could not read the selected photo.'));
        reader.readAsDataURL(file);
    });
}

problemImage.addEventListener('change', () => {
    const file = problemImage.files[0];
    if (!file) {
        clearSelectedImage();
        return;
    }

    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type) || file.size > 4 * 1024 * 1024) {
        clearSelectedImage();
        aiResponse.textContent = 'Choose a PNG, JPEG, or WebP photo under 4 MB.';
        return;
    }

    if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
    }
    selectedImage = file;
    previewUrl = URL.createObjectURL(file);
    photoThumbnail.src = previewUrl;
    photoPreview.hidden = false;
});

removePhotoButton.addEventListener('click', clearSelectedImage);

async function askGemini(question, imageFile = null) {
    aiResponse.textContent = 'Thinking...';
    const controls = aiForm.querySelectorAll('button, input');
    controls.forEach((control) => {
        control.disabled = true;
    });

    try {
        const image = imageFile
            ? { mimeType: imageFile.type, data: await readImageAsBase64(imageFile) }
            : undefined;
        const response = await fetch('/api/ask-gemini', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question, image }),
        });
        if (!response.headers.get('content-type')?.includes('application/json')) {
            throw new Error('This page is not connected to the Gemini backend. Run python3 server.py and open http://127.0.0.1:3000.');
        }
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Gemini request failed.');
        }

        aiResponse.textContent = data.answer;
    } catch (error) {
        aiResponse.textContent = error instanceof TypeError
            ? 'Could not reach the calculator server. Start it with python3 server.py and try again.'
            : error.message || 'Unable to reach Gemini. Please try again.';
    } finally {
        controls.forEach((control) => {
            control.disabled = false;
        });
    }
}

aiForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const question = aiQuestion.value.trim();
    if (!question && !selectedImage) {
        aiResponse.textContent = 'Enter a question or upload a math problem photo.';
        return;
    }
    askGemini(question, selectedImage);
});

explainButton.addEventListener('click', () => {
    const currentExpression = lastExpression || expression;
    if (!currentExpression) {
        aiResponse.textContent = 'Enter a calculation first.';
        return;
    }

    const result = lastResult ? ` The result is ${lastResult}.` : '';
    askGemini(`Explain this calculation step by step in simple terms: ${currentExpression}.${result}`);
});

hintButton.addEventListener('click', () => {
    const currentExpression = lastExpression || expression;
    if (!currentExpression) {
        aiResponse.textContent = 'Enter a calculation first to get a hint.';
        return;
    }

    askGemini(`Give me one short, helpful hint for solving ${currentExpression}. Do not give the final answer.`);
});

practiceButton.addEventListener('click', () => {
    const currentExpression = lastExpression || expression;
    const topic = currentExpression
        ? `similar to this calculation: ${currentExpression}`
        : 'using basic arithmetic (addition, subtraction, multiplication, or division)';

    askGemini(`Create one clear math practice problem ${topic}. Do not include the solution or answer. Invite me to solve it.`);
});

function getCompletedCalculation() {
    if (!lastExpression || !lastResult) {
        aiResponse.textContent = 'Calculate an answer first to use this feature.';
        return null;
    }

    return { expression: lastExpression, result: lastResult };
}

checkButton.addEventListener('click', () => {
    const calculation = getCompletedCalculation();
    if (!calculation) return;

    askGemini(
        `Independently check whether ${calculation.expression} equals ${calculation.result}. ` +
        'Recalculate carefully, state whether the answer is correct, and show a brief verification.',
    );
});

realWorldButton.addEventListener('click', () => {
    const calculation = getCompletedCalculation();
    if (!calculation) return;

    askGemini(
        `Give one concise, realistic everyday example that illustrates the calculation ` +
        `${calculation.expression} = ${calculation.result}. Explain what the result means.`,
    );
});
