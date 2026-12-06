FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt requirements.lock ./
# Install from the hashed lock, not the loose ranges, so image builds are
# reproducible and tampering with an upstream artifact fails the build.
RUN pip install --no-cache-dir --require-hashes -r requirements.lock

COPY app ./app
COPY alembic.ini ./alembic.ini
COPY alembic ./alembic

EXPOSE 8000

# --ws-max-size rejects oversized frames at the transport layer, before the
# application buffers them. Keep it aligned with WS_MAX_MESSAGE_BYTES.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--ws-max-size", "2000000"]
