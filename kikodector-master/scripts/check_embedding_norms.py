import json, math
with open('betelgeuse-embeddings.json','r') as f:
    e = json.load(f)
for k, v in e.items():
    if v:
        norm = math.sqrt(sum(x*x for x in v))
        print(k, round(norm, 6))
