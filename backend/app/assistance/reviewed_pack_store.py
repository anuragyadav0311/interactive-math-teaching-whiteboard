#!/usr/bin/env python3
"""Incremental, immutable *reviewed* pack index.

Input is exact compiler output under an explicitly pinned pack manifest, not
raw pending-source DB content. Shared by offline certification and the optional
indexed route; the builder itself never activates a source or handles user data.
"""
from __future__ import annotations
import argparse
from dataclasses import dataclass
import hashlib
import json
import os
import tempfile
from pathlib import Path
import re
from secrets import SystemRandom
import sqlite3

MAX_PACKS=100;MAX_PACK_BYTES=2_000_000;MAX_PACK_ROWS=3000;MAX_ROWS=100_000
MAX_TOPICS=2000;MAX_SOURCES=1000;MAX_MATCH_PAGE=128;MAX_EXCLUDE=256
HEX=re.compile('[a-f0-9]{64}\\Z');SLUG=re.compile('[a-z0-9]+(?:-[a-z0-9]+)*\\Z')
TIERS=('Easy','Standard','Challenge')
BRANCHES=('calculus','algebra','linear-algebra','statistics','proofs','engineering')
class PackError(ValueError):pass
def need(x,msg):
    if not x:raise PackError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def file_sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        while (block:=f.read(1<<20)):h.update(block)
    return h.hexdigest()
def canonical(v):return (json.dumps(v,sort_keys=True,ensure_ascii=True,separators=(',',':'))+'\n').encode()
def pairs(xs):
    d={}
    for k,v in xs:need(k not in d,'Duplicate JSON key');d[k]=v
    return d
def decode(b):return json.loads(b,object_pairs_hook=pairs,parse_constant=lambda x:(_ for _ in ()).throw(PackError('Nonfinite JSON')))
def slug(v):return type(v) is str and len(v)<=80 and SLUG.fullmatch(v)
def exact(d,fields):return type(d) is dict and set(d)==set(fields.split())
def text(v,limit=512,empty=False):return type(v) is str and (empty or len(v)>0) and len(v)<=limit and not any(ord(x)<32 or 127<=ord(x)<=159 or 0x202a<=ord(x)<=0x202e or 0x2066<=ord(x)<=0x2069 for x in v)
def lines(v,limit=10):return type(v) is list and 1<=len(v)<=limit and all(text(x) for x in v)
def pinned(path,expected,limit,exact_bytes=None):
    need(path.is_file() and not path.is_symlink() and HEX.fullmatch(expected),'Invalid regular pinned input')
    with path.open('rb') as h:raw=h.read(limit+1)
    need(0<len(raw)<=limit and (exact_bytes is None or len(raw)==exact_bytes) and sha(raw)==expected,'Pinned file mismatch')
    return raw

SCHEMA='''
CREATE TABLE meta (revision TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind='reviewed-pack-index-v1'));
CREATE TABLE source (id TEXT PRIMARY KEY,doc TEXT NOT NULL);
CREATE TABLE topic (id TEXT PRIMARY KEY,branch TEXT NOT NULL,title TEXT NOT NULL,doc TEXT NOT NULL);
CREATE TABLE q (id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES source(id),topic TEXT NOT NULL REFERENCES topic(id),tier TEXT NOT NULL,locator TEXT NOT NULL,fingerprint TEXT NOT NULL UNIQUE,match_json TEXT NOT NULL,doc TEXT NOT NULL,UNIQUE(source_id,locator));
CREATE INDEX q_pool ON q(topic,tier,id);
CREATE INDEX q_topic_page ON q(topic,id);
CREATE INDEX q_source ON q(source_id,topic,tier);
'''

def build(manifest,manifest_sha,output):
    need(manifest.parent.is_dir() and not manifest.parent.is_symlink(),'Unsafe pack parent')
    def merge(table,seen,row,kind):
        i=row.get('id');need(slug(i),'Invalid '+kind+' ID')
        if i in seen:need(seen[i]==row,'Conflicting '+kind+' definition');return
        seen[i]=row
        if kind=='source':table.execute('INSERT INTO source VALUES (?,?)',(i,canonical(row).decode()))
        else:table.execute('INSERT INTO topic VALUES (?,?,?,?)',(i,row['branch'],row['title'],canonical(row).decode()))
    raw=pinned(manifest,manifest_sha,100_000);m=decode(raw)
    need(exact(m,'schema kind packs') and type(m['schema']) is int and m['schema']==1 and m['kind']=='independently-reviewed-compiled-packs' and type(m['packs']) is list and 1<=len(m['packs'])<=MAX_PACKS,'Invalid reviewed pack manifest')
    need(output.suffix=='.sqlite3' and not output.exists() and not output.is_symlink() and output.parent.is_dir() and not output.parent.is_symlink(),'New regular reviewed DB path required')
    total=0;seen_src={};seen_topic={};seen_files=set()
    fd,name=tempfile.mkstemp(prefix='reviewed-pack-build-',suffix='.sqlite3',dir=output.parent);os.close(fd);temp=Path(name);db=sqlite3.connect(temp);good=False
    try:
        db.execute('PRAGMA foreign_keys=ON');db.executescript(SCHEMA)
        with db:
            db.execute('INSERT INTO meta VALUES (?,?)',(manifest_sha,'reviewed-pack-index-v1'))
            for p in m['packs']:
                need(exact(p,'file bytes sha256 count') and type(p['file']) is str and re.fullmatch('[a-z0-9-]+\\.json',p['file']) and p['file'] not in seen_files and type(p['bytes']) is int and 0<p['bytes']<=MAX_PACK_BYTES and type(p['count']) is int and 0<p['count']<=MAX_PACK_ROWS,'Invalid bounded pack record')
                seen_files.add(p['file']);pack=decode(pinned(manifest.parent/p['file'],p['sha256'],MAX_PACK_BYTES,p['bytes']))
                need(exact(pack,'schema review_sha256 sources topics questions duplicate_ids') and type(pack['schema']) is int and pack['schema']==1 and HEX.fullmatch(pack['review_sha256']) and pack['duplicate_ids']==[] and type(pack['sources']) is list and type(pack['topics']) is list and type(pack['questions']) is list and len(pack['questions'])==p['count'],'Not an exact reviewed compiler artifact')
                total+=p['count'];need(total<=MAX_ROWS,'Pack total exceeds index bound')
                for s in pack['sources']:
                    need(exact(s,'id title author edition year rights rights_url source_url reviewed') and all(text(s[k],240) for k in ('title','author','edition','rights','rights_url','source_url','reviewed')) and type(s['year']) is int,'Invalid reviewed source shape')
                    merge(db,seen_src,s,'source');need(len(seen_src)<=MAX_SOURCES,'Too many reviewed sources')
                for t in pack['topics']:
                    need(exact(t,'id branch title description') and t['branch'] in BRANCHES and text(t['title'],100) and text(t['description'],240),'Invalid approved topic shape')
                    merge(db,seen_topic,t,'topic');need(len(seen_topic)<=MAX_TOPICS,'Too many reviewed topics')
                for q in pack['questions']:
                    need(exact(q,'id source_id locator topic branch tier question answer verification review_note fingerprint match_expressions') and slug(q['id']) and q['source_id'] in seen_src and q['topic'] in seen_topic and q['branch']==seen_topic[q['topic']]['branch'] and q['tier'] in TIERS and text(q['locator'],180) and lines(q['question'],12) and lines(q['answer']) and text(q['verification']) and text(q['review_note'],empty=True) and HEX.fullmatch(q['fingerprint']) and lines(q['match_expressions'],4),'Invalid reviewed record shape')
                    db.execute('INSERT INTO q VALUES (?,?,?,?,?,?,?,?)',(q['id'],q['source_id'],q['topic'],q['tier'],q['locator'],q['fingerprint'],canonical(q['match_expressions']).decode(),canonical(q).decode()))
        need(db.execute('PRAGMA integrity_check').fetchone()==('ok',) and not db.execute('PRAGMA foreign_key_check').fetchall(),'Reviewed index integrity failure')
        need(db.execute('SELECT count(*) FROM q').fetchone()==(total,),'Reviewed row count mismatch')
        need(not db.execute('SELECT 1 FROM source s WHERE NOT EXISTS (SELECT 1 FROM q WHERE source_id=s.id) LIMIT 1').fetchone(),'Source without reviewed exercises')
        need(not db.execute('SELECT 1 FROM topic t WHERE NOT EXISTS (SELECT 1 FROM q WHERE topic=t.id) LIMIT 1').fetchone(),'Topic without reviewed exercises');good=True
    finally:
        db.close()
        if not good:temp.unlink()
    try:os.link(temp,output) # Atomic no-overwrite publication of this offline candidate only.
    finally:temp.unlink()
    return {'schema':1,'review_only':True,'manifest_sha256':manifest_sha,'db_sha256':file_sha(output),'bytes':output.stat().st_size,'questions':total,'sources':len(seen_src),'topics':len(seen_topic),'packs':len(seen_files),'activated':False}

def _identity(path):
    # Generated index lives in a private process-owned directory. Identity
    # checks prevent accidental replacement between verified opens.
    need(path.is_file() and not path.is_symlink(),'Invalid exact reviewed store')
    st=path.stat()
    return (st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns)


@dataclass(frozen=True)
class SealedIndex:
    path:Path
    digest:str
    revision:str
    identity:tuple

    @classmethod
    def verify(cls,path,expected_db_sha,revision):
        identity=_identity(path)
        need(0<identity[2]<=512_000_000 and HEX.fullmatch(expected_db_sha) and HEX.fullmatch(revision),'Invalid exact reviewed store')
        need(file_sha(path)==expected_db_sha and _identity(path)==identity,'Reviewed store digest mismatch')
        index=cls(path,expected_db_sha,revision,identity)
        # Verify revision and read-only schema immediately, not only at serve.
        with index.open() as store:
            need(store.db.execute('PRAGMA quick_check').fetchone()==('ok',),'Reviewed index integrity failure')
        return index

    def open(self):
        return Store._open_sealed(self)


class Store:
    def __init__(self,path,expected_db_sha,revision):
        index=SealedIndex.verify(path,expected_db_sha,revision)
        self._connect(index)

    @classmethod
    def _open_sealed(cls,index):
        instance=cls.__new__(cls);instance._connect(index);return instance

    def _connect(self,index):
        need(_identity(index.path)==index.identity,'Reviewed store changed after verification')
        self.db=sqlite3.connect(index.path.resolve().as_uri()+'?mode=ro&immutable=1',uri=True)
        try:
            self.db.execute('PRAGMA query_only=ON');self.db.execute('PRAGMA trusted_schema=OFF');self.revision=index.revision
            need(_identity(index.path)==index.identity,'Reviewed store changed during open')
            need(self.db.execute('SELECT revision,kind FROM meta').fetchall()==[(index.revision,'reviewed-pack-index-v1')],'Wrong reviewed index revision')
        except BaseException:
            self.db.close();raise

    def __enter__(self):return self
    def __exit__(self,*_):self.close()
    def close(self):self.db.close()
    def _revision(self,v):need(v==self.revision,'Changed reviewed revision')
    def metadata(self,revision):
        self._revision(revision);db=self.db
        return {'revision':revision,'count':db.execute('SELECT count(*) FROM q').fetchone()[0],
            'source_counts':dict(db.execute('SELECT source_id,count(*) FROM q GROUP BY source_id')),
            'branch_counts':dict(db.execute('SELECT t.branch,count(*) FROM q JOIN topic t ON t.id=q.topic GROUP BY t.branch')),
            'topic_count':db.execute('SELECT count(*) FROM topic').fetchone()[0]}
    def topic_page(self,revision,after='',limit=100,branch=None):
        self._revision(revision);need((not after or slug(after)) and type(limit) is int and 1<=limit<=100 and (branch is None or branch in BRANCHES),'Invalid topic page')
        extra=' AND branch=?' if branch else '';args=[after]+([branch] if branch else [])+[limit+1]
        if after:need(self.db.execute('SELECT 1 FROM topic WHERE id=?'+extra,args[:-1]).fetchone(),'Unknown scoped topic cursor')
        rows=self.db.execute('SELECT id,doc FROM topic WHERE id>?'+extra+' ORDER BY id LIMIT ?',args).fetchall()
        data=[]
        for i,d in rows[:limit]:
            counts=dict(self.db.execute('SELECT tier,count(*) FROM q WHERE topic=? GROUP BY tier',(i,)));data.append({**decode(d),'counts':{k:counts.get(k,0) for k in TIERS}})
        return {'revision':revision,'topics':data,'next':rows[limit-1][0] if len(rows)>limit else None}
    def source_page(self,revision,after='',limit=100):
        self._revision(revision);need((not after or slug(after)) and type(limit) is int and 1<=limit<=100,'Invalid source page')
        if after:need(self.db.execute('SELECT 1 FROM source WHERE id=?',(after,)).fetchone(),'Unknown source cursor')
        rows=self.db.execute('SELECT id,doc FROM source WHERE id>? ORDER BY id LIMIT ?',(after,limit+1)).fetchall()
        data=[]
        for i,d in rows[:limit]:
            source=decode(d)
            counts=dict(self.db.execute('SELECT t.branch,count(*) FROM q JOIN topic t ON t.id=q.topic WHERE q.source_id=? GROUP BY t.branch',(i,)))
            data.append({'id':i,'count':sum(counts.values()),'branches':{b:counts.get(b,0) for b in BRANCHES},
                'source':{k:source[k] for k in ('title','author','edition','rights')}|{'url':source['source_url']}})
        return {'revision':revision,'sources':data,'next':rows[limit-1][0] if len(rows)>limit else None}
    def matching_page(self,revision,after='',limit=MAX_MATCH_PAGE,topic=None):
        self._revision(revision);need((not after or slug(after)) and type(limit) is int and 1<=limit<=MAX_MATCH_PAGE and (topic is None or slug(topic)),'Invalid local matching page')
        extra=' AND topic=?' if topic else '';args=[after]+([topic] if topic else [])+[limit+1]
        if topic:need(self.db.execute('SELECT 1 FROM topic WHERE id=?',(topic,)).fetchone(),'Unknown matching topic')
        if after:need(self.db.execute('SELECT 1 FROM q WHERE id=?'+extra,args[:-1]).fetchone(),'Unknown scoped matching cursor')
        rows=self.db.execute('SELECT id,topic,match_json FROM q WHERE id>?'+extra+' ORDER BY id LIMIT ?',args).fetchall()
        # No question key, original answer, private teacher excerpt or full source text.
        return {'revision':revision,'matching':[{'id':i,'topic':t,'expressions':decode(e)} for i,t,e in rows[:limit]],'next':rows[limit-1][0] if len(rows)>limit else None}
    def examples_page(self,revision,after='',limit=MAX_MATCH_PAGE,topic=None):
        self._revision(revision);need((not after or slug(after)) and type(limit) is int and 1<=limit<=MAX_MATCH_PAGE and (topic is None or slug(topic)),'Invalid reviewed example context page')
        extra=' AND topic=?' if topic else '';args=[after]+([topic] if topic else [])+[limit+1]
        if topic:need(self.db.execute('SELECT 1 FROM topic WHERE id=?',(topic,)).fetchone(),'Unknown example topic')
        if after:need(self.db.execute('SELECT 1 FROM q WHERE id=?'+extra,args[:-1]).fetchone(),'Unknown scoped example cursor')
        rows=self.db.execute('SELECT id,topic,tier,match_json,doc,source_id FROM q WHERE id>?'+extra+' ORDER BY id LIMIT ?',args).fetchall();examples=[]
        # Only reviewed question premise and source locator are exposed. No
        # checked key, verification, editorial answer note or teacher material.
        for i,t,tier,e,doc,sid in rows[:limit]:
            q=decode(doc);source=decode(self.db.execute('SELECT doc FROM source WHERE id=?',(sid,)).fetchone()[0])
            examples.append({'id':i,'topic':t,'tier':tier,'expressions':decode(e),'question':q['question'],'source':{k:source[k] for k in ('title','author','edition')}|{'locator':q['locator']}})
        return {'revision':revision,'examples':examples,'next':rows[limit-1][0] if len(rows)>limit else None}
    def _eligible(self,revision,topic,tier,excluded=()):
        self._revision(revision);need(slug(topic) and tier in TIERS and isinstance(excluded,(list,tuple)) and len(excluded)<=MAX_EXCLUDE and all(slug(i) for i in excluded) and len(set(excluded))==len(excluded),'Invalid reviewed retrieval query')
        need(self.db.execute('SELECT 1 FROM topic WHERE id=?',(topic,)).fetchone(),'Unknown reviewed topic')
        if excluded:
            args=','.join('?' for _ in excluded);known=self.db.execute('SELECT count(*) FROM q WHERE id IN ('+args+')',excluded).fetchone()[0];need(known==len(excluded),'Unknown excluded question')
        where='topic=? AND tier=?';params=[topic,tier]
        if excluded:where+=' AND id NOT IN ('+','.join('?' for _ in excluded)+')';params+=list(excluded)
        available=self.db.execute('SELECT count(*) FROM q WHERE '+where,params).fetchone()[0]
        return where,params,available
    def availability(self,revision,topic,tier,excluded=()):
        _,_,available=self._eligible(revision,topic,tier,excluded)
        return {'revision':revision,'topic':topic,'tier':tier,'available':available}
    def retrieve(self,revision,topic,tier,count,excluded=()):
        need(type(count) is int and 1<=count<=10,'Invalid reviewed retrieval count')
        where,params,available=self._eligible(revision,topic,tier,excluded)
        # Uniform random sampling by indexed sorted offsets; only up to ten full
        # teacher-authorized records are processed, no large bank materialization.
        picks=SystemRandom().sample(range(available),min(count,available));out=[]
        for k in picks:
            raw,sid=self.db.execute('SELECT doc,source_id FROM q WHERE '+where+' ORDER BY id LIMIT 1 OFFSET ?',params+[k]).fetchone();q=decode(raw);s=decode(self.db.execute('SELECT doc FROM source WHERE id=?',(sid,)).fetchone()[0]);out.append({k:q[k] for k in ('id','question','answer','verification','review_note','locator')}|{'source':{k:s[k] for k in ('title','author','edition','rights')}|{'url':s['source_url']}})
        return {'revision':revision,'topic':topic,'tier':tier,'requested':count,'available':available,'questions':out}

def cli():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--manifest',type=Path,required=True);p.add_argument('--manifest-sha',required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();print(json.dumps(build(a.manifest,a.manifest_sha,a.output),sort_keys=True,indent=2))

if __name__=='__main__':cli()
