# Calculator with Gemini Math Tutor

A browser calculator with an optional Gemini-powered math tutor. Ask math questions, explain the current or most recent calculation, check an answer, explore a real-world example, get a hint without the answer, generate a similar practice problem, or upload a math photo for a step-by-step solution.

## Run locally

1. Install Python 3.8 or newer.
2. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/app/apikey). Use an authorization key or restrict a standard key to the Gemini API.
3. Copy `.env.example` to `.env` and add your key to `GEMINI_API_KEY`:

   ```sh
   cp .env.example .env
   ```

   Keep `.env` private; it is ignored by Git. Alternatively, set `GEMINI_API_KEY` in your shell environment.
4. Start the server from the project folder:

   ```sh
   python3 server.py
   ```

5. Open <http://127.0.0.1:3000>. The tutor panel shows whether the key is loaded. Each AI action then sends its request to Gemini through the local server.

If you already have Node.js installed, `npm start` also runs the equivalent Node server.

The Gemini key is read by the local server and is not sent to the browser. Uploaded photos are sent to Gemini for analysis and are not saved by this app. The AI helper needs a valid key and an internet connection; the calculator works without either.

To select a different Gemini model, set `GEMINI_MODEL` in `.env` before starting the server. The default is `gemini-3.5-flash-lite`.
