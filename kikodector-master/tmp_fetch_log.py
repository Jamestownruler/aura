import urllib.request
from pathlib import Path
url = "https://storage.googleapis.com/eas-workflows-production/logs/d56e706d-9efe-4e33-a9b7-9ce06dc434ca/380946e1-2b2c-430f-a892-ceb929cde5f9/2026-08-05T07%3A31%3A01Z-7ea0498c-0944-4934-a5e5-46a366934e5e.txt?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=www-production%40exponentjs.iam.gserviceaccount.com%2F20260805%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20260805T074403Z&X-Goog-Expires=900&X-Goog-SignedHeaders=host&X-Goog-Signature=639ae39e71ba1ee1b7b0fd1a9ea2f02b279e926f76f1e483f44d6f64aeec4e874db69e255828b6f7ae3da7da6d7c7473c8354d51f49b1c5835be5fd901a741db1158d483d970bbb0e8e847eee8177f904da1db6dab3e8a138a49f902bbe35c16545f058a42cf9e819feeed3d5da490b4e0a7103203dd2e8937eaad7adaf209092ebc81371bd578ae01aae40973c44322668e34934a5e6e95f45ace80df362a9cb02cf4f8f9609d36918e16da31c81e6c40816ef1be8bd97a741623f0d85157d9751bd412fcde2fd9bb32f59336d7286cc0e858989b0eea63cb1784ff3342b21b1e7c0ee15996e1a8fee34799b6924c781c4a633c31ceb62ff1f13a37e6882497"
req = urllib.request.Request(url, headers={'User-Agent': 'Python'})
with urllib.request.urlopen(req) as r:
    print('status', r.status)
    print('headers')
    for k, v in r.getheaders():
        print(k, v)
    data = r.read()
    print('len', len(data))
    print('first', data[:64].hex())
    try:
        txt = data.decode('utf-8')
        print('decoded utf8 first 800 chars:')
        print(txt[:800])
    except Exception as e:
        print('utf8 decode failed', e)
        print('latin1 sample:')
        print(data[:800].decode('latin1', 'replace'))
    Path('eas-build-failure-log-fetch.txt').write_bytes(data)
    print('wrote eas-build-failure-log-fetch.txt')
