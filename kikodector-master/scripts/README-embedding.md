Embedding Importer — Docker usage

Overview
- This Dockerfile creates a Linux environment with Node and the native build tools required to install `@tensorflow/tfjs-node`, `@tensorflow/tfjs-tflite`, and `sharp`.
- Use the container to run `scripts/import-face-embeddings.js` without fighting Windows native build issues.

Build image (from repo root):

```bash
docker build -t aura-embedder .
```

Run a dry-run using a mapping JSON (recommended):

```bash
# Linux / macOS
docker run --rm -it \
  -v "$(pwd)":/app \
  -v "/absolute/path/to/Face-Images":/data/Face-Images \
  -e SUPABASE_URL="https://..." \
  -e SUPABASE_KEY="your_anon_key" \
  aura-embedder \
  bash -lc "cd /app && node ./scripts/import-face-embeddings.js --mapping ./scripts/roster-with-images.json --images /data/Face-Images --supabase-url $SUPABASE_URL --supabase-key $SUPABASE_KEY --dry-run"
```

Run using CSV + images (dry-run):

```bash
docker run --rm -it -v "$(pwd)":/app -v "/absolute/path/to/Face-Images":/data/Face-Images -e SUPABASE_URL=... -e SUPABASE_KEY=... aura-embedder bash -lc "cd /app && node ./scripts/import-face-embeddings.js --roster ./roster.csv --images /data/Face-Images --supabase-url $SUPABASE_URL --supabase-key $SUPABASE_KEY --dry-run"
```

Real run (writes to Supabase):

```bash
# Remove --dry-run to write data
docker run --rm -it -v "$(pwd)":/app -v "/absolute/path/to/Face-Images":/data/Face-Images -e SUPABASE_URL=... -e SUPABASE_KEY=... aura-embedder bash -lc "cd /app && node ./scripts/import-face-embeddings.js --mapping ./scripts/roster-with-images.json --images /data/Face-Images --supabase-url $SUPABASE_URL --supabase-key $SUPABASE_KEY"
```

Windows PowerShell note
- Replace $(pwd) with ${PWD} and quote paths accordingly:

```powershell
docker run --rm -it -v "${PWD}":/app -v "C:\path\to\Face-Images":/data/Face-Images -e SUPABASE_URL=... -e SUPABASE_KEY=... aura-embedder bash -lc "cd /app && node ./scripts/import-face-embeddings.js --mapping ./scripts/roster-with-images.json --images /data/Face-Images --supabase-url $env:SUPABASE_URL --supabase-key $env:SUPABASE_KEY --dry-run"
```

Tips
- If you don't have `roster-with-images.json`, run `node ./scripts/import-roster-from-images.js --roster ./roster.csv --images /data/Face-Images --output ./scripts/roster-with-images.json` inside the container first.
- The FaceNet TFLite model should exist at `assets/facenet.tflite` in the repo. If not, pass `--model /path/to/facenet.tflite` to the importer.

If you want, I can build and run this Docker image in this environment and perform a dry-run (if you provide mapping or roster + images); tell me which you prefer.