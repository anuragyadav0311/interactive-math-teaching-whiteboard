#!/usr/bin/env python3
"""Offline bulk *review* index for pinned, rights-approved textbook source data.

Never evaluates TeX, XML macros, exercises, external references or answer keys.
Never serves this database. It preserves authored exercise units/keys while
independent answer verification and teacher-facing publication remain separate.
"""
from __future__ import annotations
import argparse
from collections import Counter
import hashlib
import json
import pathlib
import re
import sqlite3
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[2]
MANIFEST = ROOT / 'docs/question-bank/bulk_sources.json'
BASELINE = ROOT / 'backend/app/assistance/question_bank_catalogue.json'
MAX_SOURCE_BYTES = 300_000
MAX_TOTAL_BYTES = 8_000_000
MAX_RECORDS = 6000
MAX_CONTENT = 150_000
CC_BY_SA = 'https://creativecommons.org/licenses/by-sa/4.0/'
LEBL_ID = 'lebl-diffyqs-2026'
ACTIVE_ID = 'boelkins-active-calculus-2e-2025'
LEBL_CHAPTERS = {'ch-intro.tex':'0','ch-first-order-ode.tex':'1',
    'ch-higher-order-ode.tex':'2','ch-systems.tex':'3','ch-fourier-and-pde.tex':'4',
    'ch-eigenvalue-probs.tex':'5','ch-laplace.tex':'6','ch-power-ser.tex':'7',
    'ch-nonlin-systems.tex':'8','ap-linear-algebra.tex':'A'}
SOURCE_RULES = {
    LEBL_ID:('diffyqs-source','jirilebl/diffyqs', '27b9e725d757eb61dccb38dcb7e1a3cbe7250799'),
    ACTIVE_ID:('active-calculus-static','active-calculus/active-calculus-single-mbx','7a1df88a01aee7e55922bff1513ca2019c0e5af5'),
}
BASELINE_SHA = '38f51e240486a3eb13804b7d178302ed1c1c5c3be9aca2122f0da477659decc6'
HEX = re.compile(r'[0-9a-f]{64}\Z')
ACTIVE_EXERCISE = re.compile(r'source/exercises/ez-([1-8])-([1-9])\.xml\Z')
ACTIVE_SECTION = re.compile(r'source/sec-([1-8])-([1-9])-[A-Za-z0-9-]+\.xml\Z')
XML_ID = '{http://www.w3.org/XML/1998/namespace}id'
CONTEXT_TEX = re.compile(r'\\(?:ref|eqref|autoref|exerciseref|figureref|sectionref|exampleref|diffyincludegraphics|includegraphics|begin\{(?:myfig|figure|tikzpicture)\})\b|(?:previous|preceding|above|below)\s+(?:exercise|problem|example|figure|graph|equation|section)',re.I)
RIGHTS_TEX = re.compile(r'\\(?:cite|citep|citet)\b|(?:adapted|taken|borrowed|reprinted)\s+from',re.I)

class StageError(ValueError): pass

def digest(raw): return hashlib.sha256(raw).hexdigest()
def require(condition,message):
    if not condition: raise StageError(message)
def norm(s): return ' '.join(s.split())
def payload_fingerprint(text): return digest(norm(text).encode('utf-8'))
def local_xml_name(tag): return tag.rsplit('}',1)[-1] if isinstance(tag,str) else ''
def strict_pairs(items):
    result={}
    for k,v in items:
        require(k not in result,'Duplicate JSON key');result[k]=v
    return result

def read_pinned(root, relative, expected, byte_count):
    require(type(relative) is str and type(byte_count) is int and 0<byte_count<=MAX_SOURCE_BYTES and HEX.fullmatch(expected),'Invalid source file manifest')
    path=pathlib.PurePosixPath(relative)
    require(not path.is_absolute() and '..' not in path.parts and '\\' not in relative,'Unsafe source path')
    f=root
    for part in path.parts:
        f=f/part;require(not f.is_symlink(),'Symlinked source refused')
    require(f.is_file() and f.stat().st_size==byte_count,'Source size or identity mismatch: '+relative)
    with f.open('rb') as h: raw=h.read(byte_count+1)
    require(len(raw)==byte_count and digest(raw)==expected,'Source hash mismatch: '+relative)
    return raw.decode('utf-8','strict')

def strip_comments(s):
    # Replace comments with spaces, preserving exact source offsets/line numbers.
    return re.sub(r'(?m)(?<!\\)%[^\n]*',lambda m:' '*len(m.group()),s)

def braced(s,opening):
    require(s[opening]=='{','Not an opening brace')
    depth=1; i=opening+1
    while i<len(s):
        c=s[i]
        if c=='\\' and i+1<len(s) and s[i+1] in '{}%': i+=2;continue
        if c=='{': depth+=1
        elif c=='}':
            depth-=1
            if not depth:return s[opening+1:i],i+1
        i+=1
        require(i-opening<=MAX_CONTENT,'Oversized TeX group')
    raise StageError('Unclosed source group')

def difficulty(text,label=None,context=False):
    # Explicitly provisional structural assignment, never empirical grading.
    if label and re.search(r'hard|challeng|difficult',label,re.I): return 'Challenge','Author difficulty qualifier: '+norm(label)
    if context or re.search(r'\b(?:prove|show that|justify|explain|derive)\b',text,re.I):return 'Challenge','Structural review candidate: context/proof/explanation'
    if len(norm(text))<160 and not re.search(r'\\begin\{|\b(?:and then|compare|system|approximate)\b',text,re.I):return 'Easy','Structural review candidate: short single task'
    return 'Standard','Structural review candidate: default; requires approval'

def lebl_active_locators(baseline):
    loc={}
    for q in baseline['questions']:
        if q['source_id']==LEBL_ID:
            m=re.search(r'Exercise ([0-9A-Z]+\.[0-9]+\.[0-9]+)',q['locator'])
            require(m is not None,'Active Lebl source locator changed')
            loc.setdefault(m.group(1),[]).append(q['id'])
    return loc

# Only actual Exercises subsections; inline exercises before that subsection
# are counted for printed number continuity, but not imported as an exercise
# set. Number and exact file/line are both retained; source line is authority.
EVENT=re.compile(r'\\section\{|\\subsection\{|\\setcounter\{exercise\}\{([0-9]+)\}|\\begin\{exercise\}(?:\[([^\]\n]{1,80})\])?')

def extract_lebl(path, source, active):
    s=strip_comments(source);chapter=LEBL_CHAPTERS[path];sec=0;section='';in_set=False;num=0;pos=0;stats=Counter();rows=[]
    end_token='\\end{exercise}'
    while m:=EVENT.search(s,pos):
        tok=m.group(0);pos=m.end()
        if tok=='\\section{':
            section,pos=braced(s,m.end()-1);sec+=1;num=0;in_set=False
            continue
        if tok=='\\subsection{':
            title,pos=braced(s,m.end()-1);in_set=norm(title).lower()=='exercises'
            if in_set:stats['exercise_sections']+=1
            continue
        if tok.startswith('\\setcounter'):
            num=int(m.group(1));require(num<=10000,'Unsupported exercise counter');continue
        # Never evaluate nested TeX. A nested exercise is malformed source for this importer.
        e=s.find(end_token,pos);require(e>=pos and '\\begin{exercise}' not in s[pos:e],'Unclosed/nested exercise')
        content=s[pos:e].strip();num+=1;pos=e+len(end_token);stats['exercise_blocks']+=1
        answer='';endpos=pos
        a=re.match(r'\s*\\exsol\s*\{',s[pos:])
        if a:
            answer,endpos=braced(s,pos+a.end()-1);pos=endpos;answer=answer.strip()
        if not in_set:
            stats['inline_excluded']+=1;continue
        require(section and 1<=sec and content and len(content)<=MAX_CONTENT and len(answer)<=MAX_CONTENT,'Invalid exercise unit')
        loc=f'{chapter}.{sec}.{num}'
        line=source.count('\n',0,m.start())+1; last=source.count('\n',0,endpos)+1
        flags=[]
        if CONTEXT_TEX.search(content):flags.append('requires-context-review')
        if RIGHTS_TEX.search(content):flags.append('requires-attribution-review')
        if loc in active:flags.append('overlaps-active-source-locator')
        tier,why=difficulty(content,m.group(2), 'requires-context-review' in flags)
        rows.append({'source_id':LEBL_ID,'file':path,'locator':loc,'start_line':line,'end_line':last,
            'branch':'linear-algebra' if chapter=='A' else 'engineering','topic':norm(section),'tier_candidate':tier,'tier_reason':why,
            'prompt_format':'tex-source-text','prompt':content,'author_answer':answer,'author_answer_format':'tex-source-text' if answer else '',
            'flags':flags,'active_ids':active.get(loc,[]),'status':'pending-independent-check'})
    return rows,stats

def parse_xml(data):
    # No XInclude expansion, external entities, DTD, stylesheet, script or macro execution.
    require(not re.search(r'<!\s*(DOCTYPE|ENTITY)\b',data,re.I),'DTD/entity refused')
    return ET.fromstring(data)

def child_named(e,name): return next((i for i in e if local_xml_name(i.tag)==name),None)
def xml_text(e): return norm(''.join(e.itertext()))
def xml_payload(e): return ET.tostring(e,encoding='unicode',short_empty_elements=True)

def active_topics(files):
    out={}
    for path,s in files.items():
        m=ACTIVE_SECTION.fullmatch(path)
        if not m:continue
        root=parse_xml(s);title=child_named(root,'title')
        if title is not None and xml_text(title):
            key='.'.join(m.groups());require(key not in out,'Duplicate exact section mapping')
            out[key]=xml_text(title)
    return out

def extract_active(path,data,topics):
    m=ACTIVE_EXERCISE.fullmatch(path);require(m is not None,'Unexpected exercise source path')
    sec='.'.join(m.groups());require(sec in topics,'Missing exact author section title: '+sec)
    root=parse_xml(data);require(local_xml_name(root.tag)=='exercises','Unexpected exercise set root')
    rows=[];stats=Counter(exercise_sections=1);seen=set()
    exs=[e for e in root.iter() if local_xml_name(e.tag)=='exercise']
    for i,e in enumerate(exs,1):
        stats['exercise_blocks']+=1
        tags={local_xml_name(n.tag) for n in e.iter()}
        if tags & {'webwork','doenet','interactive','program','script','include','exercisegroup'}:
            stats['interactive_excluded']+=1;continue
        statement=child_named(e,'statement')
        if statement is None or not xml_text(statement):stats['missing_statement_excluded']+=1;continue
        source_id=e.attrib.get(XML_ID,'') or e.attrib.get('label','')
        if not source_id:source_id='ordinal-'+str(i)+'-'+digest(xml_payload(statement).encode())[:16]
        require(len(source_id)<=150 and re.fullmatch('[A-Za-z0-9_.:-]+',source_id),'Invalid stable XML exercise locator')
        require(source_id not in seen,'Duplicate XML exercise ID');seen.add(source_id)
        ans=child_named(e,'answer');sol=child_named(e,'solution')
        # Store the exact authored answer markup (or separately supplied solution if no
        # answer), not an independent mathematical proof. Use no teacher/private resource.
        chosen=ans if ans is not None else sol
        prompt=xml_payload(statement);answer=xml_payload(chosen) if chosen is not None else ''
        require(len(prompt)<=MAX_CONTENT and len(answer)<=MAX_CONTENT,'Oversized XML exercise')
        flags=[]
        if tags&{'image','figure','xref','video','table','tabular','url','datafile','aside'}:flags.append('requires-context-review')
        if tags&{'citation','cite','attribution','biblio','url'}:flags.append('requires-attribution-review')
        tier,why=difficulty(xml_text(statement),context='requires-context-review' in flags)
        rows.append({'source_id':ACTIVE_ID,'file':path,'locator':source_id,'xml_ordinal':i,'start_line':None,'end_line':None,
            'branch':'calculus','topic':topics[sec],'tier_candidate':tier,'tier_reason':why,
            'prompt_format':'pretext-xml','prompt':prompt,'author_answer':answer,'author_answer_format':('pretext-author-answer' if ans is not None else 'pretext-author-solution') if answer else '',
            'flags':flags,'active_ids':[],'status':'pending-independent-check','canonical_prompt':xml_text(statement)})
    return rows,stats

SCHEMA='''
CREATE TABLE source (id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, edition TEXT NOT NULL, license TEXT NOT NULL, original_url TEXT NOT NULL, repo TEXT NOT NULL, commit_sha TEXT NOT NULL);
CREATE TABLE source_file (source_id TEXT NOT NULL REFERENCES source(id), path TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(source_id,path));
CREATE TABLE exercise (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, path TEXT NOT NULL, locator TEXT NOT NULL, source_url TEXT NOT NULL, source_start_line INTEGER, source_end_line INTEGER, xml_ordinal INTEGER, branch TEXT NOT NULL, topic TEXT NOT NULL, tier_candidate TEXT NOT NULL CHECK(tier_candidate IN ('Easy','Standard','Challenge')), tier_status TEXT NOT NULL CHECK(tier_status='unreviewed'), tier_reason TEXT NOT NULL, prompt_format TEXT NOT NULL, raw_prompt TEXT NOT NULL, author_answer_format TEXT NOT NULL, author_answer TEXT NOT NULL, flags_json TEXT NOT NULL, overlaps_active_json TEXT NOT NULL, review_status TEXT NOT NULL CHECK(review_status='pending-independent-check'), prompt_fingerprint TEXT NOT NULL, active INTEGER NOT NULL CHECK(active=0), FOREIGN KEY(source_id,path) REFERENCES source_file(source_id,path), UNIQUE(source_id,path,locator));
CREATE INDEX by_source_topic_tier ON exercise(source_id,branch,topic,tier_candidate,id);
CREATE INDEX by_review_status ON exercise(review_status,active,source_id,id);
CREATE INDEX by_fingerprint ON exercise(prompt_fingerprint);
CREATE TABLE receipt (key TEXT PRIMARY KEY,value TEXT NOT NULL);
'''

def load_manifest():
    doc=json.loads(MANIFEST.read_text(),object_pairs_hook=strict_pairs)
    require(set(doc)=={'schema','license_policy','sources'} and doc['schema']==1 and doc['license_policy']=='CC BY-SA 4.0 only; pending review; no serving','Invalid exact source manifest')
    require(set(s['id'] for s in doc['sources'])==set(SOURCE_RULES) and len(doc['sources'])==2,'Invalid source IDs')
    return doc

def build(source_root,output,baseline_path=BASELINE):
    require(source_root.is_dir() and not source_root.is_symlink(),'Source root must be an exact regular directory')
    require(not output.exists() and not output.is_symlink(),'Refuse overwrite of any database')
    require(output.parent.is_dir() and not output.parent.is_symlink(),'Output parent must be safe')
    require(output.suffix=='.sqlite3','Review output must be SQLite')
    require(baseline_path.is_file() and not baseline_path.is_symlink(),'Exact regular baseline required');baseline_raw=baseline_path.read_bytes();require(digest(baseline_raw)==BASELINE_SHA,'Unreviewed active bank baseline')
    baseline=json.loads(baseline_raw,object_pairs_hook=strict_pairs);require(len(baseline['questions'])==426,'Baseline count differs')
    active=lebl_active_locators(baseline);doc=load_manifest();all_rows=[];all_stats={};files_total=0
    for s in doc['sources']:
        sid=s['id'];directory,repo,commit=SOURCE_RULES[sid]
        require((s['directory'],s['repo'],s['commit'])==(directory,repo,commit) and s['license']==CC_BY_SA,'Unapproved source identity or license')
        content={}
        for f in s['files']:
            path=f['path'];require(path not in content,'Duplicate source file')
            if sid==LEBL_ID:require(path in set(LEBL_CHAPTERS)|{'LICENSE.md','diffyqs.tex'},'Unapproved Lebl path')
            else:require(path in {'source/colophon.xml','source/main.ptx','source/bookinfo.xml'} or ACTIVE_EXERCISE.fullmatch(path) or ACTIVE_SECTION.fullmatch(path) and not path.endswith('-wb.xml'),'Unapproved Active Calculus path')
            files_total+=f['bytes'];require(files_total<=MAX_TOTAL_BYTES,'Source total exceeds bound')
            content[path]=read_pinned(source_root,directory+'/'+path,f['sha256'],f['bytes'])
        stats=Counter();rows=[]
        if sid==LEBL_ID:
            require(set(content)==set(LEBL_CHAPTERS)|{'LICENSE.md','diffyqs.tex'},'Incomplete official chapter set')
            require('Creative Commons Attribution-Share Alike 4.0 International License' in content['LICENSE.md'] and '\\newcommand{\\theversion}{6.12}' in content['diffyqs.tex'],'Lebl edition/rights source mismatch')
            for p in LEBL_CHAPTERS:
                a,b=extract_lebl(p,content[p],active);rows.extend(a);stats.update(b)
        else:
            require('source/bookinfo.xml' in content and 'source/main.ptx' in content and 'source/colophon.xml' in content,'Missing official book metadata')
            require('Copyright 2012-2025' in content['source/bookinfo.xml'] and 'Matthew Boelkins' in content['source/bookinfo.xml'] and 'Creative Commons BY-SA license' in content['source/bookinfo.xml'] and 'edition="2"' in content['source/bookinfo.xml'],'Active Calculus rights/edition source mismatch')
            topics=active_topics(content)
            for p in sorted(content):
                if ACTIVE_EXERCISE.fullmatch(p):
                    a,b=extract_active(p,content[p],topics);rows.extend(a);stats.update(b)
        require(rows,'Empty exercise source')
        stats['staged_units']=len(rows);stats['author_key_units']=sum(bool(r['author_answer']) for r in rows)
        stats['needs_attribution_review']=sum('requires-attribution-review' in r['flags'] for r in rows)
        stats['needs_context_review']=sum('requires-context-review' in r['flags'] for r in rows)
        stats['active_locator_overlap_units']=sum(bool(r['active_ids']) for r in rows)
        stats['pending_unique_source_units']=len(rows)-stats['active_locator_overlap_units']
        all_stats[sid]=dict(stats);all_rows.extend(rows)
    require(0<len(all_rows)<=MAX_RECORDS,'Exercise count exceeds bound')
    # Keep provenance of every actual unit, suppress exact duplicate candidates
    # by adding an explicit pending flag rather than deleting an author's locator.
    counts=Counter(payload_fingerprint(r.get('canonical_prompt',r['prompt'])) for r in all_rows)
    by_source={s['id']:s for s in doc['sources']}
    for r in all_rows:
        r['fingerprint']=payload_fingerprint(r.get('canonical_prompt',r['prompt']))
        if counts[r['fingerprint']]>1:r['flags'].append('duplicate-raw-prompt-review')
    receipt={'schema':1,'baseline_sha256':BASELINE_SHA,'baseline_active_count':426,'stage_only':True,'teacher_visible_added':0,
        'staged_units':len(all_rows),'raw_distinct':len(counts),'raw_duplicate_groups':sum(v>1 for v in counts.values()),
        'author_key_units':sum(bool(r['author_answer']) for r in all_rows),'sources':all_stats,
        'files':sum(len(s['files']) for s in doc['sources']),'source_bytes':files_total,
        'tier_reviewed':0,'independently_verified':0}
    # Exclusive creation: no existing files are modified. Only a new owned DB.
    with output.open('xb'):pass
    db=sqlite3.connect(output)
    try:
        db.execute('PRAGMA foreign_keys=ON');db.executescript(SCHEMA)
        with db:
            for s in doc['sources']:
                db.execute('INSERT INTO source VALUES (?,?,?,?,?,?,?,?)',(s['id'],s['title'],s['author'],s['edition'],s['license'],s['original_url'],s['repo'],s['commit']))
                for f in s['files']:db.execute('INSERT INTO source_file VALUES (?,?,?,?)',(s['id'],f['path'],f['sha256'],f['bytes']))
            for r in all_rows:
                s=by_source[r['source_id']];url=f'https://github.com/{s["repo"]}/blob/{s["commit"]}/{r["file"]}'
                if r['start_line']:url+=f'#L{r["start_line"]}-L{r["end_line"]}'
                ident=digest((r['source_id']+'\0'+r['file']+'\0'+r['locator']).encode())
                db.execute('INSERT INTO exercise VALUES ('+','.join('?'*22)+')',(ident,r['source_id'],r['file'],r['locator'],url,r['start_line'],r['end_line'],r.get('xml_ordinal'),r['branch'],r['topic'],r['tier_candidate'],'unreviewed',r['tier_reason'],r['prompt_format'],r['prompt'],r['author_answer_format'],r['author_answer'],json.dumps(r['flags']),json.dumps(r['active_ids']),r['status'],r['fingerprint'],0))
            for k,v in receipt.items():db.execute('INSERT INTO receipt VALUES (?,?)',(k,json.dumps(v,sort_keys=True)))
        require(db.execute('PRAGMA integrity_check').fetchone()==('ok',),'SQLite integrity failure')
        require(not db.execute('PRAGMA foreign_key_check').fetchall(),'Broken source references')
        require(db.execute('SELECT count(*),sum(active) FROM exercise').fetchone()==(len(all_rows),0),'Nonzero active rows')
    finally:db.close()
    print(json.dumps(receipt,sort_keys=True,indent=2));return receipt

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source-root',type=pathlib.Path,required=True);p.add_argument('--output',type=pathlib.Path,required=True);p.add_argument('--baseline',type=pathlib.Path,default=BASELINE,help='Frozen exact prior compiled426 if active revision later changes');a=p.parse_args()
    build(a.source_root,a.output,a.baseline)
if __name__=='__main__':main()
