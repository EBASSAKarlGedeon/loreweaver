"""Check the comparison stage and measure a new draft against existing chapter dialogue."""
from pathlib import Path
from webtoon import parse, tokens, differences
import argparse
import re
import difflib

def legacy(path):
    return re.findall(r'“([^”]+)”',path.read_text('utf-8-sig'))

def regression():
    for chapter in range(1,4):
        quotes=legacy(Path(f'StoneScape_Chapter_{chapter}_transcript.md'))
        samples=[q for q in quotes if len(tokens(q))>=3]
        assert samples
        for q in samples:
            assert not differences(q,q)
            assert differences(q,'')
            assert differences(q,q+' invented')
            assert differences(q,' '.join(tokens(q)[1:]))
        print(chapter,len(samples),'synthetic omission, addition and first word checks passed')
    for bad in ['2 Wrong','1 A\n1 B','1 A|:hi','1 A|X:','1 A|hi','']:
        try: parse(bad,1,1)
        except ValueError: continue
        raise AssertionError(bad)
    print('Invalid draft checks passed')

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--chapter',type=int,choices=[1,2,3,4])
    ap.add_argument('--draft',type=Path)
    args=ap.parse_args()
    regression()
    if args.draft:
        if not args.chapter: ap.error('--chapter required with draft')
        n=args.chapter
        rows=parse(args.draft.read_text('utf-8-sig'),1,[150,117,155,118][n-1])
        if n==4:
            ref=parse(Path('tools/webtoon-data/4.txt').read_text('utf-8-sig'),1,118)
            print('Exact scene and speaker/text rows',sum(a==b for a,b in zip(rows,ref)),'/ 118')
            expected=[t for row in ref for w,t in row['quotes']]
        else:
            expected=legacy(Path(f'StoneScape_Chapter_{n}_transcript.md'))
        actual=[t for row in rows for w,t in row['quotes']]
        a,b=tokens(' '.join(expected)),tokens(' '.join(actual))
        print('Reference / candidate tokens',len(a),len(b))
        print('Ordered word similarity (not accuracy)',round(difflib.SequenceMatcher(None,a,b,autojunk=False).ratio(),4))
