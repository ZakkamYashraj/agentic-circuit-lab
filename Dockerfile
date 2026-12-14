# Container for a public live demo (Hugging Face Spaces, Render, Railway, Fly.io ...).
# The host sets PORT; Hugging Face Spaces uses 7860 by default.
FROM python:3.12-slim

RUN useradd -m -u 1000 app
WORKDIR /home/app/lab
COPY --chown=app requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=app index.html ./
COPY --chown=app server ./server

USER app
ENV PORT=7860
EXPOSE 7860
CMD ["sh", "-c", "uvicorn server.app:app --host 0.0.0.0 --port ${PORT}"]
