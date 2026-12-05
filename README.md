# Calculator with Gemini Math Tutor

A browser calculator with an optional Gemini-powered math tutor. Ask math questions, explain the current or most recent calculation, get a hint without the answer, or generate a similar practice problem.

## Run locally

1. Install [Node.js 18 or newer](https://nodejs.org/).
2. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/app/apikey).
3. Set the key in your terminal, then start the server:

   ```sh
   export GEMINI_API_KEY="your-api-key"
   npm start
   ```

4. Open <http://127.0.0.1:3000>.

The Gemini key is read by the local server and is not sent to the browser. The AI helper needs a valid key and an internet connection; the calculator works without either.

To select a different Gemini model, set `GEMINI_MODEL` before starting the server. The default is `gemini-2.5-flash`.
