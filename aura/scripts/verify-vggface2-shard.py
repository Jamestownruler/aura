"""Verify the downloaded VGGFace2 shard before anything trains on it.

Foundation check, not a training script. Answers the questions that decide
whether this corpus is usable for the periocular work:
  - is the parquet readable and complete (not a truncated curl)?
  - are IDENTITY labels present? (an age/gender corpus would be useless here)
  - how many rows and how many DISTINCT identities?
  - do the images actually decode, and at what resolution?
"""

import io
import sys
import collections

import pyarrow.parquet as pq
from PIL import Image

PATH = "data-external/vggface2/train-00000-of-00040.parquet"

pf = pq.ParquetFile(PATH)
meta = pf.metadata
print(f"rows           : {meta.num_rows:,}")
print(f"row groups     : {meta.num_row_groups}")
print(f"columns        : {pf.schema_arrow.names}")
print()

# Identity column: try the usual suspects rather than assuming a name.
names = pf.schema_arrow.names
id_col = None
for cand in ("label", "identity", "class", "class_id", "person_id", "identity_id"):
    if cand in names:
        id_col = cand
        break
if id_col is None:
    print("!! NO identity-like column found — this corpus cannot train an embedder")
    sys.exit(1)

col = pf.read(columns=[id_col]).column(id_col).to_pylist()
uniq = set(col)
print(f"identity column: {id_col}")
print(f"distinct ids   : {len(uniq):,}")
counts = collections.Counter(col)
per_id = list(counts.values())
print(f"images per id  : min={min(per_id)} max={max(per_id)} mean={sum(per_id)/len(per_id):.1f}")
print(f"singletons     : {sum(1 for c in per_id if c == 1):,}")
print()

# Decode a sample of images: proves the bytes are real JPEGs, not padding.
img_col = None
for cand in ("image", "img", "jpg", "bytes"):
    if cand in names:
        img_col = cand
        break

if img_col is None:
    print("!! no image column found; columns were:", names)
    sys.exit(1)

batch = next(pf.iter_batches(batch_size=40, columns=[img_col]))
imgs = batch.column(img_col).to_pylist()
ok = 0
sizes = []
for rec in imgs[:25]:
    raw = rec["bytes"] if isinstance(rec, dict) else rec
    try:
        im = Image.open(io.BytesIO(raw))
        im.convert("RGB")
        sizes.append(im.size)
        ok += 1
    except Exception as e:
        print("   decode fail:", type(e).__name__, e)

print(f"decoded {ok}/25 sampled images from column '{img_col}'")
if sizes:
    ws = sorted(s[0] for s in sizes)
    hs = sorted(s[1] for s in sizes)
    print(f"width  min={ws[0]} max={ws[-1]}")
    print(f"height min={hs[0]} max={hs[-1]}")

print()
print("VERDICT:", "usable" if ok >= 24 and len(uniq) > 100 else "INSUFFICIENT — do not train on this")
