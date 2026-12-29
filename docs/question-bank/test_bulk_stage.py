"""Offline unit controls for the exact bulk source staging parser."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec=importlib.util.spec_from_file_location('bulk_stage',Path(__file__).with_name('bulk_stage.py'))
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)

class BulkParserTests(unittest.TestCase):
    def test_real_exercise_subset_and_source_lines(self):
        src=r'''\section{Synthetic topic}
\begin{exercise}Inline only\end{exercise}
\subsection{Exercises}
% \begin{exercise}comment false\end{exercise}
\begin{exercise}[harder]
Find $x^2$.
\end{exercise}
\exsol{% comment
$\frac{1}{2}$
}
\setcounter{exercise}{100}
\begin{exercise}Use \exerciseref{other} and cite \cite{author}.\end{exercise}
\subsection{Other}
\begin{exercise}Not in exercise section\end{exercise}
'''
        rows,stats=b.extract_lebl('ch-first-order-ode.tex',src,{'1.1.2':['existing-a']})
        self.assertEqual(stats['exercise_blocks'],4);self.assertEqual(stats['inline_excluded'],2)
        self.assertEqual([r['locator'] for r in rows],['1.1.2','1.1.101'])
        self.assertEqual(rows[0]['start_line'],5);self.assertIn(r'\frac{1}{2}',rows[0]['author_answer'])
        self.assertEqual(rows[0]['tier_candidate'],'Challenge');self.assertEqual(rows[0]['active_ids'],['existing-a'])
        self.assertIn('requires-context-review',rows[1]['flags']);self.assertIn('requires-attribution-review',rows[1]['flags'])
        self.assertEqual({r['status'] for r in rows},{'pending-independent-check'})
    def test_fail_closed_nested_exercise(self):
        with self.assertRaises(b.StageError):b.extract_lebl('ch-intro.tex',r'\section{Topic}\subsection{Exercises}\begin{exercise}\begin{exercise}bad\end{exercise}\end{exercise}',{})
    def test_xml_static_only_and_author_answer_not_proof(self):
        src='''<exercises xmlns:xi="http://www.w3.org/2001/XInclude">
        <exercise xml:id="author-a"><statement><p>Compute <m>x^2</m>.</p></statement><answer><p>Source key</p></answer></exercise>
        <exercise label="interactive"><webwork source="https://example.invalid/p"/></exercise>
        <exercise xml:id="author-b"><statement><p>Refer to <xref ref="missing"/>.</p></statement><solution><p>Source solution</p></solution></exercise>
        <exercise><statement><p>Without source ID.</p></statement></exercise>
        <exercise xml:id="external"><statement><xi:include href="file:///secret.txt"/></statement></exercise>
        </exercises>'''
        rows,stats=b.extract_active('source/exercises/ez-1-1.xml',src,{'1.1':'Actual topic'})
        self.assertEqual(stats['interactive_excluded'],2);self.assertEqual(len(rows),3)
        self.assertIn('Source key',rows[0]['author_answer']);self.assertEqual(rows[0]['author_answer_format'],'pretext-author-answer')
        self.assertEqual(rows[0]['status'],'pending-independent-check');self.assertIn('requires-context-review',rows[1]['flags'])
        self.assertEqual(rows[1]['author_answer_format'],'pretext-author-solution');self.assertTrue(rows[2]['locator'].startswith('ordinal-4-'))
    def test_xml_dtd_entities_refused(self):
        with self.assertRaises(b.StageError):b.parse_xml('<!DOCTYPE x [<!ENTITY untrusted SYSTEM "file:///secret">]><x>&untrusted;</x>')
    def test_exact_hash_size_path_and_symlink(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td);raw=b'author statement';(p/'source.txt').write_bytes(raw);h=hashlib.sha256(raw).hexdigest()
            self.assertEqual(b.read_pinned(p,'source.txt',h,len(raw)),raw.decode())
            for path,key,size in [('source.txt','0'*64,len(raw)),('source.txt',h,len(raw)+1),('../source.txt',h,len(raw)),('/source.txt',h,len(raw))]:
                with self.assertRaises(b.StageError):b.read_pinned(p,path,key,size)
            (p/'link').symlink_to(p/'source.txt')
            with self.assertRaises(b.StageError):b.read_pinned(p,'link',h,len(raw))
    def test_index_enforces_inactive_and_explicit_tier_review(self):
        import sqlite3
        db=sqlite3.connect(':memory:');db.executescript(b.SCHEMA)
        cols=['z','s','p','l','url',1,1,None,'engineering','topic','Easy','unreviewed','why','tex','prompt','','','[]','[]','pending-independent-check','f',0]
        sql='INSERT INTO exercise VALUES ('+','.join('?'*22)+')';db.execute(sql,cols)
        for index,value in [(21,1),(11,'verified'),(19,'checked')]:
            bad=list(cols);bad[0]='new';bad[3]='new';bad[index]=value
            with self.assertRaises(sqlite3.IntegrityError):db.execute(sql,bad)
        db.close()

if __name__=='__main__':unittest.main(verbosity=2)
