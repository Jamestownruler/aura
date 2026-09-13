import csv
import re

src = open('src/config/localStudents.ts', encoding='utf-8').read()
rows = re.findall(r'name:\s*"([^"]+)"\s*,\s*lrn:\s*"([^"]+)"', src)
with open('docs/palm-v2-eval/roster.csv', 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f)
    w.writerow(['lrn', 'name'])
    for name, lrn in rows:
        w.writerow([lrn, name])
print(f'{len(rows)} rows written')
