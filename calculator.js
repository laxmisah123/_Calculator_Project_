const input = document.getElementById('inputBox');
const calculatorButtons = document.querySelectorAll('.calculator button');
const aiForm = document.getElementById('aiForm');
const aiQuestion = document.getElementById('aiQuestion');
const aiResponse = document.getElementById('aiResponse');
const explainButton = document.getElementById('explainButton');
const hintButton = document.getElementById('hintButton');
const practiceButton = document.getElementById('practiceButton');

let expression = '';
let lastExpression = '';
let lastResult = '';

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

async function askGemini(question) {
    aiResponse.textContent = 'Thinking...';
    const buttons = aiForm.querySelectorAll('button');
    buttons.forEach((button) => {
        button.disabled = true;
    });

    try {
        const response = await fetch('/api/ask-gemini', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question }),
        });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || 'Gemini request failed.');
        }

        aiResponse.textContent = data.answer;
    } catch (error) {
        aiResponse.textContent = error.message || 'Unable to reach Gemini. Please try again.';
    } finally {
        buttons.forEach((button) => {
            button.disabled = false;
        });
    }
}

aiForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const question = aiQuestion.value.trim();
    if (!question) {
        aiResponse.textContent = 'Enter a math question first.';
        return;
    }
    askGemini(question);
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
