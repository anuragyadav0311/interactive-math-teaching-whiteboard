"""Offline reviewed bank→generator crosswalk; never infer compatibility from names.

This manifest is validated against both exact bank editions and the current
teacher generator index. The frontend receives the identical static mapping;
no request content, provider, or arbitrary matching enters the decision.
"""
from hashlib import sha256
import json
from pathlib import Path
from app.assistance.practice import TIERS
from app.assistance import practice_curriculum, question_bank, question_bank_indexed

REVISION='cf7babf388765b993b267493c70d15bfef20835cd1c8178877b57cc639096f83'
PATH=Path(__file__).with_name('bank_curriculum_crosswalk.json')


def _all_topic_rows():
    old=question_bank.catalogue()['topics']
    topics=[];after=''
    while True:
        page=question_bank_indexed.page('topics',question_bank_indexed.Page(question_bank_indexed.REVISION,after,100))
        topics.extend(page['topics'])
        if page['next'] is None:break
        if page['next']<=after:raise ValueError('Nonmonotonic reviewed bank page.')
        after=page['next']
    return old,topics


def validate(raw,old_topics,indexed_topics,generator):
    if len(raw)>100_000 or sha256(raw).hexdigest()!=REVISION:raise ValueError('Unreviewed bank-generator crosswalk.')
    data=json.loads(raw,object_pairs_hook=practice_curriculum._pairs)
    if set(data)!={'schema','curriculum_revision','bank_revisions','legacy_topics','rows'} or type(data['schema']) is not int or data['schema']!=1 or data['curriculum_revision']!=practice_curriculum.REVISION or data['bank_revisions']!={'1':question_bank.REVISION,'2':question_bank_indexed.REVISION}:raise ValueError('Wrong source or generator revision.')
    old={v['id']:v['branch'] for v in old_topics};new={v['id']:v['branch'] for v in indexed_topics}
    if data['legacy_topics']!=sorted(old) or any(new.get(k)!=v for k,v in old.items()):raise ValueError('Wrong legacy topic inventory.')
    seen=set()
    for row in data['rows']:
        if set(row)!={'topic','branch','tiers'} or row['topic'] in seen or new.get(row['topic'])!=row['branch'] or set(row['tiers'])!=set(TIERS):raise ValueError('Incompatible bank topic row.')
        seen.add(row['topic'])
        for tier,entry in row['tiers'].items():
            if set(entry)!={'kind','target','reason'} or entry['kind'] not in ('exact','related','unavailable') or not isinstance(entry['reason'],str) or not 1<=len(entry['reason'])<=240:raise ValueError('Unreviewed skill entry.')
            if entry['kind']=='unavailable':
                if entry['target'] is not None:raise ValueError('Unavailable skill has a target.')
            elif (entry['target'],tier) not in generator:raise ValueError('Target unavailable at the requested tier.')
    if seen!=set(new):raise ValueError('Incomplete bank topic inventory.')
    return data


def load():
    return validate(PATH.read_bytes(),*_all_topic_rows(),practice_curriculum.load_index())


def render_frontend(data):
    return '// Generated from backend/app/assistance/bank_curriculum_crosswalk.json; verify in backend crosswalk tests.\nexport const reviewedBankCrosswalk='+json.dumps(data,ensure_ascii=False,separators=(',',':'),sort_keys=True)+' as const\n'
