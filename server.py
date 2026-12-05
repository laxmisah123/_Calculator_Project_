import base64
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError as UrlHTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_REQUEST_BYTES = 6 * 1024 * 1024
STATIC_FILES = {
    "/": ("calculator.html", "text/html; charset=utf-8"),
    "/calculator.html": ("calculator.html", "text/html; charset=utf-8"),
    "/calculator.css": ("calculator.css", "text/css; charset=utf-8"),
    "/calculator.js": ("calculator.js", "text/javascript; charset=utf-8"),
}
IMAGE_SIGNATURES = {
    "image/png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
    "image/jpeg": lambda data: data.startswith(b"\xff\xd8\xff"),
    "image/webp": lambda data: len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP",
}


def load_local_env():
    env_file = ROOT / ".env"
    try:
        lines = env_file.read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return

    for line_number, line in enumerate(lines, start=1):
        entry = line.strip()
        if not entry or entry.startswith("#"):
            continue
        name, separator, value = entry.partition("=")
        name = name.strip()
        if (
            not separator
            or not name.isascii()
            or not name.replace("_", "a").isalnum()
            or name[0].isdigit()
        ):
            raise ValueError(f"Invalid .env entry on line {line_number}; expected NAME=value.")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        os.environ.setdefault(name, value)


load_local_env()
MODEL = os.environ.get("GEMINI_MODEL", "").strip() or "gemini-3.5-flash-lite"
PORT = int(os.environ.get("PORT", "3000"))


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def parse_image(image):
    if not isinstance(image, dict):
        raise ApiError(400, "Upload a PNG, JPEG, or WebP image.")

    mime_type = image.get("mimeType")
    encoded = image.get("data")
    if mime_type not in IMAGE_SIGNATURES or not isinstance(encoded, str):
        raise ApiError(400, "Upload a PNG, JPEG, or WebP image.")

    try:
        data = base64.b64decode(encoded, validate=True)
    except (ValueError, base64.binascii.Error):
        raise ApiError(400, "The image must be valid and no larger than 4 MB.")

    if not data or len(data) > MAX_IMAGE_BYTES or not IMAGE_SIGNATURES[mime_type](data):
        raise ApiError(400, "The selected file is not a valid PNG, JPEG, or WebP image under 4 MB.")
    return {"mimeType": mime_type, "data": encoded}


def ask_gemini(question, image):
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ApiError(503, "Gemini is not configured. Add GEMINI_API_KEY to .env and restart the server.")

    prompt = question or (
        "Read the math problem in the image, transcribe it, and solve it with clear steps. "
        "If it is not readable, ask for a clearer photo."
    )
    parts = [{
        "text": "You are a friendly math tutor. Answer clearly and show steps when useful.\n\n" + prompt
    }]
    if image:
        parts.append({
            "inline_data": {
                "mime_type": image["mimeType"],
                "data": image["data"],
            }
        })

    payload = json.dumps({
        "contents": [{"parts": parts}],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 512},
    }).encode("utf-8")
    request = Request(
        "https://generativelanguage.googleapis.com/v1beta/models/"
        + quote(MODEL, safe="")
        + ":generateContent",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )

    try:
        with urlopen(request, timeout=30) as response:
            data = json.loads(response.read())
    except UrlHTTPError as error:
        if error.code in (401, 403):
            raise ApiError(502, "Gemini rejected the API key. Check that it is valid and enabled for the Gemini API.")
        if error.code == 429:
            raise ApiError(502, "Gemini is rate-limited or out of quota. Try again later or check your API quota.")
        raise ApiError(502, "Gemini could not answer this request. Check the selected model and try again.")
    except (URLError, TimeoutError) as error:
        print(f"Gemini request could not be completed: {error}")
        raise ApiError(502, "Could not reach Gemini. Please try again.")
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise ApiError(502, "Gemini returned an unreadable response. Please try again.")

    answer = "".join(
        part.get("text", "")
        for part in data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        if isinstance(part.get("text", ""), str)
    ).strip()
    if not answer:
        raise ApiError(502, "Gemini returned an empty answer. Please try again.")
    return answer


class CalculatorHandler(BaseHTTPRequestHandler):
    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        pathname = urlsplit(self.path).path
        if pathname == "/api/status":
            return self.send_json(200, {
                "configured": bool(os.environ.get("GEMINI_API_KEY", "").strip()),
                "model": MODEL,
            })

        static_file = STATIC_FILES.get(pathname)
        if not static_file:
            self.send_error(404, "Not found")
            return

        filename, content_type = static_file
        try:
            body = (ROOT / filename).read_bytes()
        except OSError:
            self.send_error(500, "Could not serve calculator.")
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if urlsplit(self.path).path != "/api/ask-gemini":
            self.send_error(404, "Not found")
            return

        try:
            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise ApiError(400, "Content-Length must be a valid number.")
            if content_length < 1:
                raise ApiError(400, "Request body must be valid JSON.")
            if content_length > MAX_REQUEST_BYTES:
                raise ApiError(413, "Request is too large.")
            body = json.loads(self.rfile.read(content_length))
            if not isinstance(body, dict):
                raise ApiError(400, "Request body must be a JSON object.")

            question = body.get("question", "")
            if not isinstance(question, str):
                raise ApiError(400, "Question must be text.")
            question = question.strip()
            if len(question) > 1000:
                raise ApiError(400, "Question must be 1000 characters or fewer.")

            image = parse_image(body["image"]) if "image" in body else None
            if not question and not image:
                raise ApiError(400, "A question or math problem photo is required.")
            return self.send_json(200, {"answer": ask_gemini(question, image)})
        except ApiError as error:
            return self.send_json(error.status, {"error": str(error)})
        except (json.JSONDecodeError, UnicodeDecodeError):
            return self.send_json(400, {"error": "Request body must be valid JSON."})

    def log_message(self, format_string, *args):
        if self.path.startswith("/api/"):
            super().log_message(format_string, *args)


if __name__ == "__main__":
    load_local_env()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), CalculatorHandler)
    print(f"Calculator ready at http://127.0.0.1:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCalculator server stopped.")
    finally:
        server.server_close()
