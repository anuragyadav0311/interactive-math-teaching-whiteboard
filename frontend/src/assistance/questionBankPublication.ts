import type {BankSelection,BankSource} from './questionBankClient.ts'
import type {StudentWorksheetProjection,TeacherKeyProjection} from './practicePublication.ts'
import {requireReviewedBankAttribution} from './questionBankAttribution.ts'

function attribution(source:BankSource):string[]{
  const a=requireReviewedBankAttribution(source)
  switch(a.license){
    case 'CC-BY-SA-4.0':return ['Adapted exercise | CC BY-SA 4.0 International','License: '+a.licenseUrl,'Original: '+source.url]
    case 'CC-BY-1.0':return ['Adapted exercise | CC BY 1.0 Generic','License: '+a.licenseUrl,'Original: '+source.url]
    case 'CC-BY-4.0':return ['Translated exercise | CC BY 4.0 International','License: '+a.licenseUrl,'Original: '+source.url]
    case 'CC-BY-3.0-HK':return ['Adapted exercise | CC BY 3.0 HK','License: '+a.licenseUrl,'Original: '+source.url]
    case 'public-domain-us':case 'public-domain-dedication':return []
  }
}
// Native PDF text cannot show accents as searchable text. Preserve the exact
// spelling in the private source metadata and use recognizable ASCII author
// transliteration in the printable citation.
const printableAuthor=(author:string)=>author.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-')
export function bankStudentProjection(value:BankSelection):StudentWorksheetProjection{
  return {kind:'student',questions:value.questions.map((q,i)=>({number:i+1,lines:[...q.question,`Source: ${q.source.title}`,`Author: ${printableAuthor(q.source.author)}`,`${q.source.edition}; ${q.locator}.`,...attribution(q.source)]}))}
}
export function bankTeacherProjection(value:BankSelection):TeacherKeyProjection{
  const student=bankStudentProjection(value)
  return {kind:'teacher',summary:'Stored question bank | '+value.tier+' | '+value.questions.length+' of '+value.requested+' requested',questions:value.questions.map((q,i)=>({number:i+1,questionLines:student.questions[i].lines,keyLines:[...q.answer,q.verification,...(q.review_note?[q.review_note]:[]),q.source.rights]}))}
}
